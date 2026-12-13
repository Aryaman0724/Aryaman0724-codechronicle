import { useEffect, useMemo, useState } from "react";
import { codechronicleApi } from "./api/codechronicle";
import type {
  ChunkHit,
  CrimeSceneResponse,
  DoomsdayResponse,
  EdgeInput,
  RepoBlastRadiusResponse,
  RepoGraphResponse,
} from "./api/codechronicle";
import { ChunkSearchPanel } from "./components/ChunkSearchPanel";
import { CommitTimeline } from "./components/CommitTimeline";
import { ForensicDataPanel } from "./components/ForensicDataPanel";
import { GraphCanvas } from "./components/GraphCanvas";
import { GraphControls } from "./components/GraphControls";
import { IngestMonitor } from "./components/IngestMonitor";
import {
  CRIME_SCENE_PRESETS,
  DOOMSDAY_PRESETS,
  type CrimeScenePreset,
  type DoomsdayPreset,
} from "./data/presets";
import {
  mapBlastRadiusToGraph,
  mapCrimeSceneToGraph,
  mapDoomsdayToGraph,
} from "./graph/adapters";
import type {
  GraphDataset,
  GraphLayoutMode,
  GraphOverlayOptions,
  WorkspaceDisplayMode,
} from "./types/graph";

type Tab = "search" | "blast" | "doomsday" | "crime" | "ingest";

