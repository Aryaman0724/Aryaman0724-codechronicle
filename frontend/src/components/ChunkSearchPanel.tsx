import { useMemo, useState } from "react";
import type { ChunkHit, RepoGraphResponse } from "../api/codechronicle";

interface ChunkSearchPanelProps {
  query: string;
  onQueryChange: (q: string) => void;
  hits: ChunkHit[];
  loading: boolean;
  repoGraph: RepoGraphResponse | null;
  onSearch: () => void;
  onInspectCrimeScene: (filePath: string) => void;
  onJumpToBlastRadius: (originNodeId: string) => void;
}

export function ChunkSearchPanel({
  query,
  onQueryChange,
  hits,
  loading,
  repoGraph,
  onSearch,
  onInspectCrimeScene,
  onJumpToBlastRadius,
}: ChunkSearchPanelProps) {
  const [fileFilter, setFileFilter] = useState("");
  const [symbolFilter, setSymbolFilter] = useState("");
  const [minRank, setMinRank] = useState(0);
  const [showRaw, setShowRaw] = useState(false);

  const filteredHits = useMemo(() => {
    const f = fileFilter.trim().toLowerCase();
    const s = symbolFilter.trim().toLowerCase();
    return hits.filter((h) => {
      if (f && !h.file_path.toLowerCase().includes(f)) return false;
      if (s && !(h.symbol_name || "").toLowerCase().includes(s)) return false;
      if (h.rank < minRank) return false;
      return true;
    });
  }, [hits, fileFilter, symbolFilter, minRank]);

  const maxRank = useMemo(
    () => Math.max(0.0001, ...hits.map((h) => h.rank)),
    [hits]
  );

  function findMatchingNodeId(hit: ChunkHit): string | null {
    if (!repoGraph) return null;
    const bySymbol = repoGraph.nodes.find(
      (n) =>
        n.file_path === hit.file_path &&
        hit.symbol_name &&
        n.qualified_name.endsWith(`::${hit.symbol_name}`)
    );
    if (bySymbol) return bySymbol.id;
    const byFile = repoGraph.nodes.find((n) => n.file_path === hit.file_path);
    return byFile?.id ?? null;
  }

  return (
    <div className="cc-card">
      <div className="cc-action-row">
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSearch();
          }}
          placeholder="Search symbol or lexical term (e.g. PaymentProcessor, compute)..."
          style={{ flex: 1, minWidth: 240 }}
        />
        <button type="button" className="primary" onClick={onSearch} disabled={loading}>
          {loading ? "Searching..." : "Search Chunks"}
        </button>
        <button type="button" onClick={() => setShowRaw((v) => !v)} disabled={hits.length === 0}>
          {showRaw ? "Cards View" : "Raw JSON"}
        </button>
      </div>

      {hits.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr 180px",
            gap: 10,
            marginBottom: 14,
            padding: 10,
            borderRadius: 8,
            background: "var(--code-bg)",
            border: "1px solid var(--border)",
          }}
        >
          <label className="cc-field">
            Filter File Path
            <input
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
              placeholder="e.g. billing.py"
            />
          </label>
          <label className="cc-field">
            Filter Symbol
            <input
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              placeholder="e.g. charge"
            />
          </label>
          <label className="cc-field">
            Min Rank ({minRank.toFixed(2)})
            <input
              type="range"
              min={0}
              max={Number(maxRank.toFixed(2))}
              step={0.01}
              value={Math.min(minRank, maxRank)}
              onChange={(e) => setMinRank(Number(e.target.value) || 0)}
              style={{ padding: 0 }}
            />
          </label>
        </div>
      )}

      {showRaw && hits.length > 0 ? (
        <pre className="cc-pre">{JSON.stringify(filteredHits, null, 2)}</pre>
      ) : filteredHits.length === 0 ? (
        <div style={{ padding: "24px 12px", textAlign: "center", fontSize: 13 }}>
          {hits.length === 0
            ? "Run a PostgreSQL tsvector lexical search to inspect code chunks and jump into forensics."
            : "No hits match the active file/symbol/rank filters."}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {filteredHits.map((hit, idx) => {
            const matchedNodeId = findMatchingNodeId(hit);
            const rankPct = Math.min(100, Math.round((hit.rank / maxRank) * 100));

            return (
              <div
                key={`${hit.file_path}-${hit.symbol_name}-${idx}`}
                style={{
                  border: "1px solid var(--border)",
                  background: "var(--code-bg)",
                  borderRadius: 10,
                  padding: 12,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 14,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ flex: "1 1 320px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ color: "var(--text-h)", fontSize: 14 }}>
                      {hit.symbol_name || "<module>"}
                    </strong>
                    <code>{hit.file_path}</code>
                    <span className="cc-badge cyan">lines {hit.lines}</span>
                    <span className="cc-badge">commit {hit.commit_sha.slice(0, 8)}</span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
                    <span style={{ fontSize: 11.5 }}>Rank {hit.rank.toFixed(4)}</span>
                    <div
                      style={{
                        width: 140,
                        height: 6,
                        borderRadius: 999,
                        background: "var(--surface-elevated)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${rankPct}%`,
                          height: "100%",
                          background: "linear-gradient(90deg, #8b5cf6, #22d3ee)",
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="cc-toolbar-group">
                  {matchedNodeId && (
                    <button
                      type="button"
                      onClick={() => onJumpToBlastRadius(matchedNodeId)}
                    >
                      Simulate Blast Radius
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onInspectCrimeScene(hit.file_path)}
                  >
                    Inspect Crime Scene
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

