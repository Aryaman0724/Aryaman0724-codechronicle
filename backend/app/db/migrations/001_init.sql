CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE repositories (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL,
    remote_url TEXT NOT NULL UNIQUE,
    default_branch TEXT NOT NULL DEFAULT 'main',
    last_indexed_sha TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE code_nodes (
    id UUID PRIMARY KEY,
    repo_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'class', 'function', 'module')),
    qualified_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    start_line INTEGER NOT NULL CHECK (start_line >= 1),
    end_line INTEGER NOT NULL CHECK (end_line >= start_line),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repo_id, qualified_name, file_path, start_line)
);

CREATE TABLE dependency_edges (
    id UUID PRIMARY KEY,
    repo_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    source_node_id UUID NOT NULL REFERENCES code_nodes(id) ON DELETE CASCADE,
    target_node_id UUID NOT NULL REFERENCES code_nodes(id) ON DELETE CASCADE,
    edge_type TEXT NOT NULL CHECK (edge_type IN ('imports', 'calls', 'inherits')),
    CHECK (source_node_id <> target_node_id),
    UNIQUE (repo_id, source_node_id, target_node_id, edge_type)
);

CREATE TABLE commit_snapshots (
    id UUID PRIMARY KEY,
    repo_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    sha TEXT NOT NULL,
    author TEXT NOT NULL,
    committed_at TIMESTAMPTZ NOT NULL,
    files_changed INTEGER NOT NULL DEFAULT 0 CHECK (files_changed >= 0),
    lines_added INTEGER NOT NULL DEFAULT 0 CHECK (lines_added >= 0),
    lines_deleted INTEGER NOT NULL DEFAULT 0 CHECK (lines_deleted >= 0),
    UNIQUE (repo_id, sha)
);

CREATE TABLE code_chunks (
    id UUID PRIMARY KEY,
    repo_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    commit_sha TEXT NOT NULL,
    file_path TEXT NOT NULL,
    symbol_name TEXT,
    start_line INTEGER NOT NULL CHECK (start_line >= 1),
    end_line INTEGER NOT NULL CHECK (end_line >= start_line),
    content TEXT NOT NULL,
    search_vector TSVECTOR,
    embedding VECTOR(1536),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_code_nodes_repo_file ON code_nodes (repo_id, file_path);
CREATE INDEX idx_dependency_edges_source ON dependency_edges (repo_id, source_node_id);
CREATE INDEX idx_dependency_edges_target ON dependency_edges (repo_id, target_node_id);
CREATE INDEX idx_commit_snapshots_repo_time ON commit_snapshots (repo_id, committed_at DESC);
CREATE INDEX idx_code_chunks_repo_file ON code_chunks (repo_id, file_path);