const DEFAULT_REPO_ID = "99a728de-79bf-4d91-8e40-4f8cc593fc4e";
const DEFAULT_ORIGIN_ID = "8b5c9438-7cb6-4129-a1ae-873d37b912f4";

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>("search");
  const [displayMode, setDisplayMode] = useState<WorkspaceDisplayMode>("split");
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>("columns");
  const [overlays, setOverlays] = useState<GraphOverlayOptions>({
    sizeByChurn: true,
    colorByRisk: true,
    showEdgeLabels: false,
    showContextNodes: true,
    waveFilter: "all",
    minChurn: 0,
  });
  const [resetCounter, setResetCounter] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [healthState, setHealthState] = useState<"checking" | "ok" | "error">("checking");

  const [repoId, setRepoId] = useState(DEFAULT_REPO_ID);
  const [originId, setOriginId] = useState(DEFAULT_ORIGIN_ID);
  const [maxDepth, setMaxDepth] = useState(3);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [repoGraph, setRepoGraph] = useState<RepoGraphResponse | null>(null);

  // Chunk Search state
  const [query, setQuery] = useState("compute");
  const [hits, setHits] = useState<ChunkHit[]>([]);

  // Blast Radius state
  const [blastResult, setBlastResult] = useState<RepoBlastRadiusResponse | null>(null);

  // Doomsday state
  const [edgesJson, setEdgesJson] = useState<string>(
    JSON.stringify(DOOMSDAY_PRESETS[0].edges, null, 2)
  );
  const [churnJson, setChurnJson] = useState<string>(
    JSON.stringify(DOOMSDAY_PRESETS[0].churnByNode, null, 2)
  );
  const [doomsdayResult, setDoomsdayResult] = useState<DoomsdayResponse | null>(null);
  const [doomsdayInputSnapshot, setDoomsdayInputSnapshot] = useState<{
    edges: EdgeInput[];
    churnByNode: Record<string, number>;
  }>({ edges: [], churnByNode: {} });

  // Crime Scene state
  const [filePath, setFilePath] = useState("app_caller.py");
  const [commitsJson, setCommitsJson] = useState<string>("[]");
  const [crimeResult, setCrimeResult] = useState<CrimeSceneResponse | null>(null);

  async function checkHealth(announce = false) {
    setHealthState("checking");
    try {
      const h = await codechronicleApi.health();
      setHealthState(h.status === "ok" ? "ok" : "error");
      if (announce) {
        setStatusMsg(`Backend health: ${h.status}`);
        setErrorMsg("");
      }
    } catch (e) {
      setHealthState("error");
      if (announce) {
        setErrorMsg((e as Error).message);
      }
    }
  }

  useEffect(() => {
    void checkHealth(false);
  }, []);

  async function ensureRepoGraph(quiet = true): Promise<RepoGraphResponse | null> {
    if (repoGraph && repoGraph.repo_id === repoId) return repoGraph;
    try {
      const g = await codechronicleApi.getRepoGraph(repoId);
      setRepoGraph(g);
      return g;
    } catch (err) {
      if (!quiet) {
        setErrorMsg((err as Error).message);
      }
      return null;
    }
  }

  async function runSearch() {
    setErrorMsg("");
    setStatusMsg("Searching chunks...");
    setBusy(true);
    try {
      const [res] = await Promise.all([
        codechronicleApi.searchChunks(repoId, query, 15),
        ensureRepoGraph(true),
      ]);
      setHits(res.hits);
      setStatusMsg(`Found ${res.count} chunk match(es).`);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setStatusMsg("");
    } finally {
      setBusy(false);
    }
  }

  async function runBlastRadius(overrideOriginId?: string) {
    const targetOrigin = overrideOriginId ?? originId;
    setErrorMsg("");
    setStatusMsg("Simulating blast radius...");
    setSelectedNodeId(null);
    setBusy(true);
    try {
      const [res, graphMeta] = await Promise.all([
        codechronicleApi.repoBlastRadius(repoId, targetOrigin, maxDepth),
        ensureRepoGraph(true),
      ]);
      setBlastResult(res);
      const waveCount = Object.keys(res.waves).length;
      const edgeNote = graphMeta ? ` (${graphMeta.edges.length} repo edges loaded)` : "";
      setStatusMsg(`Blast radius loaded across ${waveCount} wave(s)${edgeNote}.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setStatusMsg("");
    } finally {
      setBusy(false);
    }
  }

  async function runDoomsday(
    overrideOrigin?: string,
    overrideDepth?: number,
    overrideEdges?: EdgeInput[],
    overrideChurn?: Record<string, number>
  ) {
    setErrorMsg("");
    setStatusMsg("Scoring doomsday risk...");
    setSelectedNodeId(null);
    setBusy(true);
    try {
      const edges = overrideEdges ?? (JSON.parse(edgesJson) as EdgeInput[]);
      const churn_by_node =
        overrideChurn ?? (JSON.parse(churnJson) as Record<string, number>);
      const targetOrigin = overrideOrigin ?? originId;
      const targetDepth = overrideDepth ?? maxDepth;

      const [res] = await Promise.all([
        codechronicleApi.doomsday({
          origin_id: targetOrigin,
          max_depth: targetDepth,
          edges,
          churn_by_node,
        }),
        ensureRepoGraph(true),
      ]);
      setDoomsdayInputSnapshot({ edges, churnByNode: churn_by_node });
      setDoomsdayResult(res);
      setStatusMsg(
        `Doomsday report ready (${res.total_impacted} impacted, aggregate risk ${res.aggregate_risk_score}).`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
      setStatusMsg("");
    } finally {
      setBusy(false);
    }
  }

  async function runCrimeScene(overrideFilePath?: string, overrideCommits?: unknown[]) {
    const targetFile = overrideFilePath ?? filePath;
    setErrorMsg("");
    setStatusMsg("Loading crime scene...");
    setSelectedNodeId(null);
    setBusy(true);
    try {
      const commits = overrideCommits ?? JSON.parse(commitsJson);
      const [res] = await Promise.all([
        codechronicleApi.crimeScene({
          file_path: targetFile,
          commits,
          repo_id: repoId.trim() || undefined,
        }),
        ensureRepoGraph(true),
      ]);
      setCrimeResult(res);
      setStatusMsg(`Crime scene ready (${res.commits.length} commit(s)).`);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setStatusMsg("");
    } finally {
      setBusy(false);
    }
  }

  async function loadRepoEdgesIntoDoomsday() {
    setErrorMsg("");
    setStatusMsg("Loading repository dependency edges...");
    setBusy(true);
    try {
      const graphMeta = await codechronicleApi.getRepoGraph(repoId);
      setRepoGraph(graphMeta);
      setEdgesJson(JSON.stringify(graphMeta.edges, null, 2));
      setStatusMsg(
        `Loaded ${graphMeta.edges.length} edge(s) and ${graphMeta.nodes.length} node(s) from repo.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
      setStatusMsg("");
    } finally {
      setBusy(false);
    }
  }

  function applyDoomsdayPreset(preset: DoomsdayPreset) {
    setOriginId(preset.originId);
    setMaxDepth(preset.maxDepth);
    setEdgesJson(JSON.stringify(preset.edges, null, 2));
    setChurnJson(JSON.stringify(preset.churnByNode, null, 2));
    setOverlays((o) => ({ ...o, waveFilter: "all", minChurn: 0 }));
    void runDoomsday(preset.originId, preset.maxDepth, preset.edges, preset.churnByNode);
  }

  function applyCrimePreset(preset: CrimeScenePreset) {
    setFilePath(preset.filePath);
    setCommitsJson(JSON.stringify(preset.commits, null, 2));
    setOverlays((o) => ({ ...o, waveFilter: "all", minChurn: 0 }));
    void runCrimeScene(preset.filePath, preset.commits);
  }

  const activeGraphDataset: GraphDataset | null = useMemo(() => {
    if (activeTab === "blast" && blastResult) {
      return mapBlastRadiusToGraph(blastResult, repoGraph);
    }
    if (activeTab === "doomsday" && doomsdayResult) {
      return mapDoomsdayToGraph(
        doomsdayResult,
        doomsdayInputSnapshot.edges,
        doomsdayInputSnapshot.churnByNode,
        repoGraph
      );
    }
    if (activeTab === "crime" && crimeResult) {
      return mapCrimeSceneToGraph(crimeResult, repoGraph);
    }
    return null;
  }, [activeTab, blastResult, doomsdayResult, doomsdayInputSnapshot, crimeResult, repoGraph]);

  const { hasContextNodes, availableWaves, maxNodeChurn } = useMemo(() => {
    if (!activeGraphDataset) {
      return { hasContextNodes: false, availableWaves: [], maxNodeChurn: 0 };
    }
    const waves = new Set<number>();
    let hasCtx = false;
    let maxChurn = 0;
    for (const n of activeGraphDataset.nodes) {
      if (n.wave < 0) hasCtx = true;
      if (n.wave > 0) waves.add(n.wave);
      if ((n.churn ?? 0) > maxChurn) maxChurn = n.churn ?? 0;
    }
    return {
      hasContextNodes: hasCtx,
      availableWaves: Array.from(waves).sort((a, b) => a - b),
      maxNodeChurn: maxChurn,
    };
  }, [activeGraphDataset]);

  const isGraphTab = activeTab === "blast" || activeTab === "doomsday" || activeTab === "crime";
  const showGraphPane = displayMode === "split" || displayMode === "graph";
  const showRawPane = displayMode === "split" || displayMode === "raw";

  return (
    <div>
      <header className="cc-header">
        <div className="cc-brand">
          <div className="cc-logo-mark">CC</div>
          <div>
            <h1 style={{ fontSize: 22 }}>CodeChronicle Forensics</h1>
            <p className="cc-subtitle">
              Dependency blast-radius graphs, doomsday churn risk scoring, commit timelines & lexical search
            </p>
          </div>
        </div>

        <div className="cc-toolbar-group">
          <button type="button" onClick={() => void checkHealth(true)}>
            <span
              className="cc-health-dot"
              style={{
                background:
                  healthState === "ok"
                    ? "#10b981"
                    : healthState === "error"
                    ? "#f43f5e"
                    : "#f59e0b",
              }}
            />
            API {healthState === "ok" ? "Online" : healthState === "error" ? "Offline" : "Checking"}
          </button>
          <button
            type="button"
            onClick={async () => {
              const g = await ensureRepoGraph(false);
              if (g) {
                setStatusMsg(`Repo graph cached: ${g.nodes.length} nodes, ${g.edges.length} edges.`);
                setErrorMsg("");
              }
            }}
          >
            Sync Repo Graph
          </button>
        </div>
      </header>

      <section className="cc-card cc-context-grid">
        <label className="cc-field">
          Repository ID
          <input value={repoId} onChange={(e) => setRepoId(e.target.value)} />
        </label>
        <label className="cc-field">
          Origin Node ID
          <input value={originId} onChange={(e) => setOriginId(e.target.value)} />
        </label>
        <label className="cc-field">
          Max Depth
          <input
            type="number"
            min={1}
            max={10}
            value={maxDepth}
            onChange={(e) => setMaxDepth(Number(e.target.value) || 3)}
          />
        </label>
      </section>

      <nav className="cc-tabs">
        <div className="cc-tab-group">
          {(["search", "blast", "doomsday", "crime", "ingest"] as Tab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              className={`cc-tab-btn ${activeTab === tab ? "active" : ""}`}
              onClick={() => {
                setActiveTab(tab);
                setSelectedNodeId(null);
                setOverlays((o) => ({ ...o, waveFilter: "all", minChurn: 0 }));
              }}
            >
              {tab === "search" && "Chunk Search"}
              {tab === "blast" && "Blast Radius"}
              {tab === "doomsday" && "Doomsday"}
              {tab === "crime" && "Crime Scene"}
              {tab === "ingest" && "Ingest & Jobs"}
            </button>
          ))}
        </div>

        {isGraphTab && (
          <div className="cc-toolbar-group" role="group" aria-label="View Mode">
            <span style={{ fontSize: 12, fontWeight: 600 }}>View:</span>
            {(["split", "graph", "raw"] as WorkspaceDisplayMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={displayMode === mode ? "active-pill" : ""}
                onClick={() => setDisplayMode(mode)}
              >
                {mode === "split" && "Split"}
                {mode === "graph" && "Visual Graph"}
                {mode === "raw" && "Raw JSON / Table"}
              </button>
            ))}
          </div>
        )}
      </nav>

      {errorMsg && (
        <div className="cc-status-banner err">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg("")}>
            Dismiss
          </button>
        </div>
      )}
      {!errorMsg && statusMsg && (
        <div className="cc-status-banner ok">
          <span>{statusMsg}</span>
        </div>
      )}

      {activeTab === "search" && (
        <ChunkSearchPanel
          query={query}
          onQueryChange={setQuery}
          hits={hits}
          loading={busy}
          repoGraph={repoGraph}
          onSearch={() => void runSearch()}
          onInspectCrimeScene={(fp) => {
            setFilePath(fp);
            setActiveTab("crime");
            void runCrimeScene(fp);
          }}
          onJumpToBlastRadius={(nodeId) => {
            setOriginId(nodeId);
            setActiveTab("blast");
            void runBlastRadius(nodeId);
          }}
        />
      )}

      {activeTab === "ingest" && (
        <IngestMonitor
          defaultRepoId={repoId}
          onStatusMessage={setStatusMsg}
          onErrorMessage={setErrorMsg}
        />
      )}

      {isGraphTab && (
        <div>
          {activeTab === "blast" && (
            <div className="cc-action-row">
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void runBlastRadius()}
              >
                {busy ? "Simulating..." : "Simulate Repo Blast Radius"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepoId(DEFAULT_REPO_ID);
                  setOriginId(DEFAULT_ORIGIN_ID);
                  setMaxDepth(3);
                }}
              >
                Reset Default IDs
              </button>
            </div>
          )}

          {activeTab === "doomsday" && (
            <div className="cc-card" style={{ marginBottom: 12 }}>
              <div className="cc-preset-bar">
                <span style={{ fontWeight: 600, color: "var(--text-h)" }}>Sample Presets:</span>
                {DOOMSDAY_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => applyDoomsdayPreset(preset)}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 10 }}>
                <label className="cc-field">
                  Edges JSON
                  <textarea
                    className="mono"
                    rows={6}
                    value={edgesJson}
                    onChange={(e) => setEdgesJson(e.target.value)}
                  />
                </label>
                <label className="cc-field">
                  Churn by Node JSON
                  <textarea
                    className="mono"
                    rows={6}
                    value={churnJson}
                    onChange={(e) => setChurnJson(e.target.value)}
                  />
                </label>
              </div>
              <div className="cc-action-row" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void runDoomsday()}
                >
                  {busy ? "Scoring..." : "Run Doomsday Report"}
                </button>
                <button type="button" disabled={busy} onClick={() => void loadRepoEdgesIntoDoomsday()}>
                  Load Repo Edges
                </button>
              </div>
            </div>
          )}

          {activeTab === "crime" && (
            <div className="cc-card" style={{ marginBottom: 12 }}>
              <div className="cc-preset-bar">
                <span style={{ fontWeight: 600, color: "var(--text-h)" }}>Sample Presets:</span>
                {CRIME_SCENE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => applyCrimePreset(preset)}
                  >
                    {preset.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setCommitsJson("[]");
                    setStatusMsg("Cleared commits override — will query PostgreSQL snapshots.");
                  }}
                >
                  Use Live Postgres Snapshots ([])
                </button>
              </div>

              <div className="cc-action-row">
                <input
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  placeholder="Target file path..."
                  style={{ flex: 1, minWidth: 220 }}
                />
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void runCrimeScene()}
                >
                  {busy ? "Inspecting..." : "Inspect Crime Scene"}
                </button>
              </div>
              <label className="cc-field">
                <span>
                  Optional Commits Override JSON (leave as <code>[]</code> to query Postgres snapshots)
                </span>
                <textarea
                  className="mono"
                  rows={4}
                  value={commitsJson}
                  onChange={(e) => setCommitsJson(e.target.value)}
                />
              </label>
            </div>
          )}

          {activeTab === "crime" && crimeResult && crimeResult.commits.length > 0 && showGraphPane && (
            <CommitTimeline
              commits={crimeResult.commits}
              selectedNodeId={selectedNodeId}
              onSelectCommit={(sha) => setSelectedNodeId(`commit:${sha}`)}
            />
          )}

          <div
            className={`cc-workspace ${
              displayMode === "split"
                ? "split"
                : displayMode === "graph"
                ? "graph-only"
                : "raw-only"
            }`}
          >
            {showGraphPane && (
              <div className="cc-graph-shell">
                <GraphControls
                  layoutMode={layoutMode}
                  onLayoutModeChange={setLayoutMode}
                  overlays={overlays}
                  onOverlaysChange={setOverlays}
                  onResetView={() => setResetCounter((c) => c + 1)}
                  hasContextNodes={hasContextNodes}
                  availableWaves={availableWaves}
                  maxNodeChurn={maxNodeChurn}
                />
                <GraphCanvas
                  dataset={
                    activeGraphDataset ?? {
                      mode: activeTab,
                      nodes: [],
                      edges: [],
                      waveLabels: {},
                      summary: { totalNodes: 0, totalEdges: 0, maxWave: 0 },
                    }
                  }
                  layoutMode={layoutMode}
                  overlays={overlays}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={(n) => setSelectedNodeId(n?.id ?? null)}
                  resetCounter={resetCounter}
                  onUseAsOrigin={(id) => {
                    setOriginId(id);
                    setActiveTab("blast");
                    void runBlastRadius(id);
                  }}
                  onInspectCrimeScene={(fp) => {
                    setFilePath(fp);
                    setActiveTab("crime");
                    void runCrimeScene(fp);
                  }}
                />
              </div>
            )}

            {showRawPane && (
              <ForensicDataPanel
                mode={activeTab}
                blastData={blastResult}
                doomsdayData={doomsdayResult}
                crimeData={crimeResult}
                repoGraph={repoGraph}
                selectedNodeId={selectedNodeId}
                onSelectNodeId={(id) => setSelectedNodeId(id)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
