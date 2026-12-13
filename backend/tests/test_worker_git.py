import json
import subprocess
from pathlib import Path
from app.ingestion import worker as worker_mod
from app.ingestion.job_queue import QUEUE_KEY


class FakeRedis:
    def __init__(self):
        self.lists = {}
        self.hashes = {}
        self.published = []

    def lpop(self, key):
        items = self.lists.get(key, [])
        if not items:
            return None
        return items.pop(0)

    def rpush(self, key, val):
        self.lists.setdefault(key, []).append(val)

    def hget(self, key, field):
        return self.hashes.get(key, {}).get(field)

    def hset(self, key, field=None, val=None, mapping=None):
        bucket = self.hashes.setdefault(key, {})
        if mapping:
            for k, v in mapping.items():
                bucket[k] = str(v)
        if field is not None:
            bucket[field] = str(val)

    def hgetall(self, key):
        return dict(self.hashes.get(key, {}))

    def publish(self, channel, message):
        self.published.append((channel, message))


def _init_git_repo(repo_dir: Path) -> Path:
    repo_dir.mkdir(parents=True, exist_ok=True)
    pkg_dir = repo_dir / "pkg"
    pkg_dir.mkdir(parents=True, exist_ok=True)
    (pkg_dir / "__init__.py").write_text("", encoding="utf-8")
    (pkg_dir / "repo.py").write_text("def fetch_item(item_id: str) -> str:\n    return item_id\n", encoding="utf-8")
    (pkg_dir / "service.py").write_text(
        "from pkg.repo import fetch_item\n\ndef handle(item_id: str) -> str:\n    return fetch_item(item_id)\n",
        encoding="utf-8",
    )

    subprocess.run(["git", "init"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "Test User"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "initial commit"], cwd=repo_dir, check=True, capture_output=True)
    return repo_dir


def test_iter_python_files_skips_ignored_dirs(tmp_path: Path):
    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "mod.py").write_text("y = 2\n", encoding="utf-8")

    for ignored in (".venv", "venv", "__pycache__", ".pytest_cache"):
        d = tmp_path / ignored
        d.mkdir()
        (d / "ignored.py").write_text("z = 3\n", encoding="utf-8")

    found = [rel for _, rel in worker_mod._iter_python_files(tmp_path)]
    assert found == ["main.py", "sub/mod.py"]


def test_clone_git_repo_and_parse_multi_file(tmp_path: Path):
    src_repo = _init_git_repo(tmp_path / "src_repo")
    clone_dest = tmp_path / "cloned_repo"

    worker_mod._clone_git_repo(str(src_repo), "HEAD", clone_dest)
    parsed_files, total_imports, total_chunks = worker_mod.run_parsing_and_chunking(
        clone_dest, commit_sha="abc1234", single_file_display_path=None
    )

    display_paths = [item["display_path"] for item in parsed_files]
    assert "pkg/repo.py" in display_paths
    assert "pkg/service.py" in display_paths
    assert len(parsed_files) >= 2
    assert total_imports >= 1
    assert total_chunks >= 2


def test_process_next_job_multi_file_git_repo(tmp_path: Path, monkeypatch):
    src_repo = _init_git_repo(tmp_path / "git_repo")
    fake_redis = FakeRedis()
    job_id = "job-git-1"
    fake_redis.hset(f"codechronicle:job:{job_id}", "max_retries", "2")
    fake_redis.rpush(
        QUEUE_KEY,
        json.dumps({"job_id": job_id, "repo_id": str(src_repo), "commit_sha": "HEAD"}),
    )

    monkeypatch.setattr(
            worker_mod,
            "persist_to_postgres",
            lambda repo_id, parsed_files, commits=None, db_dsn=worker_mod.DB_DSN, **kwargs: {
                "db_repo_id": "db-repo-git",
                "files_parsed": len(parsed_files),
                "nodes_persisted": len(parsed_files) * 3,
                "chunks_persisted": len(parsed_files),
                "commits_persisted": len(commits or []),
            },
        )

    result = worker_mod.process_next_job(fake_redis, fail_once=False, base_backoff_sec=0.01)
    assert result is not None
    assert result["status"] == "READY"
    assert result["files_parsed"] >= 2
    assert result["db_repo_id"] == "db-repo-git"


def test_process_next_job_fallback_to_sample_file(tmp_path: Path, monkeypatch):
    sample = tmp_path / "sample.py"
    sample.write_text("import math\n\ndef area(r: float) -> float:\n    return math.pi * r * r\n", encoding="utf-8")

    fake_redis = FakeRedis()
    job_id = "job-fallback-1"
    fake_redis.hset(f"codechronicle:job:{job_id}", "max_retries", "2")
    fake_redis.rpush(
        QUEUE_KEY,
        json.dumps({"job_id": job_id, "repo_id": "repo-pg-1", "commit_sha": "deadbeef"}),
    )

    def fail_if_cloned(*args, **kwargs):
        raise AssertionError("_clone_git_repo should not be called for non-git repo_id")

    monkeypatch.setattr(worker_mod, "_clone_git_repo", fail_if_cloned)
    monkeypatch.setattr(
            worker_mod,
            "persist_to_postgres",
            lambda repo_id, parsed_files, commits=None, db_dsn=worker_mod.DB_DSN, **kwargs: {
                "db_repo_id": "db-repo-fallback",
                "files_parsed": len(parsed_files),
                "nodes_persisted": 3,
                "chunks_persisted": 1,
                "commits_persisted": len(commits or []),
            },
        )

    result = worker_mod.process_next_job(fake_redis, fail_once=False, sample_file=sample)
    assert result is not None
    assert result["status"] == "READY"
    assert result["files_parsed"] == 1
    assert result["db_repo_id"] == "db-repo-fallback"
