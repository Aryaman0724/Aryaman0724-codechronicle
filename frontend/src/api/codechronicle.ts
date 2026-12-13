const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export interface IngestResponse {
  job_id: string;
  created: boolean;
  stage: string;
}

export interface IngestJobStatus {
  id?: string;
  repo_id?: string;
  commit_sha?: string;
  stage?: string;
  attempts?: string;
  max_retries?: string;
  error?: string;
  [key: string]: string | undefined;
}

export interface EdgeInput {
  source: string;
  target: string;
  edge_type?: string;
}

export interface ChunkHit {
  file_path: string;
  symbol_name: string;
  lines: string;
  commit_sha: string;
  rank: number;
}

export interface ChunkSearchResponse {
  repo_id: string;
  query: string;
  count: number;
  hits: ChunkHit[];
}

export interface CodeNodeMeta {
  id: string;
  kind: "file" | "class" | "function" | "module" | string;
  qualified_name: string;
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface RepoGraphResponse {
  repo_id: string;
  nodes: CodeNodeMeta[];
  edges: EdgeInput[];
}

export interface RepoBlastRadiusResponse {
  repo_id: string;
  origin_id: string;
  max_depth: number;
  waves: Record<string, string[]>;
}

export interface DoomsdayRequest {
  origin_id: string;
  max_depth?: number;
  edges: EdgeInput[];
  churn_by_node?: Record<string, number>;
}

export interface DoomsdayNodeDetail {
  node_id: string;
  fan_in: number;
  churn: number;
  risk_score: number;
}

export interface DoomsdayWave {
  wave: number;
  label: string;
  nodes: DoomsdayNodeDetail[];
}

export interface DoomsdayResponse {
  origin_id: string;
  total_impacted: number;
  aggregate_risk_score: number;
  waves: DoomsdayWave[];
}

export interface CommitInput {
  sha: string;
  author: string;
  committed_at: string;
  file_path: string;
  lines_added: number;
  lines_deleted: number;
}

export interface CrimeSceneRequest {
  file_path: string;
  commits: CommitInput[];
  repo_id?: string;
}

export interface CrimeSceneCommit {
  sha: string;
  author: string;
  committed_at: string;
  file_path: string;
  churn: number;
  lines_added: number;
  lines_deleted: number;
}

export interface CrimeSceneHotFile {
  file_path: string;
  churn: number;
  lines_added: number;
  lines_deleted: number;
  commits_count: number;
}

export interface CrimeSceneResponse {
  file_path: string;
  repo_id?: string | null;
  hot_files?: CrimeSceneHotFile[];
  commits: CrimeSceneCommit[];
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status} on ${path}: ${text || res.statusText}`);
  }

  return res.json() as Promise<T>;
}

export const codechronicleApi = {
  health: () => requestJson<{ status: string }>("/health"),

  triggerIngest: (repo_id: string, commit_sha: string) =>
    requestJson<IngestResponse>("/ingest", {
      method: "POST",
      body: JSON.stringify({ repo_id, commit_sha }),
    }),

  getJobStatus: (jobId: string) =>
    requestJson<IngestJobStatus>(`/jobs/${encodeURIComponent(jobId)}`),

  searchChunks: (repoId: string, q: string, limit = 10) =>
    requestJson<ChunkSearchResponse>(
      `/chunks/search?repo_id=${encodeURIComponent(repoId)}&q=${encodeURIComponent(q)}&limit=${limit}`
    ),

  getRepoGraph: (repoId: string) =>
    requestJson<RepoGraphResponse>(`/repos/${encodeURIComponent(repoId)}/graph`),

  repoBlastRadius: (repo_id: string, origin_id: string, max_depth = 3) =>
    requestJson<RepoBlastRadiusResponse>("/blast-radius/repo", {
      method: "POST",
      body: JSON.stringify({ repo_id, origin_id, max_depth }),
    }),

  doomsday: (payload: DoomsdayRequest) =>
    requestJson<DoomsdayResponse>("/forensics/doomsday", {
      method: "POST",
      body: JSON.stringify({
        max_depth: 3,
        churn_by_node: {},
        ...payload,
        edges: payload.edges.map((e) => ({ ...e, edge_type: e.edge_type ?? "imports" })),
      }),
    }),

  crimeScene: (payload: CrimeSceneRequest) =>
    requestJson<CrimeSceneResponse>("/forensics/crime-scene", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
