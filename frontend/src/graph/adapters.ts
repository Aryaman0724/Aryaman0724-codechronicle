import type {
  CodeNodeMeta,
  CrimeSceneResponse,
  DoomsdayResponse,
  EdgeInput,
  RepoBlastRadiusResponse,
  RepoGraphResponse,
} from "../api/codechronicle";
import type { GraphDataset, GraphEdge, GraphNode } from "../types/graph";

function shortLabel(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

function buildMetaMap(repoGraph?: RepoGraphResponse | null): Map<string, CodeNodeMeta> {
  const map = new Map<string, CodeNodeMeta>();
  if (!repoGraph) return map;
  for (const node of repoGraph.nodes) {
    map.set(node.id, node);
  }
  return map;
}

function normalizeKind(kind?: string): GraphNode["kind"] {
  if (kind === "file" || kind === "class" || kind === "function" || kind === "module" || kind === "commit") {
    return kind;
  }
  return "unknown";
}

function createMetaNode(
  id: string,
  wave: number,
  meta?: CodeNodeMeta,
  overrides: Partial<GraphNode> = {}
): GraphNode {
  return {
    id,
    label: meta?.qualified_name || shortLabel(id),
    kind: normalizeKind(meta?.kind),
    filePath: meta?.file_path,
    startLine: meta?.start_line,
    endLine: meta?.end_line,
    wave,
    ...overrides,
  };
}

export function mapBlastRadiusToGraph(
  res: RepoBlastRadiusResponse,
  repoGraph?: RepoGraphResponse | null
): GraphDataset {
  const metaMap = buildMetaMap(repoGraph);
  const nodeMap = new Map<string, GraphNode>();
  const waveLabels: Record<number, string> = { 0: "Wave 0: Origin" };

  nodeMap.set(
    res.origin_id,
    createMetaNode(res.origin_id, 0, metaMap.get(res.origin_id), { isOrigin: true })
  );

  let maxWave = 0;
  for (const [depthStr, ids] of Object.entries(res.waves)) {
    const depth = Number(depthStr);
    if (Number.isNaN(depth)) continue;
    maxWave = Math.max(maxWave, depth);
    waveLabels[depth] = `Wave ${depth}`;
    for (const id of ids) {
      if (!nodeMap.has(id)) {
        nodeMap.set(id, createMetaNode(id, depth, metaMap.get(id)));
      }
    }
  }

  const edges: GraphEdge[] = [];
  const edgeSeen = new Set<string>();
  let hasInferredEdges = false;

  if (repoGraph && repoGraph.edges.length > 0) {
    for (const e of repoGraph.edges) {
      if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
      const edgeType = e.edge_type || "imports";
      const id = `${e.source}->${e.target}:${edgeType}`;
      if (edgeSeen.has(id)) continue;
      edgeSeen.add(id);
      edges.push({
        id,
        source: e.source,
        target: e.target,
        edgeType,
        inBlastPath: true,
      });
    }
  }

  // Fallback when repo graph edges aren't loaded yet: link wave k nodes toward previous wave
  if (edges.length === 0 && maxWave > 0) {
    hasInferredEdges = true;
    const waveBuckets = new Map<number, string[]>();
    for (const node of nodeMap.values()) {
      const list = waveBuckets.get(node.wave) ?? [];
      list.push(node.id);
      waveBuckets.set(node.wave, list);
    }
    for (let depth = 1; depth <= maxWave; depth++) {
      const curr = waveBuckets.get(depth) ?? [];
      const prev = waveBuckets.get(depth - 1) ?? [res.origin_id];
      const fallbackTarget = prev[0] ?? res.origin_id;
      for (const sourceId of curr) {
        const id = `${sourceId}->${fallbackTarget}:inferred`;
        edges.push({
          id,
          source: sourceId,
          target: fallbackTarget,
          edgeType: "inferred",
          inBlastPath: true,
          inferred: true,
        });
      }
    }
  }

  return {
    mode: "blast",
    originId: res.origin_id,
    nodes: Array.from(nodeMap.values()),
    edges,
    waveLabels,
    summary: {
      totalNodes: nodeMap.size,
      totalEdges: edges.length,
      maxWave,
      hasInferredEdges,
    },
  };
}

export function mapDoomsdayToGraph(
  res: DoomsdayResponse,
  requestEdges: EdgeInput[],
  churnByNode: Record<string, number>,
  repoGraph?: RepoGraphResponse | null
): GraphDataset {
  const metaMap = buildMetaMap(repoGraph);
  const nodeMap = new Map<string, GraphNode>();
  const waveLabels: Record<number, string> = { 0: "Wave 0: Origin" };

  const fanInCounts = new Map<string, number>();
  for (const e of requestEdges) {
    fanInCounts.set(e.target, (fanInCounts.get(e.target) ?? 0) + 1);
  }

  nodeMap.set(
    res.origin_id,
    createMetaNode(res.origin_id, 0, metaMap.get(res.origin_id), {
      isOrigin: true,
      churn: churnByNode[res.origin_id] ?? 0,
      fanIn: fanInCounts.get(res.origin_id) ?? 0,
    })
  );

  const blastNodeIds = new Set<string>([res.origin_id]);
  let maxWave = 0;

  for (const waveObj of res.waves) {
    maxWave = Math.max(maxWave, waveObj.wave);
    waveLabels[waveObj.wave] = waveObj.label || `Wave ${waveObj.wave}`;
    for (const detail of waveObj.nodes) {
      blastNodeIds.add(detail.node_id);
      nodeMap.set(
        detail.node_id,
        createMetaNode(detail.node_id, waveObj.wave, metaMap.get(detail.node_id), {
          fanIn: detail.fan_in,
          churn: detail.churn,
          riskScore: detail.risk_score,
        })
      );
    }
  }

  // Include context nodes present in submitted edges/churn map but outside max_depth or disconnected
  const contextIds = new Set<string>();
  for (const e of requestEdges) {
    contextIds.add(e.source);
    contextIds.add(e.target);
  }
  for (const key of Object.keys(churnByNode)) {
    contextIds.add(key);
  }
  for (const id of contextIds) {
    if (!nodeMap.has(id)) {
      waveLabels[-1] = "Unimpacted / Context";
      nodeMap.set(
        id,
        createMetaNode(id, -1, metaMap.get(id), {
          churn: churnByNode[id] ?? 0,
          fanIn: fanInCounts.get(id) ?? 0,
        })
      );
    }
  }

  const edges: GraphEdge[] = [];
  const edgeSeen = new Set<string>();
  for (const e of requestEdges) {
    const edgeType = e.edge_type || "imports";
    const id = `${e.source}->${e.target}:${edgeType}`;
    if (edgeSeen.has(id)) continue;
    edgeSeen.add(id);
    edges.push({
      id,
      source: e.source,
      target: e.target,
      edgeType,
      inBlastPath: blastNodeIds.has(e.source) && blastNodeIds.has(e.target),
    });
  }

  let totalChurn = 0;
  for (const n of nodeMap.values()) {
    totalChurn += n.churn ?? 0;
  }

  return {
    mode: "doomsday",
    originId: res.origin_id,
    nodes: Array.from(nodeMap.values()),
    edges,
    waveLabels,
    summary: {
      totalNodes: nodeMap.size,
      totalEdges: edges.length,
      maxWave,
      aggregateRiskScore: res.aggregate_risk_score,
      totalChurn,
    },
  };
}

export function mapCrimeSceneToGraph(
  res: CrimeSceneResponse,
  repoGraph?: RepoGraphResponse | null
): GraphDataset {
  const nodeMap = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const edgeSeen = new Set<string>();
  const hotFiles = res.hot_files ?? [];
  const hasHotFiles = hotFiles.length > 0;

  const waveLabels: Record<number, string> = {
    0: "Target File",
    1: hasHotFiles ? "Hot Files & Suspects" : "Suspect Commits",
  };
  if (hasHotFiles) {
    waveLabels[2] = "Suspect Commits";
  }

  const targetHot = hotFiles.find((f) => f.file_path === res.file_path);
  nodeMap.set(res.file_path, {
    id: res.file_path,
    label: res.file_path,
    kind: "file",
    filePath: res.file_path,
    wave: 0,
    isOrigin: true,
    churn: targetHot?.churn ?? 0,
    linesAdded: targetHot?.lines_added ?? 0,
    linesDeleted: targetHot?.lines_deleted ?? 0,
    commitsCount: targetHot?.commits_count ?? res.commits.length,
  });

  for (const hf of hotFiles) {
    if (!nodeMap.has(hf.file_path)) {
      nodeMap.set(hf.file_path, {
        id: hf.file_path,
        label: hf.file_path,
        kind: "file",
        filePath: hf.file_path,
        wave: 1,
        churn: hf.churn,
        linesAdded: hf.lines_added,
        linesDeleted: hf.lines_deleted,
        commitsCount: hf.commits_count,
      });
    }
  }

  const commitWave = hasHotFiles ? 2 : 1;
  let maxChurn = Math.max(1, ...res.commits.map((c) => c.churn), ...hotFiles.map((f) => f.churn));

  for (const commit of res.commits) {
    const targetPath = commit.file_path || res.file_path;
    if (!nodeMap.has(targetPath)) {
      nodeMap.set(targetPath, {
        id: targetPath,
        label: targetPath,
        kind: "file",
        filePath: targetPath,
        wave: 1,
        churn: 0,
      });
    }

    const commitNodeId = `commit:${commit.sha}`;
    if (!nodeMap.has(commitNodeId)) {
      nodeMap.set(commitNodeId, {
        id: commitNodeId,
        label: commit.sha.slice(0, 7),
        kind: "commit",
        filePath: targetPath,
        wave: commitWave,
        churn: commit.churn,
        linesAdded: commit.lines_added,
        linesDeleted: commit.lines_deleted,
        latestCommitSha: commit.sha,
        latestAuthor: commit.author,
        committedAt: commit.committed_at,
        riskScore: Number(((commit.churn / maxChurn) * 3).toFixed(2)),
      });
    }

    const edgeId = `${commitNodeId}->${targetPath}:touches`;
    if (!edgeSeen.has(edgeId)) {
      edgeSeen.add(edgeId);
      edges.push({
        id: edgeId,
        source: commitNodeId,
        target: targetPath,
        edgeType: "touches",
        inBlastPath: true,
      });
    }
  }

  // Optional overlay: link hot files using repo dependency edges when matching file paths exist
  if (repoGraph && repoGraph.edges.length > 0) {
    const fileByNodeId = new Map<string, string>();
    for (const n of repoGraph.nodes) {
      fileByNodeId.set(n.id, n.file_path);
    }
    for (const e of repoGraph.edges) {
      const srcFile = fileByNodeId.get(e.source);
      const dstFile = fileByNodeId.get(e.target);
      if (!srcFile || !dstFile || srcFile === dstFile) continue;
      if (!nodeMap.has(srcFile) || !nodeMap.has(dstFile)) continue;
      const edgeType = e.edge_type || "imports";
      const id = `${srcFile}->${dstFile}:${edgeType}`;
      if (!edgeSeen.has(id)) {
        edgeSeen.add(id);
        edges.push({
          id,
          source: srcFile,
          target: dstFile,
          edgeType,
          inBlastPath: false,
        });
      }
    }
  }

  let totalChurn = 0;
  for (const c of res.commits) {
    totalChurn += c.churn;
  }
  if (totalChurn === 0) {
    for (const f of hotFiles) {
      totalChurn += f.churn;
    }
  }

  return {
    mode: "crime",
    originId: res.file_path,
    nodes: Array.from(nodeMap.values()),
    edges,
    waveLabels,
    summary: {
      totalNodes: nodeMap.size,
      totalEdges: edges.length,
      maxWave: commitWave,
      totalChurn,
    },
  };
}

