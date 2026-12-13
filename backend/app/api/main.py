import logging
import os
import time
import uuid
from datetime import datetime
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
import psycopg
from app.graph.blast_radius import Edge, simulate_blast_radius
from app.graph.forensics import (
    CommitRecord,
    build_doomsday_report,
    query_crime_scene_from_postgres,
    rank_crime_scene_commits,
)
from app.graph.store import load_edges_for_repo, load_graph_for_repo
from app.ingestion.job_queue import enqueue_ingest_job, get_redis
from app.search.chunk_search import search_chunks_lexical

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("codechronicle.api")
DB_DSN = "postgresql://postgres:postgres@localhost:5432/codechronicle"

app = FastAPI(title="CodeChronicle API")

default_origins = [
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
]
extra_origins = [
    o.strip()
    for o in os.getenv("CORS_ALLOW_ORIGINS", "").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=default_origins + extra_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def log_requests(request: Request, call_next):
    req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - start) * 1000
    response.headers["X-Request-ID"] = req_id
    logger.info("req_id=%s method=%s path=%s status=%s duration_ms=%.2f", req_id, request.method, request.url.path, response.status_code, elapsed_ms)
    return response


class IngestRequest(BaseModel):
    repo_id: str = Field(min_length=1)
    commit_sha: str = Field(min_length=4)


class EdgeInput(BaseModel):
    source: str
    target: str
    edge_type: str = "imports"


class BlastRadiusRequest(BaseModel):
    origin_id: str
    max_depth: int = Field(default=3, ge=1, le=10)
    edges: list[EdgeInput]


class RepoBlastRadiusRequest(BaseModel):
    repo_id: str = Field(min_length=1)
    origin_id: str = Field(min_length=1)
    max_depth: int = Field(default=3, ge=1, le=10)


class DoomsdayRequest(BaseModel):
    origin_id: str = Field(min_length=1)
    max_depth: int = Field(default=3, ge=1, le=10)
    edges: list[EdgeInput]
    churn_by_node: dict[str, int] = Field(default_factory=dict)


class CommitInput(BaseModel):
    sha: str
    author: str
    committed_at: datetime
    file_path: str
    lines_added: int = Field(ge=0)
    lines_deleted: int = Field(ge=0)


class CrimeSceneRequest(BaseModel):
    file_path: str = Field(min_length=1)
    commits: list[CommitInput] = Field(default_factory=list)
    repo_id: str | None = None


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.post("/ingest", status_code=status.HTTP_202_ACCEPTED)
def trigger_ingest(req: IngestRequest) -> JSONResponse:
    r = get_redis()
    job_id, created = enqueue_ingest_job(r, req.repo_id, req.commit_sha)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={"job_id": job_id, "created": created, "stage": "QUEUED"},
    )


@app.get("/jobs/{job_id}")
def get_job_status(job_id: str) -> dict:
    r = get_redis()
    job_data = r.hgetall(f"codechronicle:job:{job_id}")
    if not job_data:
        raise HTTPException(status_code=404, detail="Job not found")
    return job_data


@app.post("/blast-radius")
def blast_radius(req: BlastRadiusRequest) -> dict:
    graph_edges = [Edge(e.source, e.target, e.edge_type) for e in req.edges]
    waves = simulate_blast_radius(graph_edges, req.origin_id, max_depth=req.max_depth)
    return {"origin_id": req.origin_id, "max_depth": req.max_depth, "waves": waves}


@app.get("/repos/{repo_id}/graph")
def get_repo_graph(repo_id: str) -> dict:
    with psycopg.connect(DB_DSN) as conn:
        return load_graph_for_repo(conn, repo_id)


@app.post("/blast-radius/repo")
def repo_blast_radius(req: RepoBlastRadiusRequest) -> dict:
    with psycopg.connect(DB_DSN) as conn:
        edges = load_edges_for_repo(conn, req.repo_id)
    waves = simulate_blast_radius(edges, req.origin_id, max_depth=req.max_depth)
    return {"repo_id": req.repo_id, "origin_id": req.origin_id, "max_depth": req.max_depth, "waves": waves}


@app.post("/forensics/doomsday")
def forensics_doomsday(req: DoomsdayRequest) -> dict:
    graph_edges = [Edge(e.source, e.target, e.edge_type) for e in req.edges]
    return build_doomsday_report(
        graph_edges,
        req.origin_id,
        churn_by_node=req.churn_by_node,
        max_depth=req.max_depth,
    )


@app.post("/forensics/crime-scene")
def forensics_crime_scene(req: CrimeSceneRequest) -> dict:
    if req.commits:
        records = [
            CommitRecord(
                sha=c.sha,
                author=c.author,
                committed_at=c.committed_at,
                file_path=c.file_path,
                lines_added=c.lines_added,
                lines_deleted=c.lines_deleted,
            )
            for c in req.commits
        ]
        ranked = rank_crime_scene_commits(records, req.file_path)
        return {"file_path": req.file_path, "commits": ranked}

    repo_id = getattr(req, "repo_id", None)
    try:
        live = query_crime_scene_from_postgres(
            file_path=req.file_path,
            repo_id=repo_id,
            db_dsn=DB_DSN,
        )
        return {
            "file_path": req.file_path,
            "repo_id": repo_id,
            "hot_files": live["hot_files"],
            "commits": live["commits"],
        }
    except Exception:
        return {
            "file_path": req.file_path,
            "repo_id": repo_id,
            "hot_files": [],
            "commits": [],
        }


@app.get("/chunks/search")
def chunks_search(repo_id: str, q: str, limit: int = 5) -> dict:
    with psycopg.connect(DB_DSN) as conn:
        hits = search_chunks_lexical(conn, repo_id, q, limit=limit)
    return {"repo_id": repo_id, "query": q, "count": len(hits), "hits": hits}