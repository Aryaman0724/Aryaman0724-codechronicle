import { useEffect, useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { computeGraphLayout } from "../graph/layout";
import type {
  GraphDataset,
  GraphEdge,
  GraphLayoutMode,
  GraphNode,
  GraphOverlayOptions,
} from "../types/graph";
import { NodeInspector } from "./NodeInspector";

interface GraphCanvasProps {
  dataset: GraphDataset;
  layoutMode: GraphLayoutMode;
  overlays: GraphOverlayOptions;
  selectedNodeId: string | null;
  onSelectNode: (node: GraphNode | null) => void;
  resetCounter: number;
  onUseAsOrigin?: (nodeId: string) => void;
  onInspectCrimeScene?: (filePath: string) => void;
}

interface ForensicNodeData extends Record<string, unknown> {
  graphNode: GraphNode;
  accentColor: string;
  sizeByChurn: boolean;
  dimmed: boolean;
}

function getAccentColor(node: GraphNode, colorByRisk: boolean): string {
  if (node.isOrigin) return "#8b5cf6";
  if (node.wave < 0) return "#64748b";
  if (colorByRisk && typeof node.riskScore === "number") {
    if (node.riskScore >= 2.2) return "#f43f5e";
    if (node.riskScore >= 1.2) return "#fb923c";
    if (node.riskScore >= 0.6) return "#f59e0b";
    return "#10b981";
  }
  if (node.kind === "commit") return "#f59e0b";
  if (node.wave === 1) return "#f43f5e";
  if (node.wave === 2) return "#f59e0b";
  if (node.wave === 3) return "#22d3ee";
  return "#10b981";
}

function getEdgeColor(edge: GraphEdge, highlighted: boolean): string {
  if (edge.inferred) return "#64748b";
  if (highlighted) return "#22d3ee";
  if (edge.inBlastPath) return "#8b5cf6";
  if (edge.edgeType === "touches") return "#f59e0b";
  return "#475569";
}

function ForensicFlowNode({ data, selected }: NodeProps<Node<ForensicNodeData>>) {
  const { graphNode, accentColor, sizeByChurn, dimmed } = data;
  const scaleBonus =
    sizeByChurn && (graphNode.churn ?? 0) > 0
      ? Math.min(1.16, 1 + Math.log2((graphNode.churn ?? 0) + 1) * 0.022)
      : 1;

  return (
    <div
      className={`cc-flow-node ${selected ? "selected" : ""}`}
      style={{
        borderColor: selected ? "#22d3ee" : accentColor,
        opacity: dimmed ? 0.35 : 1,
        transform: `scale(${scaleBonus})`,
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ background: accentColor, border: "none", width: 8, height: 8 }}
      />
      <div className="cc-flow-node-top">
        <span
          className={`cc-badge ${graphNode.isOrigin ? "origin" : ""}`}
          style={!graphNode.isOrigin ? { borderColor: accentColor } : undefined}
        >
          {graphNode.isOrigin
            ? "ORIGIN"
            : graphNode.kind === "commit"
            ? "COMMIT"
            : `WAVE ${graphNode.wave < 0 ? "X" : graphNode.wave}`}
        </span>
        <span className="cc-badge">{graphNode.kind}</span>
      </div>

      <div className="cc-flow-node-title" title={graphNode.id}>
        {graphNode.label}
      </div>

      <div className="cc-flow-node-meta">
        {typeof graphNode.riskScore === "number" && (
          <span>
            Risk <strong style={{ color: accentColor }}>{graphNode.riskScore}</strong>
          </span>
        )}
        {typeof graphNode.churn === "number" && graphNode.churn > 0 && (
          <span>
            Churn <strong style={{ color: "#f1f5f9" }}>{graphNode.churn}</strong>
          </span>
        )}
        {typeof graphNode.fanIn === "number" && graphNode.fanIn > 0 && (
          <span>Fan-in {graphNode.fanIn}</span>
        )}
        {graphNode.latestAuthor && <span>@{graphNode.latestAuthor}</span>}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        style={{ background: accentColor, border: "none", width: 8, height: 8 }}
      />
    </div>
  );
}

const nodeTypes = {
  forensic: ForensicFlowNode,
};

export function GraphCanvas({
  dataset,
  layoutMode,
  overlays,
  selectedNodeId,
  onSelectNode,
  resetCounter,
  onUseAsOrigin,
  onInspectCrimeScene,
}: GraphCanvasProps) {
  const filteredDataset = useMemo<GraphDataset>(() => {
    const visibleNodes = dataset.nodes.filter((n) => {
      if (!overlays.showContextNodes && n.wave < 0) return false;
      if (overlays.waveFilter !== "all" && !n.isOrigin && n.wave !== overlays.waveFilter) {
        return false;
      }
      if (overlays.minChurn > 0 && !n.isOrigin && (n.churn ?? 0) < overlays.minChurn) {
        return false;
      }
      return true;
    });
    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = dataset.edges.filter(
      (e) => visibleIds.has(e.source) && visibleIds.has(e.target)
    );
    return {
      ...dataset,
      nodes: visibleNodes,
      edges: visibleEdges,
    };
  }, [dataset, overlays.showContextNodes, overlays.waveFilter, overlays.minChurn]);

  const connectedIds = useMemo(() => {
    if (!selectedNodeId) return null;
    const set = new Set<string>([selectedNodeId]);
    for (const e of filteredDataset.edges) {
      if (e.source === selectedNodeId) set.add(e.target);
      if (e.target === selectedNodeId) set.add(e.source);
    }
    return set;
  }, [filteredDataset.edges, selectedNodeId]);

  const computedFlow = useMemo(() => {
    const layout = computeGraphLayout(
      filteredDataset,
      layoutMode,
      overlays.sizeByChurn,
      overlays.showContextNodes,
      {}
    );

    const flowNodes: Node<ForensicNodeData>[] = layout.nodes.map((n) => ({
      id: n.id,
      type: "forensic",
      position: { x: n.x, y: n.y },
      selected: selectedNodeId === n.id,
      data: {
        graphNode: n,
        accentColor: getAccentColor(n, overlays.colorByRisk),
        sizeByChurn: overlays.sizeByChurn,
        dimmed: connectedIds !== null && !connectedIds.has(n.id),
      },
    }));

    const flowEdges: Edge[] = filteredDataset.edges.map((e) => {
      const isHighlighted =
        selectedNodeId !== null && (e.source === selectedNodeId || e.target === selectedNodeId);
      const color = getEdgeColor(e, isHighlighted);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        label: overlays.showEdgeLabels || isHighlighted ? e.edgeType : undefined,
        animated: Boolean(e.inBlastPath && !e.inferred),
        style: {
          stroke: color,
          strokeWidth: isHighlighted ? 2.6 : 1.7,
          strokeDasharray: e.inferred ? "4 4" : e.edgeType === "imports" ? "6 4" : undefined,
          opacity: selectedNodeId && !isHighlighted ? 0.25 : 0.95,
        },
        labelStyle: { fill: "#cbd5e1", fontSize: 10.5, fontWeight: 600 },
        labelBgStyle: { fill: "#0f1420", fillOpacity: 0.9 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color,
          width: 18,
          height: 18,
        },
      };
    });

    return { flowNodes, flowEdges };
  }, [
    filteredDataset,
    layoutMode,
    overlays.sizeByChurn,
    overlays.colorByRisk,
    overlays.showContextNodes,
    overlays.showEdgeLabels,
    selectedNodeId,
    connectedIds,
  ]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<ForensicNodeData>>(
    computedFlow.flowNodes
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(computedFlow.flowEdges);

  useEffect(() => {
    setNodes(computedFlow.flowNodes);
    setEdges(computedFlow.flowEdges);
  }, [computedFlow, resetCounter, setNodes, setEdges]);

  const nodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of dataset.nodes) {
      map.set(n.id, n);
    }
    return map;
  }, [dataset.nodes]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

  if (dataset.nodes.length === 0) {
    return (
      <div className="cc-flow-wrap" style={{ display: "grid", placeItems: "center", padding: 24 }}>
        <div style={{ textAlign: "center", maxWidth: 420 }}>
          <h4 style={{ marginBottom: 6 }}>No Forensic Graph Loaded</h4>
          <p style={{ margin: 0, fontSize: 13 }}>
            Run an inspection above or load one of the preset scenarios to visualize dependency waves, churn risk, and commit blast paths.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="cc-flow-wrap">
        <div className="cc-canvas-hud">
          <span className="cc-pill">
            Nodes: <strong>{filteredDataset.nodes.length}</strong>/{dataset.summary.totalNodes}
          </span>
          <span className="cc-pill">
            Edges: <strong>{filteredDataset.edges.length}</strong>
          </span>
          {typeof dataset.summary.aggregateRiskScore === "number" && (
            <span className="cc-pill">
              Aggregate Risk: <strong>{dataset.summary.aggregateRiskScore}</strong>
            </span>
          )}
          {typeof dataset.summary.totalChurn === "number" && dataset.summary.totalChurn > 0 && (
            <span className="cc-pill">
              Total Churn: <strong>{dataset.summary.totalChurn}</strong>
            </span>
          )}
          {dataset.summary.hasInferredEdges && (
            <span className="cc-pill">Inferred Wave Links</span>
          )}
        </div>

        <ReactFlow
          key={`${dataset.mode}-${layoutMode}-${resetCounter}`}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_, node) => onSelectNode(nodeById.get(node.id) ?? null)}
          onPaneClick={() => onSelectNode(null)}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          minZoom={0.25}
          maxZoom={2.2}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#1f293d" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(n) => (n.data as ForensicNodeData | undefined)?.accentColor || "#8b5cf6"}
            maskColor="rgba(8, 11, 18, 0.72)"
          />
        </ReactFlow>
      </div>

      {selectedNode && (
        <NodeInspector
          dataset={dataset}
          node={selectedNode}
          onSelectNodeId={(id) => onSelectNode(nodeById.get(id) ?? null)}
          onUseAsOrigin={onUseAsOrigin}
          onInspectCrimeScene={onInspectCrimeScene}
        />
      )}
    </div>
  );
}
