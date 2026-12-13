import json
import os
import shutil
import stat
import subprocess
import tempfile
import time
from pathlib import Path
import psycopg
import redis
import logging
import uuid

logger = logging.getLogger("codechronicle.worker")
if not logging.getLogger().handlers:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
from app.graph.store import add_dependency_edge, ensure_repo, upsert_code_node
from app.ingestion.events import publish_job_stage
from app.ingestion.job_queue import QUEUE_KEY, get_redis, set_job_stage
from app.parser.python_ast import parse_python_file
from app.search.chunk_search import build_structure_chunks, upsert_chunk_with_tsvector

DB_DSN = "postgresql://postgres:postgres@localhost:5432/codechronicle"
STAGES_TO_RUN = (
    ("CLONING", 20),
    ("PARSING", 45),
    ("GRAPHING", 70),
    ("EMBEDDING", 90),
)
SKIP_DIRS = {
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    "node_modules",
    "build",
    "dist",
    ".tox",
}


def _import_name(imp) -> str:
    if isinstance(imp, str):
        return imp
    for attr in ("module", "name", "imported_name", "target"):
        val = getattr(imp, attr, None)
        if isinstance(val, str) and val:
            return val
    return str(imp)


def _handle_remove_readonly(func, path, exc_info):
    os.chmod(path, stat.S_IWRITE)
    func(path)


def _cleanup_dir(path: Path | None) -> None:
    if path and path.exists():
        shutil.rmtree(path, onerror=_handle_remove_readonly)


def _is_git_source(repo_id: str) -> bool:
    if Path(repo_id).exists():
        return True
    return repo_id.startswith(("http://", "https://", "file://", "git@"))


