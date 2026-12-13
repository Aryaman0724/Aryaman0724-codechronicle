import { useMemo, useState } from "react";
import type {
  CrimeSceneResponse,
  DoomsdayResponse,
  RepoBlastRadiusResponse,
  RepoGraphResponse,
} from "../api/codechronicle";
import type { GraphViewMode } from "../types/graph";

interface ForensicDataPanelProps {
  mode: GraphViewMode;
  blastData: RepoBlastRadiusResponse | null;
  doomsdayData: DoomsdayResponse | null;
  crimeData: CrimeSceneResponse | null;
  repoGraph: RepoGraphResponse | null;
  selectedNodeId: string | null;
  onSelectNodeId: (id: string) => void;
}

export function ForensicDataPanel({
  mode,
  blastData,
  doomsdayData,
  crimeData,
  repoGraph,
  selectedNodeId,
  onSelectNodeId,
}: ForensicDataPanelProps) {
  const [showRawJson, setShowRawJson] = useState(true);
  const [copied, setCopied] = useState(false);

  const nodeMetaMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!repoGraph) return map;
    for (const n of repoGraph.nodes) {
      map.set(n.id, n.qualified_name);
    }
    return map;
  }, [repoGraph]);

  const rawPayload =
    mode === "blast" ? blastData : mode === "doomsday" ? doomsdayData : crimeData;

  async function handleCopy() {
    if (!rawPayload) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(rawPayload, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="cc-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h3 style={{ fontSize: 15 }}>Structured Table & Raw JSON</h3>
        <div className="cc-toolbar-group">
          <button type="button" onClick={() => setShowRawJson((v) => !v)}>
            {showRawJson ? "Hide JSON" : "Show JSON"}
          </button>
          <button type="button" onClick={handleCopy} disabled={!rawPayload}>
            {copied ? "Copied" : "Copy JSON"}
          </button>
        </div>
      </div>

      {mode === "blast" && blastData && (
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Wave</th>
                <th>Node</th>
                <th>Node ID</th>
              </tr>
            </thead>
            <tbody>
              <tr
                className={selectedNodeId === blastData.origin_id ? "selected" : ""}
                onClick={() => onSelectNodeId(blastData.origin_id)}
              >
                <td>0 (Origin)</td>
                <td>{nodeMetaMap.get(blastData.origin_id) ?? "Origin"}</td>
                <td><code>{blastData.origin_id}</code></td>
              </tr>
              {Object.entries(blastData.waves).flatMap(([depth, ids]) =>
                ids.map((id) => (
                  <tr
                    key={`${depth}-${id}`}
                    className={selectedNodeId === id ? "selected" : ""}
                    onClick={() => onSelectNodeId(id)}
                  >
                    <td>Wave {depth}</td>
                    <td>{nodeMetaMap.get(id) ?? "—"}</td>
                    <td><code>{id}</code></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {mode === "doomsday" && doomsdayData && (
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Wave</th>
                <th>Node ID</th>
                <th>Fan-in</th>
                <th>Churn</th>
                <th>Risk</th>
              </tr>
            </thead>
            <tbody>
              {doomsdayData.waves.flatMap((w) =>
                w.nodes.map((n) => (
                  <tr
                    key={`${w.wave}-${n.node_id}`}
                    className={selectedNodeId === n.node_id ? "selected" : ""}
                    onClick={() => onSelectNodeId(n.node_id)}
                  >
                    <td>W{w.wave}</td>
                    <td>{nodeMetaMap.get(n.node_id) ?? <code>{n.node_id}</code>}</td>
                    <td>{n.fan_in}</td>
                    <td>{n.churn}</td>
                    <td><strong>{n.risk_score}</strong></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {mode === "crime" && crimeData && (
        <>
          {crimeData.hot_files && crimeData.hot_files.length > 0 && (
            <div className="cc-table-wrap">
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>Hot File</th>
                    <th>Commits</th>
                    <th>+ / -</th>
                    <th>Churn</th>
                  </tr>
                </thead>
                <tbody>
                  {crimeData.hot_files.map((hf) => (
                    <tr
                      key={hf.file_path}
                      className={selectedNodeId === hf.file_path ? "selected" : ""}
                      onClick={() => onSelectNodeId(hf.file_path)}
                    >
                      <td><code>{hf.file_path}</code></td>
                      <td>{hf.commits_count}</td>
                      <td>+{hf.lines_added} / -{hf.lines_deleted}</td>
                      <td><strong>{hf.churn}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>SHA</th>
                  <th>Author</th>
                  <th>File</th>
                  <th>+ / -</th>
                  <th>Churn</th>
                </tr>
              </thead>
              <tbody>
                {crimeData.commits.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ color: "var(--text)" }}>
                      No matching per-file commits returned.
                    </td>
                  </tr>
                ) : (
                  crimeData.commits.map((c) => {
                    const cid = `commit:${c.sha}`;
                    return (
                      <tr
                        key={`${c.sha}-${c.file_path}`}
                        className={selectedNodeId === cid ? "selected" : ""}
                        onClick={() => onSelectNodeId(cid)}
                      >
                        <td><code>{c.sha.slice(0, 7)}</code></td>
                        <td>{c.author}</td>
                        <td><code>{c.file_path}</code></td>
                        <td>+{c.lines_added} / -{c.lines_deleted}</td>
                        <td><strong>{c.churn}</strong></td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!rawPayload && (
        <p style={{ fontSize: 13, color: "var(--text)" }}>
          Run the active forensic query to view structured rows and raw JSON.
        </p>
      )}

      {showRawJson && rawPayload && (
        <pre className="cc-pre">{JSON.stringify(rawPayload, null, 2)}</pre>
      )}
    </div>
  );
}

