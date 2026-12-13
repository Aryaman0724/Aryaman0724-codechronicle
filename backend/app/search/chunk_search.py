from dataclasses import dataclass
from pathlib import Path
import uuid
import psycopg
from app.parser.python_ast import ExtractedSymbol


@dataclass
class CodeChunk:
    file_path: str
    symbol_name: str | None
    start_line: int
    end_line: int
    content: str
    commit_sha: str


def build_structure_chunks(file_path: Path, display_path: str, symbols: list[ExtractedSymbol], commit_sha: str) -> list[CodeChunk]:
    lines = file_path.read_text(encoding="utf-8").splitlines()
    if not lines:
        return []

    # Keep top-level/class/function spans; avoid duplicating nested methods inside class spans for v1
    top_spans = [s for s in symbols if s.kind in ("class", "function")]
    if not top_spans:
        return [
            CodeChunk(
                file_path=display_path,
                symbol_name=None,
                start_line=1,
                end_line=len(lines),
                content="\n".join(lines),
                commit_sha=commit_sha,
            )
        ]

    chunks: list[CodeChunk] = []
    for sym in top_spans:
        snippet = "\n".join(lines[sym.start_line - 1 : sym.end_line])
        chunks.append(
            CodeChunk(
                file_path=display_path,
                symbol_name=sym.name,
                start_line=sym.start_line,
                end_line=sym.end_line,
                content=snippet,
                commit_sha=commit_sha,
            )
        )
    return chunks


def upsert_chunk_with_tsvector(conn, repo_id: str, chunk: CodeChunk) -> str:
    chunk_id = str(uuid.uuid4())
    with conn.cursor() as cur:
        cur.execute("DELETE FROM code_chunks WHERE repo_id = %s AND file_path = %s AND commit_sha = %s AND start_line = %s AND end_line = %s", (repo_id, chunk.file_path, chunk.commit_sha, chunk.start_line, chunk.end_line))
        cur.execute("INSERT INTO code_chunks (id, repo_id, commit_sha, file_path, symbol_name, start_line, end_line, content, search_vector) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, to_tsvector('english', %s))", (chunk_id, repo_id, chunk.commit_sha, chunk.file_path, chunk.symbol_name, chunk.start_line, chunk.end_line, chunk.content, f"{chunk.symbol_name or ''} {chunk.content}"))
    return chunk_id


def search_chunks_lexical(conn, repo_id: str, query: str, limit: int = 5) -> list[dict]:
    with conn.cursor() as cur:
        cur.execute("SELECT file_path, symbol_name, start_line, end_line, commit_sha, ts_rank(search_vector, plainto_tsquery('english', %s)) AS rank FROM code_chunks WHERE repo_id = %s AND search_vector @@ plainto_tsquery('english', %s) ORDER BY rank DESC LIMIT %s", (query, repo_id, query, limit))
        rows = cur.fetchall()
    return [{"file_path": r[0], "symbol_name": r[1], "lines": f"{r[2]}-{r[3]}", "commit_sha": r[4], "rank": float(r[5])} for r in rows]


if __name__ == "__main__":
    from app.parser.python_ast import parse_python_file
    from app.graph.store import ensure_repo

    sample = Path(__file__).resolve().parents[2] / "tests" / "sample_service.py"
    syms, _ = parse_python_file(sample)
    chunks = build_structure_chunks(sample, "tests/sample_service.py", syms, commit_sha="abc1234")
    print("Built chunks:", len(chunks))

    dsn = "postgresql://postgres:postgres@localhost:5432/codechronicle"
    with psycopg.connect(dsn) as conn:
        repo_id = ensure_repo(conn, "demo-repo", "https://example.com/demo/repo.git")
        for ch in chunks:
            upsert_chunk_with_tsvector(conn, repo_id, ch)
        conn.commit()
        hits = search_chunks_lexical(conn, repo_id, "PaymentProcessor")
        print("Search hits for PaymentProcessor:", hits)