def _clone_git_repo(source: str, commit_sha: str, dest_dir: Path, depth: int = 50) -> Path:
    git_bin = shutil.which("git") or "git"
    clone_target = str(Path(source).resolve()) if Path(source).exists() else source
    cmd = [git_bin, "clone", "--depth", str(depth), clone_target, str(dest_dir)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise RuntimeError(f"git clone failed for {source}: {proc.stderr.strip() or proc.stdout.strip()}")
    if commit_sha and commit_sha.lower() not in {"latest", "head", "main", "master"}:
        checkout_proc = subprocess.run(
            [git_bin, "checkout", commit_sha],
            cwd=str(dest_dir),
            capture_output=True,
            text=True,
            timeout=60,
        )
        if checkout_proc.returncode != 0:
            subprocess.run(
                [git_bin, "fetch", "--depth", str(depth), "origin", commit_sha],
                cwd=str(dest_dir),
                capture_output=True,
                text=True,
                timeout=60,
            )
            subprocess.run(
                [git_bin, "checkout", "FETCH_HEAD"],
                cwd=str(dest_dir),
                capture_output=True,
                text=True,
                timeout=60,
            )
    return dest_dir


def _extract_git_commits(repo_dir: Path, limit: int = 100) -> list[dict]:
    git_bin = shutil.which("git") or "git"
    if not (repo_dir / ".git").exists():
        return []
    proc = subprocess.run(
        [
            git_bin,
            "log",
            f"-n{limit}",
            "--date=iso-strict",
            "--format=__CC_COMMIT__%n%H%n%an%n%ad%n%s",
            "--numstat",
        ],
        cwd=str(repo_dir),
        capture_output=True,
        text=True,
        timeout=60,
    )
    if proc.returncode != 0:
        return []

    commits: list[dict] = []
    for block in proc.stdout.split("__CC_COMMIT__"):
        lines = [line.strip("\r") for line in block.splitlines() if line.strip()]
        if len(lines) < 4:
            continue
        commit_sha, author, authored_at, message = lines[0], lines[1], lines[2], lines[3]
        files: list[dict] = []
        total_additions = 0
        total_deletions = 0
        for stat_line in lines[4:]:
            parts = stat_line.split("\t")
            if len(parts) < 3:
                continue
            added = int(parts[0]) if parts[0].isdigit() else 0
            deleted = int(parts[1]) if parts[1].isdigit() else 0
            rel_path = parts[2].replace("\\", "/").strip()
            total_additions += added
            total_deletions += deleted
            files.append({
                "file_path": rel_path,
                "additions": added,
                "deletions": deleted,
                "churn": added + deleted,
            })

        commits.append({
            "commit_sha": commit_sha,
            "author": author,
            "authored_at": authored_at,
            "message": message,
            "additions": total_additions,
            "deletions": total_deletions,
            "churn": total_additions + total_deletions,
            "files": files,
        })

    return commits

def _iter_python_files(repo_dir: Path) -> list[tuple[Path, str]]:
    files: list[tuple[Path, str]] = []
    for py_path in sorted(repo_dir.rglob("*.py")):
        rel_parts = py_path.relative_to(repo_dir).parts
        if any(part in SKIP_DIRS for part in rel_parts):
            continue
        if py_path.is_file():
            files.append((py_path, py_path.relative_to(repo_dir).as_posix()))
    return files


def run_parsing_and_chunking(
    source_root: Path,
    commit_sha: str,
    single_file_display_path: str | None = None,
) -> tuple[list[dict], int, int]:
    parsed_files: list[dict] = []
    total_imports = 0
    total_chunks = 0

    if single_file_display_path is not None:
        targets = [(source_root, single_file_display_path)]
    else:
        targets = _iter_python_files(source_root)

    for py_path, display_path in targets:
        try:
            symbols, imports = parse_python_file(py_path)
            chunks = build_structure_chunks(py_path, display_path, symbols, commit_sha=commit_sha)
        except Exception:
            continue
        parsed_files.append({
            "display_path": display_path,
            "symbols": symbols,
            "imports": imports,
            "chunks": chunks,
        })
        total_imports += len(imports)
        total_chunks += len(chunks)

    return parsed_files, total_imports, total_chunks


def _persist_commit_snapshots(conn, db_repo_id: str, commits: list[dict]) -> int:
    if not commits:
        return 0
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT column_name, data_type
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'commit_snapshots'
            """
        )
        col_types = {row[0]: row[1] for row in cur.fetchall()}
        if not col_types:
            return 0

        persisted = 0
        for c in commits:
            files_list = c.get("files") or []
            files_changed_val = (
                len(files_list)
                if col_types.get("files_changed") in {"integer", "bigint", "smallint"}
                else json.dumps(files_list)
            )
            payload_map = {
                "id": str(uuid.uuid4()),
                "repo_id": db_repo_id,
                "sha": c["commit_sha"],
                "commit_sha": c["commit_sha"],
                "author": c["author"],
                "committed_at": c["authored_at"],
                "authored_at": c["authored_at"],
                "message": c["message"],
                "files_changed": files_changed_val,
                "lines_added": c["additions"],
                "lines_deleted": c["deletions"],
                "additions": c["additions"],
                "deletions": c["deletions"],
                "churn": c["churn"],
            }
            insert_cols = [k for k in payload_map if k in col_types]
            if not insert_cols:
                continue
            placeholders = ", ".join(["%s"] * len(insert_cols))
            col_sql = ", ".join(insert_cols)
            vals = [payload_map[k] for k in insert_cols]

            conflict_target = "sha" if "sha" in col_types else ("commit_sha" if "commit_sha" in col_types else None)
            if conflict_target and "repo_id" in col_types:
                update_cols = [k for k in insert_cols if k not in {"repo_id", conflict_target}]
                if update_cols:
                    set_sql = ", ".join(f"{k} = EXCLUDED.{k}" for k in update_cols)
                    sql = (
                        f"INSERT INTO commit_snapshots ({col_sql}) VALUES ({placeholders}) "
                        f"ON CONFLICT (repo_id, {conflict_target}) DO UPDATE SET {set_sql}"
                    )
                else:
                    sql = (
                        f"INSERT INTO commit_snapshots ({col_sql}) VALUES ({placeholders}) "
                        f"ON CONFLICT DO NOTHING"
                    )
            else:
                sql = f"INSERT INTO commit_snapshots ({col_sql}) VALUES ({placeholders})"

            try:
                cur.execute(sql, vals)
                persisted += 1
            except Exception:
                conn.rollback()
                raise
        return persisted

def persist_to_postgres(
    repo_id: str,
    parsed_files: list[dict],
    commits: list[dict] | None = None,
    db_dsn: str = DB_DSN,
) -> dict:
    nodes_persisted = 0
    chunks_persisted = 0
    commits_persisted = 0
    with psycopg.connect(db_dsn) as conn:
        remote_url = str(Path(repo_id).resolve()) if Path(repo_id).exists() else repo_id
        db_repo_id = ensure_repo(conn, name=repo_id, remote_url=remote_url)
        for item in parsed_files:
            display_path = item["display_path"]
            symbols = item["symbols"]
            imports = item["imports"]
            chunks = item["chunks"]

            for sym in symbols:
                qname = f"{display_path}::{sym.name}"
                upsert_code_node(
                    conn,
                    repo_id=db_repo_id,
                    kind=sym.kind,
                    qualified_name=qname,
                    file_path=display_path,
                    start_line=sym.start_line,
                    end_line=sym.end_line,
                )
                nodes_persisted += 1

            file_node_id = upsert_code_node(
                conn,
                repo_id=db_repo_id,
                kind="module",
                qualified_name=display_path,
                file_path=display_path,
                start_line=1,
                end_line=max([c.end_line for c in chunks] or [1]),
            )
            nodes_persisted += 1

            for imp in imports:
                imp_label = _import_name(imp)
                target_nid = upsert_code_node(
                    conn,
                    repo_id=db_repo_id,
                    kind="module",
                    qualified_name=imp_label,
                    file_path=display_path,
                    start_line=1,
                    end_line=1,
                )
                nodes_persisted += 1
                add_dependency_edge(
                    conn,
                    repo_id=db_repo_id,
                    source_node_id=file_node_id,
                    target_node_id=target_nid,
                    edge_type="imports",
                )

            for ch in chunks:
                upsert_chunk_with_tsvector(conn, repo_id=db_repo_id, chunk=ch)
                chunks_persisted += 1

        commits_persisted = _persist_commit_snapshots(conn, db_repo_id, commits or [])
        conn.commit()

    return {
        "db_repo_id": db_repo_id,
        "files_parsed": len(parsed_files),
        "nodes_persisted": nodes_persisted,
        "chunks_persisted": chunks_persisted,
        "commits_persisted": commits_persisted,
    }


def process_next_job(
    r: redis.Redis,
    fail_once: bool = False,
    base_backoff_sec: float = 1.0,
    sample_file: Path | None = None,
    db_dsn: str = DB_DSN,
) -> dict | None:
    raw = r.lpop(QUEUE_KEY)
    if not raw:
        return None

    payload = json.loads(raw)
    job_id = payload["job_id"]
    repo_id = payload["repo_id"]
    commit_sha = payload["commit_sha"]
    job_key = f"codechronicle:job:{job_id}"

    attempts = int(r.hget(job_key, "attempts") or "0") + 1
    max_retries = int(r.hget(job_key, "max_retries") or "3")
    r.hset(job_key, "attempts", str(attempts))

    temp_clone_dir: Path | None = None
    parsed_files: list[dict] = []
    commits: list[dict] = []
    total_imports = 0
    total_chunks = 0
    db_stats = {
        "db_repo_id": None,
        "files_parsed": 0,
        "nodes_persisted": 0,
        "chunks_persisted": 0,
        "commits_persisted": 0,
    }

    try:
        for stage, pct in STAGES_TO_RUN:
            set_job_stage(r, job_id, stage)
            publish_job_stage(r, job_id, repo_id, stage, pct)
            if fail_once and stage == "CLONING" and attempts == 1:
                raise RuntimeError("Simulated transient clone timeout")
            if stage == "CLONING" and _is_git_source(repo_id):
                temp_clone_dir = Path(tempfile.mkdtemp(prefix="codechronicle_repo_"))
                _clone_git_repo(repo_id, commit_sha, temp_clone_dir)
                commits = _extract_git_commits(temp_clone_dir)
            elif stage == "PARSING":
                if temp_clone_dir is not None:
                    parsed_files, total_imports, total_chunks = run_parsing_and_chunking(
                        temp_clone_dir, commit_sha, single_file_display_path=None
                    )
                else:
                    target_file = sample_file or (Path(__file__).resolve().parents[2] / "tests" / "sample_service.py")
                    parsed_files, total_imports, total_chunks = run_parsing_and_chunking(
                        target_file, commit_sha, single_file_display_path="tests/sample_service.py"
                    )
            elif stage == "GRAPHING":
                db_stats = persist_to_postgres(repo_id, parsed_files, commits=commits, db_dsn=db_dsn)
            time.sleep(0.05)

        set_job_stage(r, job_id, "READY")
        publish_job_stage(r, job_id, repo_id, "READY", 100)
        total_symbols = sum(len(f["symbols"]) for f in parsed_files)
        return {
            "job_id": job_id,
            "status": "READY",
            "symbols_count": total_symbols,
            "imports_count": total_imports,
            "chunks_count": total_chunks,
            "commits_extracted": len(commits),
            **db_stats,
        }

    except Exception as exc:
        if attempts <= max_retries:
            delay = base_backoff_sec * (2 ** (attempts - 1))
            err_msg = f"Retry {attempts}/{max_retries} after {delay:.1f}s: {exc}"
            set_job_stage(r, job_id, "QUEUED", error=err_msg)
            publish_job_stage(r, job_id, repo_id, "QUEUED", 0, error=err_msg)
            time.sleep(delay)
            r.rpush(QUEUE_KEY, raw)
            return {"job_id": job_id, "status": "RETRYING", "error": err_msg}

        set_job_stage(r, job_id, "FAILED", error=str(exc))
        publish_job_stage(r, job_id, repo_id, "FAILED", 0, error=str(exc))
        return {"job_id": job_id, "status": "FAILED", "error": str(exc)}
    finally:
        _cleanup_dir(temp_clone_dir)


if __name__ == "__main__":
    from app.ingestion.job_queue import enqueue_ingest_job
    client = get_redis()
    client.delete(QUEUE_KEY)
    jid, _ = enqueue_ingest_job(client, "repo-pg-1", "deadbeef", max_retries=2)
    result = process_next_job(client, fail_once=False)
    print("Worker result:", result)
def run_worker_loop(poll_interval_sec: float = 1.0, base_backoff_sec: float = 0.5) -> None:
    redis_client = get_redis()
    logger.info("Starting continuous ingestion worker loop (poll_interval=%.2fs)", poll_interval_sec)
    while True:
        try:
            processed = process_next_job(redis_client, base_backoff_sec=base_backoff_sec)
            if processed is None:
                time.sleep(poll_interval_sec)
        except KeyboardInterrupt:
            logger.info("Worker loop stopped by user.")
            break
        except Exception as exc:
            logger.exception("Worker loop error: %s", exc)
            time.sleep(max(poll_interval_sec, 1.0))


if __name__ == "__main__":
    run_worker_loop()
