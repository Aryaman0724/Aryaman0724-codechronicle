import type { GraphDataset, GraphLayoutMode, GraphNode } from "../types/graph";

export interface PositionedNode extends GraphNode {
  x: number;
  y: number;
  radius: number;
}

export interface WaveGuide {
  wave: number;
  label: string;
  x: number;
  cy?: number;
  ringRadius?: number;
  count: number;
}

export interface LayoutResult {
  nodes: PositionedNode[];
  nodePositions: Map<string, PositionedNode>;
  guides: WaveGuide[];
  bounds: { width: number; height: number; centerX: number; centerY: number };
}

export function computeNodeRadius(node: GraphNode, sizeByChurn: boolean): number {
  const base = node.isOrigin ? 24 : node.kind === "commit" ? 17 : 19;
  if (!sizeByChurn) return base;
  const churn = node.churn ?? 0;
  if (churn <= 0) return base;
  return Math.min(38, base + Math.round(Math.log2(churn + 1) * 2.4));
}

export function computeGraphLayout(
  dataset: GraphDataset,
  layoutMode: GraphLayoutMode,
  sizeByChurn: boolean,
  showContextNodes: boolean,
  customPositions: Record<string, { x: number; y: number }>
): LayoutResult {
  const visibleNodes = showContextNodes
    ? dataset.nodes
    : dataset.nodes.filter((n) => n.wave >= 0);

  const buckets = new Map<number, GraphNode[]>();
  for (const n of visibleNodes) {
    const list = buckets.get(n.wave) ?? [];
    list.push(n);
    buckets.set(n.wave, list);
  }

  // Sort nodes inside each wave by riskScore desc, then churn desc, then label asc
  for (const list of buckets.values()) {
    list.sort((a, b) => {
      const riskDiff = (b.riskScore ?? 0) - (a.riskScore ?? 0);
      if (riskDiff !== 0) return riskDiff;
      const churnDiff = (b.churn ?? 0) - (a.churn ?? 0);
      if (churnDiff !== 0) return churnDiff;
      return a.label.localeCompare(b.label);
    });
  }

  const orderedWaves = Array.from(buckets.keys()).sort((a, b) => {
    if (a === -1) return 1;
    if (b === -1) return -1;
    return a - b;
  });

  const positioned: PositionedNode[] = [];
  const nodePositions = new Map<string, PositionedNode>();
  const guides: WaveGuide[] = [];

  if (layoutMode === "columns") {
    const colGap = 290;
    const rowGap = 116;
    const startX = 60;
    const maxColCount = Math.max(1, ...Array.from(buckets.values()).map((b) => b.length));
    const totalHeight = Math.max(480, maxColCount * rowGap + 120);
    const midY = totalHeight / 2;

    orderedWaves.forEach((wave, colIdx) => {
      const list = buckets.get(wave) ?? [];
      const x = startX + colIdx * colGap;
      guides.push({
        wave,
        label: dataset.waveLabels[wave] ?? (wave === -1 ? "Context" : `Wave ${wave}`),
        x,
        count: list.length,
      });

      const blockHeight = (list.length - 1) * rowGap;
      const topY = midY - blockHeight / 2;
      list.forEach((node, rowIdx) => {
        const custom = customPositions[node.id];
        const pNode: PositionedNode = {
          ...node,
          x: custom ? custom.x : x,
          y: custom ? custom.y : topY + rowIdx * rowGap,
          radius: computeNodeRadius(node, sizeByChurn),
        };
        positioned.push(pNode);
        nodePositions.set(pNode.id, pNode);
      });
    });

    const totalWidth = Math.max(820, startX + Math.max(orderedWaves.length - 1, 1) * colGap + 180);
    return {
      nodes: positioned,
      nodePositions,
      guides,
      bounds: { width: totalWidth, height: totalHeight, centerX: totalWidth / 2, centerY: midY },
    };
  }

  // Radial layout: origin at center, each positive wave on a concentric ring
  const maxRing = Math.max(1, ...orderedWaves.filter((w) => w >= 0));
  const ringStep = 235;
  const dim = Math.max(680, (maxRing + 1) * ringStep * 2 + 180);
  const cx = dim / 2;
  const cy = dim / 2;

  for (const wave of orderedWaves) {
    const list = buckets.get(wave) ?? [];
    const ringRadius = wave === 0 ? 0 : wave === -1 ? (maxRing + 1.15) * ringStep : wave * ringStep;
    guides.push({
      wave,
      label: dataset.waveLabels[wave] ?? (wave === -1 ? "Context" : `Wave ${wave}`),
      x: cx,
      cy,
      ringRadius,
      count: list.length,
    });

    list.forEach((node, idx) => {
      const custom = customPositions[node.id];
      let x = cx;
      let y = cy;
      if (ringRadius > 0) {
        const angle = (2 * Math.PI * idx) / list.length - Math.PI / 2;
        x = cx + ringRadius * Math.cos(angle);
        y = cy + ringRadius * Math.sin(angle);
      }
      const pNode: PositionedNode = {
        ...node,
        x: custom ? custom.x : x,
        y: custom ? custom.y : y,
        radius: computeNodeRadius(node, sizeByChurn),
      };
      positioned.push(pNode);
      nodePositions.set(pNode.id, pNode);
    });
  }

  return {
    nodes: positioned,
    nodePositions,
    guides,
    bounds: { width: dim, height: dim, centerX: cx, centerY: cy },
  };
}

