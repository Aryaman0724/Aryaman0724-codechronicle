# CodeChronicle — Technical Architecture & Engineering Documentation

**Repository**: https://github.com/Aryaman0724/Aryaman0724-codechronicle (`main`, commit `c40453c`)

CodeChronicle is a full-stack code forensics and dependency blast-radius platform. It parses Python repositories with Tree-sitter, indexes lexical code chunks and Git commit churn into PostgreSQL, executes asynchronous repository ingestion via Redis queues, and presents an interactive `@xyflow/react` forensic workspace alongside synchronized tabular and raw JSON views.

---

## 1. System Architecture

```mermaid
flowchart LR
  UI["Frontend (React 19 + Vite 8 + @xyflow/react)"] -->|HTTP REST :8000| API["FastAPI API (app/api/main.py)"]
  API -->|Enqueue & Job Hash| REDIS["Redis 7 (:6379)"]
  API -->|SQL Queries| PG["PostgreSQL 16 + pgvector (:5432)"]
  WORKER["Ingestion Worker (app/ingestion/worker.py)"] -->|LPOP & Stage Updates| REDIS
  WORKER -->|Git Clone & Log| GIT["Git Repositories"]
  WORKER -->|AST Symbols & Imports| TS["Tree-sitter Python Parser"]
  WORKER -->|Persist Nodes, Edges, Chunks, Commits| PG
```

### Technology Stack

| Layer | Technologies & Versions | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React `^19.3.1`, Vite `^8.4.0`, TypeScript `~7.0.2`, `@xyflow/react` `^13.1.0` | Interactive dependency/blast-radius graph, commit timeline, chunk search UI, job monitor |
| **Backend API** | FastAPI `0.166.0`, Pydantic `2.14.4`, Uvicorn `0.56.0` | REST endpoints, request ID logging middleware, CORS |
| **Data & Queue** | PostgreSQL (`pgvector/pgvector:pg16`), Psycopg `3.3.10`, Redis `7-alpine` / `redis==8.2.0` | Graph/chunk/commit storage, full-text `tsvector` search, deduplicated job queue & pub/sub |
| **Code Parsing** | `tree-sitter==0.27.0`, `tree-sitter-python==0.25.0` | AST extraction of classes, functions, and imports |
| **Testing** | Pytest `9.2.0`, HTTPX `0.29.0`, `tsc --noEmit` | Backend unit/API tests and strict frontend TypeScript checking |

---

## 2. Database Schema ([001_init.sql](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/db/migrations/001_init.sql))

All relational data lives in five PostgreSQL tables (with `pgvector` extension enabled):

1. **`repositories`**:
   - `id` (`UUID` PK), `name`, `remote_url` (UNIQUE), `default_branch` (`'main'`), `last_indexed_sha`, `created_at`.
2. **`code_nodes`**:
   - `id` (`UUID` PK), `repo_id` (FK → `repositories.id`), `kind` (`'file' | 'class' | 'function' | 'module'`), `qualified_name`, `file_path`, `start_line`, `end_line`, `created_at`.
   - Unique key: `(repo_id, qualified_name, file_path, start_line)`.
   - Indexed on `(repo_id, file_path)` via `idx_code_nodes_repo_file`.
3. **`dependency_edges`**:
   - `id` (`UUID` PK), `repo_id` (FK), `source_node_id` (FK → `code_nodes.id`), `target_node_id` (FK → `code_nodes.id`), `edge_type` (`'imports' | 'calls' | 'inherits'`).
   - Enforces `source_node_id <> target_node_id` and uniqueness on `(repo_id, source_node_id, target_node_id, edge_type)`.
   - Indexed on `(repo_id, source_node_id)` and `(repo_id, target_node_id)`.
4. **`commit_snapshots`**:
   - `id` (`UUID` PK), `repo_id` (FK), `sha`, `author`, `committed_at` (`TIMESTAMPTZ`), `files_changed` (`INTEGER`), `lines_added` (`INTEGER`), `lines_deleted` (`INTEGER`).
   - Unique key: `(repo_id, sha)`, indexed on `(repo_id, committed_at DESC)`.
5. **`code_chunks`**:
   - `id` (`UUID` PK), `repo_id` (FK), `commit_sha`, `file_path`, `symbol_name`, `start_line`, `end_line`, `content`, `search_vector` (`TSVECTOR`), `embedding` (`VECTOR(1536)`), `created_at`.
   - Indexed on `(repo_id, file_path)`.

---

## 3. Backend API & Core Algorithms

### Request Middleware & CORS ([main.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/api/main.py))
- **CORS**: Allows `http://localhost:5173`, `http://localhost:3000`, `http://127.0.0.1:5173`, `http://127.0.0.1:3000`, plus comma-separated origins from `CORS_ALLOW_ORIGINS`.
- **Request Logging**: `log_requests` attaches or echoes `X-Request-ID` on every response and logs `req_id`, `method`, `path`, `status`, and `duration_ms`.

### Endpoint Reference

