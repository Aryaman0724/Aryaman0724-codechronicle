from fastapi.testclient import TestClient
from app.api import main as api_main
from app.graph.blast_radius import Edge

client = TestClient(api_main.app)


def test_health_endpoint():
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}
    assert "x-request-id" in resp.headers


def test_blast_radius_endpoint():
    payload = {
        "origin_id": "core",
        "max_depth": 2,
        "edges": [
            {"source": "svc", "target": "core", "edge_type": "calls"},
            {"source": "api", "target": "svc", "edge_type": "calls"},
        ],
    }
    resp = client.post("/blast-radius", json=payload)
    assert resp.status_code == 200
    assert resp.json()["waves"] == {"1": ["svc"], "2": ["api"]}


def test_ingest_endpoint_returns_202(monkeypatch):
    monkeypatch.setattr(api_main, "get_redis", lambda: object())
    monkeypatch.setattr(api_main, "enqueue_ingest_job", lambda r, repo_id, commit_sha: ("job-test-1", True))
    resp = client.post("/ingest", json={"repo_id": "repo-1", "commit_sha": "1234abcd"})
    assert resp.status_code == 202
    assert resp.json() == {"job_id": "job-test-1", "created": True, "stage": "QUEUED"}


def test_get_job_status_found(monkeypatch):
    class DummyRedis:
        def hgetall(self, key):
            assert key == "codechronicle:job:job-123"
            return {"id": "job-123", "stage": "READY", "attempts": "1"}

    monkeypatch.setattr(api_main, "get_redis", lambda: DummyRedis())
    resp = client.get("/jobs/job-123")
    assert resp.status_code == 200
    assert resp.json() == {"id": "job-123", "stage": "READY", "attempts": "1"}


def test_get_job_status_not_found(monkeypatch):
    class DummyRedis:
        def hgetall(self, key):
            return {}

    monkeypatch.setattr(api_main, "get_redis", lambda: DummyRedis())
    resp = client.get("/jobs/missing-job")
    assert resp.status_code == 404
    assert resp.json()["detail"] == "Job not found"


def test_repo_blast_radius_endpoint(monkeypatch):
    class DummyConn:
        def __enter__(self):
            return self
        def __exit__(self, exc_type, exc, tb):
            return False

    monkeypatch.setattr(api_main.psycopg, "connect", lambda dsn: DummyConn())
    monkeypatch.setattr(
        api_main,
        "load_edges_for_repo",
        lambda conn, repo_id: [
            Edge(source="node-svc", target="node-core", edge_type="imports"),
            Edge(source="node-api", target="node-svc", edge_type="imports"),
        ],
    )
    resp = client.post(
        "/blast-radius/repo",
        json={"repo_id": "repo-uuid-1", "origin_id": "node-core", "max_depth": 2},
    )
    assert resp.status_code == 200
    assert resp.json() == {
        "repo_id": "repo-uuid-1",
        "origin_id": "node-core",
        "max_depth": 2,
        "waves": {"1": ["node-svc"], "2": ["node-api"]},
    }


def test_forensics_doomsday_endpoint():
    payload = {
        "origin_id": "auth_core",
        "max_depth": 2,
        "edges": [
            {"source": "billing_service", "target": "auth_core", "edge_type": "imports"},
            {"source": "checkout_api", "target": "billing_service", "edge_type": "calls"},
        ],
        "churn_by_node": {"billing_service": 25, "checkout_api": 80},
    }
    resp = client.post("/forensics/doomsday", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["origin_id"] == "auth_core"
    assert body["total_impacted"] == 2


def test_forensics_crime_scene_endpoint():
    payload = {
        "file_path": "app/payments/processor.py",
        "commits": [
            {
                "sha": "c_low",
                "author": "arya",
                "committed_at": "2026-12-08T10:15:00Z",
                "file_path": "app/payments/processor.py",
                "lines_added": 5,
                "lines_deleted": 2,
            },
            {
                "sha": "c_high",
                "author": "sam",
                "committed_at": "2026-12-10T16:40:00Z",
                "file_path": "app/payments/processor.py",
                "lines_added": 70,
                "lines_deleted": 30,
            },
        ],
    }
    resp = client.post("/forensics/crime-scene", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["file_path"] == "app/payments/processor.py"
    assert body["commits"][0]["sha"] == "c_high"


def test_chunks_search_endpoint(monkeypatch):
    class DummyConn:
        def __enter__(self):
            return self
        def __exit__(self, exc_type, exc, tb):
            return False

    monkeypatch.setattr(api_main.psycopg, "connect", lambda dsn: DummyConn())
    monkeypatch.setattr(
        api_main,
        "search_chunks_lexical",
        lambda conn, repo_id, q, limit=5: [{"symbol_name": "PaymentProcessor", "repo_id": repo_id}],
    )
    resp = client.get("/chunks/search", params={"repo_id": "repo-1", "q": "PaymentProcessor", "limit": 5})
    assert resp.status_code == 200
    body = resp.json()
    assert body["count"] == 1
    assert body["hits"][0]["symbol_name"] == "PaymentProcessor"


def test_repo_graph_endpoint(monkeypatch):
    class DummyConn:
        def __enter__(self):
            return self
        def __exit__(self, exc_type, exc, tb):
            return False

    monkeypatch.setattr(api_main.psycopg, "connect", lambda dsn: DummyConn())
    monkeypatch.setattr(
        api_main,
        "load_graph_for_repo",
        lambda conn, repo_id: {
            "repo_id": repo_id,
            "nodes": [
                {
                    "id": "node-core",
                    "kind": "function",
                    "qualified_name": "billing.py::charge",
                    "file_path": "billing.py",
                    "start_line": 1,
                    "end_line": 12,
                }
            ],
            "edges": [{"source": "node-svc", "target": "node-core", "edge_type": "calls"}],
        },
    )
    resp = client.get("/repos/repo-uuid-1/graph")
    assert resp.status_code == 200
    body = resp.json()
    assert body["repo_id"] == "repo-uuid-1"
    assert len(body["nodes"]) == 1
    assert body["edges"][0]["edge_type"] == "calls"


def test_forensics_crime_scene_passes_repo_id(monkeypatch):
    captured = {}

    def fake_query(file_path=None, repo_id=None, db_dsn=None, limit=20):
        captured["file_path"] = file_path
        captured["repo_id"] = repo_id
        return {"repo_id": repo_id, "file_path": file_path, "hot_files": [], "commits": []}

    monkeypatch.setattr(api_main, "query_crime_scene_from_postgres", fake_query)
    resp = client.post(
        "/forensics/crime-scene",
        json={"file_path": "app_caller.py", "repo_id": "repo-uuid-1", "commits": []},
    )
    assert resp.status_code == 200
    assert captured == {"file_path": "app_caller.py", "repo_id": "repo-uuid-1"}
    assert resp.json()["repo_id"] == "repo-uuid-1"
