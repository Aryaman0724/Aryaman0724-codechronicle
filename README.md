# CodeChronicle

CodeChronicle is a code forensics and dependency blast-radius workspace. It combines Python AST & Git commit ingestion with an interactive `@xyflow/react` dependency graph, wave-layered blast-radius simulation, churn-weighted doomsday risk scoring, chronological commit crime-scene timelines, and PostgreSQL full-text chunk search.

## Architecture & Stack

- **Frontend (`frontend/`)**: Vite 8, React 19, TypeScript, `@xyflow/react`
- **Backend (`backend/`)**: FastAPI, Pydantic, Psycopg 3, Redis, Tree-sitter (`tree-sitter-python`)
- **Infrastructure (`docker-compose.yml`)**: PostgreSQL 16 (`pgvector/pgvector:pg16`) and Redis 7 (`redis:7-alpine`)

### Key Workspace Layout

```text
codechronicle/
├── docker-compose.yml
├── backend/
│   ├── requirements.txt
│   ├── app/
│   │   ├── api/main.py                # FastAPI routes & schemas
│   │   ├── db/migrations/001_init.sql # Postgres + pgvector schema
│   │   ├── graph/
│   │   │   ├── blast_radius.py        # Reverse-dependency BFS waves
│   │   │   ├── forensics.py           # Doomsday risk & crime-scene ranking
│   │   │   └── store.py               # Code node & dependency edge persistence
│   │   ├── ingestion/
│   │   │   ├── job_queue.py           # Redis deduplicated job queue & stages
│   │   │   ├── events.py              # Redis pub/sub event publisher
│   │   │   └── worker.py              # Git clone, AST parse, chunk & commit worker
│   │   ├── parser/python_ast.py       # Tree-sitter Python symbol & import parser
│   │   └── search/chunk_search.py     # Postgres tsvector lexical chunk search
│   └── tests/                         # Pytest unit & API test suite
└── frontend/
    ├── .env.example
    └── src/
        ├── api/codechronicle.ts       # Typed REST client
        ├── components/                # React Flow graph, timeline, job monitor, panels
        ├── data/presets.ts            # Sample Doomsday & Crime Scene payloads
        ├── graph/                     # Normalized graph adapters & wave layouts
        └── types/graph.ts             # Frontend graph schema
```

## Local Setup

### 1. Start PostgreSQL & Redis

```bash
docker compose up -d
```

Initialize the database schema (if not already applied):

```bash
docker exec -i codechronicle-pg psql -U postgres -d codechronicle < backend/app/db/migrations/001_init.sql
```

### 2. Backend API & Ingestion Worker

```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.api.main:app --reload --host 127.0.0.1 --port 8000
```

In a separate terminal (inside `backend/` with `.venv` active), start the background ingestion worker:

```bash
python -m app.ingestion.worker
```

### 3. Frontend

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:5173`.

## Available Backend Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health check |
| `POST` | `/ingest` | Enqueue deduplicated repository ingestion job in Redis (`202 Accepted`) |
| `GET` | `/jobs/{job_id}` | Fetch Redis job hash (`id`, `repo_id`, `commit_sha`, `stage`, `attempts`, `error`) |
| `GET` | `/chunks/search` | Lexical `tsvector` chunk search (`repo_id`, `q`, `limit`) |
| `GET` | `/repos/{repo_id}/graph` | Load repository `code_nodes` metadata and `dependency_edges` |
| `POST` | `/blast-radius` | Simulate wave-layered blast radius from supplied edges |
| `POST` | `/blast-radius/repo` | Simulate blast radius from PostgreSQL `dependency_edges` |
| `POST` | `/forensics/doomsday` | Compute fan-in, churn, and wave-weighted risk report |
| `POST` | `/forensics/crime-scene` | Rank high-churn files and commits from payload or PostgreSQL `commit_snapshots` |

## Verification

### Backend Tests

```bash
cd backend
pytest -v
```

### Frontend Type-Check & Build

```bash
cd frontend
npx tsc --noEmit
npm run build
```