| Method & Path | Request Schema | Response Structure | Backing Implementation |
| :--- | :--- | :--- | :--- |
| `GET /health` | — | `{"status": "ok"}` | [main.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/api/main.py#L105-L107) |
| `POST /ingest` | `{"repo_id": str, "commit_sha": str}` | `202`: `{"job_id": str, "created": bool, "stage": "QUEUED"}` | [`enqueue_ingest_job`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/ingestion/job_queue.py#L13-L36) |
| `GET /jobs/{job_id}` | Path: `job_id` | Redis hash: `id`, `repo_id`, `commit_sha`, `stage`, `attempts`, `max_retries`, `error` (`404` if missing) | [main.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/api/main.py#L120-L126) |
| `GET /chunks/search` | Query: `repo_id`, `q`, `limit` (default `5`) | `{"repo_id", "query", "count", "hits": [{file_path, symbol_name, lines, commit_sha, rank}]}` | [`search_chunks_lexical`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/search/chunk_search.py#L61-L65) |
| `GET /repos/{repo_id}/graph` | Path: `repo_id` | `{"repo_id", "nodes": [{id, kind, qualified_name, file_path, start_line, end_line}], "edges": [{source, target, edge_type}]}` | [`load_graph_for_repo`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/store.py#L54-L81) |
| `POST /blast-radius` | `{"origin_id", "max_depth" (1..10), "edges": [{source, target, edge_type}]}` | `{"origin_id", "max_depth", "waves": {"1": [...], ...}}` | [`simulate_blast_radius`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/blast_radius.py#L12-L38) |
| `POST /blast-radius/repo` | `{"repo_id", "origin_id", "max_depth" (1..10)}` | `{"repo_id", "origin_id", "max_depth", "waves": {"1": [...], ...}}` | [`load_edges_for_repo`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/store.py#L47-L51) + BFS |
| `POST /forensics/doomsday` | `{"origin_id", "max_depth", "edges", "churn_by_node"}` | `{"origin_id", "total_impacted", "aggregate_risk_score", "waves": [{wave, label, nodes: [{node_id, fan_in, churn, risk_score}]}]}` | [`build_doomsday_report`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L36-L86) |
| `POST /forensics/crime-scene` | `{"file_path", "commits": [...], "repo_id"?: str}` | When `commits` provided: `{"file_path", "commits"}`. When `commits` is `[]`: `{"file_path", "repo_id", "hot_files", "commits"}` | [`rank_crime_scene_commits`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L89-L104) / [`query_crime_scene_from_postgres`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L221-L236) |

### Blast Radius & Risk Scoring Logic
- **Reverse-Dependency BFS** ([blast_radius.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/blast_radius.py)): Edges represent `source -> target` (dependent → dependency). Starting from `origin_id` at depth `0`, BFS follows reverse adjacency (`target -> sources`) up to `max_depth`, tracking `visited` to avoid infinite loops on dependency cycles.
- **Doomsday Risk Formula** ([forensics.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L62-L74)):
  - Wave decay weight: `1.0` (Wave 1), `0.6` (Wave 2), `0.3` (Wave 3), `0.2` (Wave 4+).
  - Per-node score: $\text{round}(\text{wave\_weight} \times (1.0 + \text{fan\_in} \times 0.25 + \text{churn} \times 0.02), 2)$.
- **Crime Scene Ranking** ([forensics.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L89-L143)):
  - Commit churn is `lines_added + lines_deleted`. Commits are sorted by `(churn, committed_at)` descending.

### Ingestion Pipeline ([worker.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/ingestion/worker.py))
- **Deduplication**: `enqueue_ingest_job` uses a Redis `SET NX` lock on `codechronicle:dedup:{repo_id}:{commit_sha}` so duplicate triggers attach to the existing `job_id` (`created: false`).
- **Stages**: `QUEUED` → `CLONING` (20%) → `PARSING` (45%) → `GRAPHING` (70%) → `EMBEDDING` (90%) → `READY` (100%) or `FAILED`.
- **Retries**: Failures up to `max_retries` re-push the job to `codechronicle:jobs:queue` with exponential backoff (`base_backoff_sec * 2^(attempts - 1)`).
- **Stage Events**: `publish_job_stage` broadcasts progress JSON onto Redis Pub/Sub channel `codechronicle:events`.

---

## 4. Frontend Workspace Architecture

### Data Flow & Normalization

```mermaid
flowchart TD
  API["codechronicleApi (src/api/codechronicle.ts)"] --> ADAPTERS["Graph Adapters (src/graph/adapters.ts)"]
  ADAPTERS --> DATASET["Normalized GraphDataset (src/types/graph.ts)"]
  DATASET --> LAYOUT["Wave Layout Engine (src/graph/layout.ts)"]
  LAYOUT --> FLOW["GraphCanvas (@xyflow/react)"]
  DATASET --> INSPECTOR["NodeInspector (Incoming / Outgoing Edges)"]
  API --> PANEL["ForensicDataPanel (Synced Tables & Raw JSON)"]
  API --> TIMELINE["CommitTimeline (Chronological Churn Spikes)"]
```

### Module Inventory

- **[src/api/codechronicle.ts](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/api/codechronicle.ts)**: Typed fetch wrapper using `VITE_API_BASE_URL` (default `http://localhost:8000`) for all endpoints.
- **[src/types/graph.ts](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/types/graph.ts)**: Unified `GraphNode`, `GraphEdge`, `GraphDataset`, `GraphLayoutMode`, `WorkspaceDisplayMode`, and `GraphOverlayOptions` (`sizeByChurn`, `colorByRisk`, `showEdgeLabels`, `showContextNodes`, `waveFilter`, `minChurn`).
- **[src/graph/adapters.ts](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/graph/adapters.ts)**:
  - `mapBlastRadiusToGraph`: Combines `RepoBlastRadiusResponse.waves` with cached `RepoGraphResponse` node metadata and dependency edges (falling back to labeled `inferred` wave links if repo edges aren't loaded).
  - `mapDoomsdayToGraph`: Maps `DoomsdayResponse.waves` + submitted `EdgeInput[]` + `churn_by_node`, surfacing unimpacted/disconnected nodes in wave `-1` (`Context`).
  - `mapCrimeSceneToGraph`: Maps target `file_path` (wave `0`), `hot_files` (wave `1`), and `commits` (`commit:${sha}` nodes linked via `touches` edges), overlaid with matching file-level repo dependency edges when available.
- **[src/graph/layout.ts](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/graph/layout.ts)**: Deterministic `Wave Columns` (`colGap = 290`, `rowGap = 116`) and `Radial Rings` (`ringStep = 235`) coordinate calculation sorted by risk score and churn.
- **[src/components/GraphCanvas.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/GraphCanvas.tsx)**: `@xyflow/react` viewport with custom `ForensicFlowNode` cards, minimap, zoom/pan controls, dot background, animated blast-path edges, wave/churn filtering, and connected-neighborhood dimming on node selection.
- **[src/components/GraphControls.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/GraphControls.tsx)**: Layout mode buttons, wave filter pills (`All`, `W1..WN`), `Min Churn` range slider, overlay checkboxes, and color legend.
- **[src/components/NodeInspector.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/NodeInspector.tsx)**: Selected-node telemetry card listing clickable **Incoming Dependents** and **Outgoing Dependencies**, file/line info, and `Set as Origin ID` / `Inspect Crime Scene` jump buttons.
- **[src/components/CommitTimeline.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/CommitTimeline.tsx)**: Chronological stacked bar visualization (`lines_added` green vs. `lines_deleted` crimson), peak spike callout, author filter pills, and synchronized selection with the graph and commit table.
- **[src/components/ForensicDataPanel.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/ForensicDataPanel.tsx)**: Synchronized tables (Blast Radius waves, Doomsday node scores, Crime Scene hot files & commits) paired with toggleable raw JSON and one-click `Copy JSON`.
- **[src/components/IngestMonitor.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/IngestMonitor.tsx)**: Trigger `POST /ingest`, inspect `GET /jobs/{job_id}` with a 6-stage pipeline tracker, 2s auto-polling, deduplication badge, and recent session jobs table.
- **[src/components/ChunkSearchPanel.tsx](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/components/ChunkSearchPanel.tsx)**: Lexical search with client-side file path, symbol, and minimum-rank filters, rank bars, Raw JSON toggle, and direct forensic jump actions.
- **[src/data/presets.ts](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/frontend/src/data/presets.ts)**: One-click sample payloads (`Payment Core Cascade`, `Auth Token Verification`, `Payment Processor Churn Spike`, `Auth Guard Hotfix Sequence`).

---

## 5. Verification & Operational Notes

### Verified Checks (Observed Session Results)
- **Backend Pytest Suite**: `backend/.venv/Scripts/python.exe -m pytest -v` → **22 passed** in `2.33s` (covering blast radius BFS, Tree-sitter AST chunking, Git worker ingestion, forensics ranking, and all API routes with mocked DB/Redis in `test_api.py`).
- **Frontend Type-Check & Production Build**: `npx tsc --noEmit` and `npm run build` inside `frontend/` → **exited `0`** (`47 modules transformed`, built in `218ms`).

### Known Constraints & Future Improvements
1. **Commit-File Granularity in PostgreSQL**: [`commit_snapshots`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/db/migrations/001_init.sql#L34-L44) stores commit-level aggregates (`files_changed` as `INTEGER`), so [`load_commit_records_from_postgres`](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L214) assigns `file_path="<repository>"` for DB-loaded commits. Adding a `commit_file_stats` table (or JSONB column) would enable per-file DB commit filtering without overrides.
2. **Environment Configuration**: `DB_DSN` in [main.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/api/main.py#L24) and [forensics.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/graph/forensics.py#L7) and Redis URL in [job_queue.py](file:///c:/Users/ARYAMAN%20LATISH/Documents/codechronicle/backend/app/ingestion/job_queue.py#L9) default to localhost strings; reading `DATABASE_URL` / `REDIS_URL` from environment variables would simplify container/cloud deployments.
3. **Bundle Chunking**: Vite production build emits a >500 kB chunk warning (`519.62 kB` JS) due to `@xyflow/react`; lazy-loading `GraphCanvas` via `React.lazy` can split the bundle if desired.
