import uuid
import psycopg


def ensure_repo(conn, name: str, remote_url: str, default_branch: str = "main") -> str:
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM repositories WHERE remote_url = %s", (remote_url,))
        row = cur.fetchone()
        if row:
            return str(row[0])
        repo_id = str(uuid.uuid4())
        cur.execute("INSERT INTO repositories (id, name, remote_url, default_branch) VALUES (%s, %s, %s, %s)", (repo_id, name, remote_url, default_branch))
        return repo_id


def upsert_code_node(conn, repo_id: str, kind: str, qualified_name: str, file_path: str, start_line: int, end_line: int) -> str:
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM code_nodes WHERE repo_id = %s AND qualified_name = %s AND file_path = %s AND start_line = %s", (repo_id, qualified_name, file_path, start_line))
        row = cur.fetchone()
        if row:
            return str(row[0])
        node_id = str(uuid.uuid4())
        cur.execute("INSERT INTO code_nodes (id, repo_id, kind, qualified_name, file_path, start_line, end_line) VALUES (%s, %s, %s, %s, %s, %s, %s)", (node_id, repo_id, kind, qualified_name, file_path, start_line, end_line))
        return node_id


def add_dependency_edge(conn, repo_id: str, source_node_id: str, target_node_id: str, edge_type: str = "imports") -> None:
    if source_node_id == target_node_id:
        return
    with conn.cursor() as cur:
        cur.execute("INSERT INTO dependency_edges (id, repo_id, source_node_id, target_node_id, edge_type) VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING", (str(uuid.uuid4()), repo_id, source_node_id, target_node_id, edge_type))


if __name__ == "__main__":
    dsn = "postgresql://postgres:postgres@localhost:5432/codechronicle"
    with psycopg.connect(dsn) as conn:
        repo_id = ensure_repo(conn, "demo-repo", "[https://example.com/demo/repo.git](https://example.com/demo/repo.git)")
        n_charge = upsert_code_node(conn, repo_id, "function", "billing.charge_customer", "billing.py", 1, 10)
        n_run = upsert_code_node(conn, repo_id, "function", "PaymentProcessor.run", "payment.py", 6, 7)
        add_dependency_edge(conn, repo_id, n_run, n_charge, "calls")
        conn.commit()
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM code_nodes WHERE repo_id = %s", (repo_id,))
            print("Saved nodes:", cur.fetchone()[0])


def load_edges_for_repo(conn, repo_id: str):
    from app.graph.blast_radius import Edge
    with conn.cursor() as cur:
        cur.execute("SELECT source_node_id, target_node_id, edge_type FROM dependency_edges WHERE repo_id = %s", (repo_id,))
        return [Edge(source=str(r[0]), target=str(r[1]), edge_type=r[2]) for r in cur.fetchall()]


def load_graph_for_repo(conn, repo_id: str) -> dict:
    """Load all code nodes and dependency edges for a repository."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, kind, qualified_name, file_path, start_line, end_line
            FROM code_nodes
            WHERE repo_id = %s
            ORDER BY file_path, start_line
            """,
            (repo_id,),
        )
        nodes = [
            {
                "id": str(r[0]),
                "kind": r[1],
                "qualified_name": r[2],
                "file_path": r[3],
                "start_line": int(r[4]),
                "end_line": int(r[5]),
            }
            for r in cur.fetchall()
        ]
    edges = [
        {"source": e.source, "target": e.target, "edge_type": e.edge_type}
        for e in load_edges_for_repo(conn, repo_id)
    ]
    return {"repo_id": repo_id, "nodes": nodes, "edges": edges}
