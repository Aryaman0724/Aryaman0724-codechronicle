from dataclasses import dataclass
from datetime import datetime, timezone
import json
import psycopg
from app.graph.blast_radius import Edge, simulate_blast_radius

DB_DSN = "postgresql://postgres:postgres@localhost:5432/codechronicle"


@dataclass
class CommitRecord:
    sha: str
    author: str
    committed_at: datetime
    file_path: str
    lines_added: int
    lines_deleted: int

    @property
    def churn(self) -> int:
        return self.lines_added + self.lines_deleted


def _parse_dt(val) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    if isinstance(val, str) and val:
        try:
            dt = datetime.fromisoformat(val)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime(1970, 1, 1, tzinfo=timezone.utc)


def build_doomsday_report(
    edges: list[Edge],
    origin_id: str,
    churn_by_node: dict[str, int] | None = None,
    max_depth: int = 3,
) -> dict:
    churn_map = churn_by_node or {}
    waves = simulate_blast_radius(edges, origin_id, max_depth=max_depth)

    fan_in: dict[str, int] = {}
    for edge in edges:
        fan_in[edge.target] = fan_in.get(edge.target, 0) + 1

    wave_labels = {
        1: "Wave 1: Direct callers/importers",
        2: "Wave 2: Downstream modules/routes",
        3: "Wave 3: High-risk entry points",
    }

    formatted_waves = []
    total_impacted = 0
    weighted_risk = 0.0

    for depth in sorted(waves.keys()):
        nodes = waves[depth]
        total_impacted += len(nodes)
        wave_weight = {1: 1.0, 2: 0.6, 3: 0.3}.get(depth, 0.2)
        node_details = []
        for nid in nodes:
            node_churn = churn_map.get(nid, 0)
            node_fan_in = fan_in.get(nid, 0)
            score = round(wave_weight * (1.0 + node_fan_in * 0.25 + node_churn * 0.02), 2)
            weighted_risk += score
            node_details.append({
                "node_id": nid,
                "fan_in": node_fan_in,
                "churn": node_churn,
                "risk_score": score,
            })
        formatted_waves.append({
            "wave": depth,
            "label": wave_labels.get(depth, f"Wave {depth}"),
            "nodes": node_details,
        })

    return {
        "origin_id": origin_id,
        "total_impacted": total_impacted,
        "aggregate_risk_score": round(weighted_risk, 2),
        "waves": formatted_waves,
    }


def rank_crime_scene_commits(commits: list[CommitRecord], file_path: str | None = None) -> list[dict]:
    """Return commits (optionally filtered to file_path) ordered by highest churn first, then newest."""
    matching = [c for c in commits if file_path is None or c.file_path == file_path]
    matching.sort(key=lambda c: (c.churn, _parse_dt(c.committed_at).timestamp()), reverse=True)
    return [
        {
            "sha": c.sha,
            "author": c.author,
            "committed_at": _parse_dt(c.committed_at).isoformat(),
            "file_path": c.file_path,
            "churn": c.churn,
            "lines_added": c.lines_added,
            "lines_deleted": c.lines_deleted,
        }
        for c in matching
    ]


def rank_crime_scene_files(commits: list[CommitRecord], limit: int = 20) -> list[dict]:
    """Aggregate and rank files across commits by total churn descending."""
    by_file: dict[str, dict] = {}
    for c in commits:
        fp = c.file_path or "<unknown>"
        entry = by_file.setdefault(
            fp,
            {
                "file_path": fp,
                "churn": 0,
                "lines_added": 0,
                "lines_deleted": 0,
                "commits_count": 0,
                "shas": set(),
            },
        )
        entry["churn"] += c.churn
        entry["lines_added"] += c.lines_added
        entry["lines_deleted"] += c.lines_deleted
        entry["shas"].add(c.sha)
        entry["commits_count"] = len(entry["shas"])

    ranked = sorted(
        by_file.values(),
        key=lambda item: (item["churn"], item["commits_count"], item["file_path"]),
        reverse=True,
    )
    return [
        {
            "file_path": item["file_path"],
            "churn": item["churn"],
            "lines_added": item["lines_added"],
            "lines_deleted": item["lines_deleted"],
            "commits_count": item["commits_count"],
        }
        for item in ranked[:limit]
    ]


def load_commit_records_from_postgres(
    repo_id: str | None = None,
    db_dsn: str = DB_DSN,
    limit: int = 200,
) -> list[CommitRecord]:
    """Load CommitRecord entries from commit_snapshots in PostgreSQL."""
    records: list[CommitRecord] = []
    with psycopg.connect(db_dsn) as conn:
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
                return records

            sha_col = "sha" if "sha" in col_types else ("commit_sha" if "commit_sha" in col_types else None)
            author_col = "author" if "author" in col_types else None
            time_col = (
                "committed_at"
                if "committed_at" in col_types
                else ("authored_at" if "authored_at" in col_types else None)
            )
            add_col = "lines_added" if "lines_added" in col_types else ("additions" if "additions" in col_types else None)
            del_col = "lines_deleted" if "lines_deleted" in col_types else ("deletions" if "deletions" in col_types else None)

            if not sha_col:
                return records

            select_exprs = [
                f"{sha_col} AS sha",
                f"COALESCE({author_col}::text, 'unknown') AS author" if author_col else "'unknown' AS author",
                f"{time_col} AS committed_at" if time_col else "NULL AS committed_at",
                f"COALESCE({add_col}, 0) AS lines_added" if add_col else "0 AS lines_added",
                f"COALESCE({del_col}, 0) AS lines_deleted" if del_col else "0 AS lines_deleted",
            ]

            where_clauses = []
            params: list = []
            if repo_id and "repo_id" in col_types:
                where_clauses.append(
                    """
                    (
                        repo_id::text = %s
                        OR repo_id::text IN (
                            SELECT id::text FROM repositories WHERE name = %s OR id::text = %s
                        )
                    )
                    """
                )
                params.extend([repo_id, repo_id, repo_id])

            where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
            order_sql = f"ORDER BY {time_col} DESC NULLS LAST" if time_col else ""
            sql = f"SELECT {', '.join(select_exprs)} FROM commit_snapshots {where_sql} {order_sql} LIMIT %s"
            params.append(limit)

            cur.execute(sql, params)
            for sha, author, committed_at, added, deleted in cur.fetchall():
                records.append(
                    CommitRecord(
                        sha=str(sha),
                        author=str(author),
                        committed_at=_parse_dt(committed_at),
                        file_path="<repository>",
                        lines_added=int(added or 0),
                        lines_deleted=int(deleted or 0),
                    )
                )

    return records
def query_crime_scene_from_postgres(
    file_path: str | None = None,
    repo_id: str | None = None,
    db_dsn: str = DB_DSN,
    limit: int = 20,
) -> dict:
    """Return ranked high-churn files and commits from commit_snapshots."""
    records = load_commit_records_from_postgres(repo_id=repo_id, db_dsn=db_dsn)
    ranked_files = rank_crime_scene_files(records, limit=limit)
    ranked_commits = rank_crime_scene_commits(records, file_path=file_path)[:limit]
    return {
        "repo_id": repo_id,
        "file_path": file_path,
        "hot_files": ranked_files,
        "commits": ranked_commits,
    }