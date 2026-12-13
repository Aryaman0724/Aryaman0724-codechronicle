export type GraphViewMode = "blast" | "doomsday" | "crime";

export type WorkspaceDisplayMode = "split" | "graph" | "raw";

export type GraphLayoutMode = "columns" | "radial";

export interface GraphOverlayOptions {
  sizeByChurn: boolean;
  colorByRisk: boolean;
  showEdgeLabels: boolean;
  showContextNodes: boolean;
  waveFilter: number | "all";
  minChurn: number;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: "file" | "class" | "function" | "module" | "commit" | "unknown";
  filePath?: string;
  startLine?: number;
  endLine?: number;
  wave: number;
  isOrigin?: boolean;
  fanIn?: number;
  churn?: number;
  riskScore?: number;
  commitsCount?: number;
  linesAdded?: number;
  linesDeleted?: number;
  latestCommitSha?: string;
  latestAuthor?: string;
  committedAt?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  edgeType: string;
  inBlastPath?: boolean;
  inferred?: boolean;
}

export interface GraphDataset {
  mode: GraphViewMode;
  originId?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  waveLabels: Record<number, string>;
  summary: {
    totalNodes: number;
    totalEdges: number;
    maxWave: number;
    aggregateRiskScore?: number;
    totalChurn?: number;
    hasInferredEdges?: boolean;
  };
}