from datetime import datetime, timezone
from app.graph import forensics as forensics_mod
from app.graph.forensics import CommitRecord, query_crime_scene_from_postgres, rank_crime_scene_files


class _FakeCursor:
    def __init__(self, columns_rows, select_rows=None, executed=None):
        self._columns_rows = columns_rows
        self._select_rows = select_rows or []
        self._executed = executed if executed is not None else []
        self._last_was_columns = False

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, sql, params=None):
        self._executed.append((sql, params))
        self._last_was_columns = "information_schema.columns" in sql

    def fetchall(self):
        if self._last_was_columns:
            return self._columns_rows
        return self._select_rows


class _FakeConn:
    def __init__(self, columns_rows, select_rows=None, executed=None):
        self._columns_rows = columns_rows
        self._select_rows = select_rows or []
        self.executed = executed if executed is not None else []
        self.rolled_back = False

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def cursor(self):
        return _FakeCursor(self._columns_rows, self._select_rows, self.executed)

    def rollback(self):
        self.rolled_back = True


def test_extract_git_commits_multi_commit_churn(tmp_path: Path):
    repo_dir = _init_git_repo(tmp_path / "commits_repo")
    (repo_dir / "pkg" / "service.py").write_text(
        "def run(x: int) -> int:\n    return x + 10\n\ndef extra() -> int:\n    return 42\n",
        encoding="utf-8",
    )
    subprocess.run(["git", "commit", "-am", "update service churn"], cwd=repo_dir, check=True, capture_output=True)

    commits = worker_mod._extract_git_commits(repo_dir, limit=10)
    assert len(commits) == 2
    assert commits[0]["message"] == "update service churn"
    assert commits[0]["churn"] > 0
    assert any(f["file_path"] == "pkg/service.py" and f["churn"] > 0 for f in commits[0]["files"])


def test_persist_commit_snapshots_maps_integer_files_changed():
    cols = [
        ("id", "uuid"),
        ("repo_id", "uuid"),
        ("sha", "text"),
        ("author", "text"),
        ("committed_at", "timestamp with time zone"),
        ("files_changed", "integer"),
        ("lines_added", "integer"),
        ("lines_deleted", "integer"),
    ]
    conn = _FakeConn(cols)
    sample_commits = [
        {
            "commit_sha": "abc1234",
            "author": "Alice",
            "authored_at": "2026-12-12T10:00:00+00:00",
            "message": "feat: add handler",
            "additions": 12,
            "deletions": 3,
            "churn": 15,
            "files": [
                {"file_path": "app/a.py", "additions": 10, "deletions": 1, "churn": 11},
                {"file_path": "app/b.py", "additions": 2, "deletions": 2, "churn": 4},
            ],
        }
    ]

    persisted = worker_mod._persist_commit_snapshots(conn, "11111111-1111-1111-1111-111111111111", sample_commits)
    assert persisted == 1
    insert_calls = [call for call in conn.executed if "INSERT INTO commit_snapshots" in call[0]]
    assert len(insert_calls) == 1
    sql, params = insert_calls[0]
    assert "files_changed" in sql
    assert 2 in params


def test_rank_crime_scene_files_orders_by_total_churn():
    t1 = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc)
    records = [
        CommitRecord("c1", "dev", t1, "app/low.py", 3, 1),
        CommitRecord("c2", "dev", t2, "app/hot.py", 25, 15),
        CommitRecord("c3", "dev", t2, "app/hot.py", 10, 5),
    ]

    ranked = rank_crime_scene_files(records, limit=5)
    assert len(ranked) == 2
    assert ranked[0]["file_path"] == "app/hot.py"
    assert ranked[0]["churn"] == 55
    assert ranked[0]["commits_count"] == 2
    assert ranked[1]["file_path"] == "app/low.py"
    assert ranked[1]["churn"] == 4


def test_query_crime_scene_from_postgres_returns_ranked_commits(monkeypatch):
    cols = [
        ("sha", "text"),
        ("author", "text"),
        ("committed_at", "timestamp with time zone"),
        ("lines_added", "integer"),
        ("lines_deleted", "integer"),
    ]
    rows = [
        ("sha_small", "alice", datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc), 4, 1),
        ("sha_big", "bob", datetime(2026, 12, 5, 8, 0, tzinfo=timezone.utc), 40, 20),
    ]
    fake_conn = _FakeConn(cols, select_rows=rows)
    monkeypatch.setattr(forensics_mod.psycopg, "connect", lambda dsn: fake_conn)

    result = query_crime_scene_from_postgres(repo_id="repo-1", db_dsn="postgresql://test")
    assert len(result["commits"]) == 2
    assert result["commits"][0]["sha"] == "sha_big"
    assert result["commits"][0]["churn"] == 60
    assert result["commits"][1]["sha"] == "sha_small"
    assert result["commits"][1]["churn"] == 5