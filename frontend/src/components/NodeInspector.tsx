import { useMemo } from "react";
import type { GraphDataset, GraphNode } from "../types/graph";

interface NodeInspectorProps {
  dataset: GraphDataset;
  node: GraphNode;
  onSelectNodeId: (id: string) => void;
  onUseAsOrigin?: (nodeId: string) => void;
  onInspectCrimeScene?: (filePath: string) => void;
}

export function NodeInspector({
  dataset,
  node,
  onSelectNodeId,
  onUseAsOrigin,
  onInspectCrimeScene,
}: NodeInspectorProps) {
  const nodeLookup = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of dataset.nodes) {
      map.set(n.id, n);
    }
    return map;
  }, [dataset.nodes]);

  const { incoming, outgoing } = useMemo(() => {
    const inc = dataset.edges.filter((e) => e.target === node.id);
    const out = dataset.edges.filter((e) => e.source === node.id);
    return { incoming: inc, outgoing: out };
  }, [dataset.edges, node.id]);

  return (
    <div className="cc-card">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <h4 style={{ fontSize: 15 }}>{node.label}</h4>
            <span className={`cc-badge ${node.isOrigin ? "origin" : "cyan"}`}>{node.kind}</span>
            <span className="cc-badge">{node.wave >= 0 ? `Wave ${node.wave}` : "Context"}</span>
            {typeof node.riskScore === "number" && (
              <span
                className={`cc-badge ${
                  node.riskScore >= 2 ? "danger" : node.riskScore >= 1 ? "warn" : "ok"
                }`}
              >
                Risk {node.riskScore}
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, marginTop: 6, display: "flex", gap: 12, flexWrap: "wrap" }}>
            <span>
              ID: <code>{node.id}</code>
            </span>
            {node.filePath && (
              <span>
                File: <code>{node.filePath}</code>
                {typeof node.startLine === "number" && `:${node.startLine}-${node.endLine ?? node.startLine}`}
              </span>
            )}
            {typeof node.churn === "number" && (
              <span>
                Churn: <strong style={{ color: "var(--text-h)" }}>{node.churn}</strong>
              </span>
            )}
            {typeof node.fanIn === "number" && (
              <span>
                Fan-in: <strong style={{ color: "var(--text-h)" }}>{node.fanIn}</strong>
              </span>
            )}
            {node.latestAuthor && (
              <span>
                Author: <strong style={{ color: "var(--text-h)" }}>{node.latestAuthor}</strong>
              </span>
            )}
          </div>
        </div>

        <div className="cc-toolbar-group">
          {onUseAsOrigin && node.kind !== "commit" && (
            <button type="button" onClick={() => onUseAsOrigin(node.id)}>
              Set as Origin ID
            </button>
          )}
          {onInspectCrimeScene && node.filePath && (
            <button type="button" onClick={() => onInspectCrimeScene(node.filePath!)}>
              Inspect Crime Scene
            </button>
          )}
        </div>
      </div>

      <div className="cc-inspector-grid">
        <div>
          <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 6, color: "var(--text-h)" }}>
            Incoming Dependents ({incoming.length})
          </div>
          {incoming.length === 0 ? (
            <p style={{ fontSize: 12, margin: 0 }}>No incoming edges.</p>
          ) : (
            <div className="cc-rel-list">
              {incoming.map((edge) => {
                const peer = nodeLookup.get(edge.source);
                return (
                  <div
                    key={edge.id}
                    className="cc-rel-item"
                    onClick={() => onSelectNodeId(edge.source)}
                  >
                    <span>{peer?.label ?? edge.source}</span>
                    <span className="cc-badge">{edge.edgeType}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 6, color: "var(--text-h)" }}>
            Outgoing Dependencies ({outgoing.length})
          </div>
          {outgoing.length === 0 ? (
            <p style={{ fontSize: 12, margin: 0 }}>No outgoing edges.</p>
          ) : (
            <div className="cc-rel-list">
              {outgoing.map((edge) => {
                const peer = nodeLookup.get(edge.target);
                return (
                  <div
                    key={edge.id}
                    className="cc-rel-item"
                    onClick={() => onSelectNodeId(edge.target)}
                  >
                    <span>{peer?.label ?? edge.target}</span>
                    <span className="cc-badge">{edge.edgeType}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

