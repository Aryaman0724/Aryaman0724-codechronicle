import type { GraphLayoutMode, GraphOverlayOptions } from "../types/graph";

interface GraphControlsProps {
  layoutMode: GraphLayoutMode;
  onLayoutModeChange: (mode: GraphLayoutMode) => void;
  overlays: GraphOverlayOptions;
  onOverlaysChange: (next: GraphOverlayOptions) => void;
  onResetView: () => void;
  hasContextNodes: boolean;
  availableWaves: number[];
  maxNodeChurn: number;
}

export function GraphControls({
  layoutMode,
  onLayoutModeChange,
  overlays,
  onOverlaysChange,
  onResetView,
  hasContextNodes,
  availableWaves,
  maxNodeChurn,
}: GraphControlsProps) {
  return (
    <div className="cc-toolbar">
      <div className="cc-toolbar-group">
        <span style={{ fontWeight: 600, color: "var(--text-h)" }}>Layout:</span>
        <button
          type="button"
          className={layoutMode === "columns" ? "active-pill" : ""}
          onClick={() => onLayoutModeChange("columns")}
        >
          Wave Columns
        </button>
        <button
          type="button"
          className={layoutMode === "radial" ? "active-pill" : ""}
          onClick={() => onLayoutModeChange("radial")}
        >
          Radial Rings
        </button>

        {availableWaves.length > 0 && (
          <>
            <span style={{ marginLeft: 6, fontWeight: 600, color: "var(--text-h)" }}>Wave:</span>
            <button
              type="button"
              className={overlays.waveFilter === "all" ? "active-pill" : ""}
              onClick={() => onOverlaysChange({ ...overlays, waveFilter: "all" })}
            >
              All
            </button>
            {availableWaves.map((w) => (
              <button
                key={w}
                type="button"
                className={overlays.waveFilter === w ? "active-pill" : ""}
                onClick={() => onOverlaysChange({ ...overlays, waveFilter: w })}
              >
                W{w}
              </button>
            ))}
          </>
        )}
      </div>

      <div className="cc-toolbar-group">
        {maxNodeChurn > 0 && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span>Min Churn: {overlays.minChurn}</span>
            <input
              type="range"
              min={0}
              max={maxNodeChurn}
              step={Math.max(1, Math.floor(maxNodeChurn / 20))}
              value={Math.min(overlays.minChurn, maxNodeChurn)}
              onChange={(e) =>
                onOverlaysChange({ ...overlays, minChurn: Number(e.target.value) || 0 })
              }
              style={{ width: 88, padding: 0 }}
            />
          </label>
        )}

        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={overlays.sizeByChurn}
            onChange={(e) => onOverlaysChange({ ...overlays, sizeByChurn: e.target.checked })}
          />
          Churn Scale
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={overlays.colorByRisk}
            onChange={(e) => onOverlaysChange({ ...overlays, colorByRisk: e.target.checked })}
          />
          Risk Heat
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={overlays.showEdgeLabels}
            onChange={(e) => onOverlaysChange({ ...overlays, showEdgeLabels: e.target.checked })}
          />
          Edge Labels
        </label>
        {hasContextNodes && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={overlays.showContextNodes}
              onChange={(e) => onOverlaysChange({ ...overlays, showContextNodes: e.target.checked })}
            />
            Context Nodes
          </label>
        )}
        <button type="button" onClick={onResetView}>
          Reset Layout
        </button>
      </div>

      <div className="cc-legend" style={{ width: "100%" }}>
        <span className="cc-legend-item">
          <span className="cc-swatch" style={{ background: "#8b5cf6" }} /> Origin
        </span>
        <span className="cc-legend-item">
          <span className="cc-swatch" style={{ background: "#f43f5e" }} /> High Risk / Wave 1
        </span>
        <span className="cc-legend-item">
          <span className="cc-swatch" style={{ background: "#f59e0b" }} /> Medium / Wave 2 / Commit
        </span>
        <span className="cc-legend-item">
          <span className="cc-swatch" style={{ background: "#22d3ee" }} /> Wave 3+
        </span>
        <span className="cc-legend-item">
          <span className="cc-swatch" style={{ background: "#10b981" }} /> Low Risk
        </span>
      </div>
    </div>
  );
}
