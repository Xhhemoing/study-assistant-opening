"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  AlertTriangle,
  ArrowRight,
  Compass,
  Flame,
  GitBranch,
  Layers,
  Maximize2,
  Network,
  PlusSquare,
  RotateCcw,
  Tag,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { OpeningApiError } from "../../client/api";
import { EscapePriority, useEscapeLayer, useShortcut } from "../../v3/input/keyboard-system";
import { TransitionLink } from "../../v3/motion/view-transition";
import {
  fetchCourseKnowledge,
  fetchGraphLayout,
  putGraphLayout,
  type FetchLike,
} from "../client";
import type { CourseGraphLayoutV1 } from "../insights-types";
import {
  CONTINUUM_MASTERY_LABELS,
  type ContinuumCourseAssembly,
  type ContinuumEdgeSummary,
  type ContinuumMasteryState,
  type ContinuumNodeSummary,
  type ContinuumScale,
} from "../types";

export type ScaleTwoMindmapProps = {
  course: ContinuumCourseAssembly | null;
  selectedNodeId: string | null;
  onZoomNode: (nodeId: string, scale: ContinuumScale) => void;
  fetcher?: FetchLike;
};

type NodeArchetype = "axiom" | "theorem" | "pitfall" | "evidence";

type Point = { x: number; y: number };

type DragState =
  | {
      kind: "pan";
      pointerId: number;
      startClientX: number;
      startClientY: number;
      originPanX: number;
      originPanY: number;
      moved: boolean;
    }
  | {
      kind: "node";
      pointerId: number;
      nodeId: string;
      startClientX: number;
      startClientY: number;
      originX: number;
      originY: number;
      currentX: number;
      currentY: number;
      moved: boolean;
    };

const VIEWBOX_W = 1200;
const VIEWBOX_H = 760;
const WORLD_W = 2400;
const WORLD_H = 1600;
const NODE_W = 204;
const NODE_H = 88;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2;

const DEFAULT_LAYOUT: CourseGraphLayoutV1 = {
  schemaVersion: 1,
  layoutRevision: 0,
  viewMode: "architecture",
  heatmapEnabled: false,
  viewport: { panX: 0, panY: 0, zoom: 1 },
  nodes: {},
  zones: [],
};

const ARCHETYPE_LABELS: Record<NodeArchetype, string> = {
  axiom: "公理",
  theorem: "定理",
  pitfall: "易错",
  evidence: "证据",
};

const ARCHETYPE_OPTIONS: NodeArchetype[] = ["axiom", "theorem", "pitfall", "evidence"];

const EDGE_KIND_LABELS: Record<string, string> = {
  prerequisite: "前置依赖",
  contains: "包含",
  applies_to: "应用于",
};

const MASTERY_STROKE_CLASSES: Record<ContinuumMasteryState, string> = {
  solid: "stroke-vellum-jade",
  usable: "stroke-vellum-pine",
  weak: "stroke-vellum-ochre",
  untested: "stroke-vellum-hairline-strong",
};

const MASTERY_HEAT_FILL_CLASSES: Record<ContinuumMasteryState, string> = {
  solid: "fill-vellum-jade-wash",
  usable: "fill-vellum-pine-wash",
  weak: "fill-vellum-ochre-wash",
  untested: "fill-vellum-recess",
};

const MASTERY_DOT_CLASSES: Record<ContinuumMasteryState, string> = {
  solid: "fill-vellum-jade",
  usable: "fill-vellum-pine",
  weak: "fill-vellum-ochre",
  untested: "fill-vellum-ink-4",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function makeEdgeKey(edge: ContinuumEdgeSummary): string {
  return `${edge.from}->${edge.to}:${edge.kind}`;
}

function inferDefaultArchetype(node: ContinuumNodeSummary): NodeArchetype {
  if (node.kind === "chapter" || node.kind === "concept") return "axiom";
  if (node.kind === "problem_type") return "pitfall";
  if (node.kind === "procedure") return "evidence";
  return "theorem";
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

/**
 * Computes deterministic topological Architecture DAG positions in world space (0..2400 x 0..1600).
 */
function computeArchitecturePositions(
  nodes: readonly ContinuumNodeSummary[],
  edges: readonly ContinuumEdgeSummary[],
): Record<string, Point> {
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const idSet = new Set(nodes.map((n) => n.id));

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to) continue;
    outgoing.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  for (const node of nodes) {
    for (const prereq of node.prerequisiteIds) {
      if (!idSet.has(prereq) || prereq === node.id) continue;
      const list = outgoing.get(prereq)!;
      if (!list.includes(node.id)) {
        list.push(node.id);
        inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
      }
    }
  }

  const layerById = new Map<string, number>();
  const queue: string[] = [];
  for (const node of nodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
      layerById.set(node.id, 0);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    const currentLayer = layerById.get(current) ?? 0;
    for (const next of outgoing.get(current) ?? []) {
      const nextLayer = Math.max(layerById.get(next) ?? 0, currentLayer + 1);
      layerById.set(next, nextLayer);
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        queue.push(next);
      }
    }
  }

  // Fallback for cyclic nodes not reached via Kahn's queue.
  for (const node of nodes) {
    if (!layerById.has(node.id)) {
      layerById.set(node.id, 0);
    }
  }

  const columns = new Map<number, ContinuumNodeSummary[]>();
  for (const node of nodes) {
    const col = layerById.get(node.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(node);
    columns.set(col, list);
  }

  const sortedCols = Array.from(columns.keys()).sort((a, b) => a - b);
  const colSpacing = 290;
  const rowSpacing = 148;
  const startX = 190;
  const centerY = 380;

  const positions: Record<string, Point> = {};
  for (const colIdx of sortedCols) {
    const colNodes = columns.get(colIdx) ?? [];
    const totalH = (colNodes.length - 1) * rowSpacing;
    const topY = Math.max(110, centerY - totalH / 2);
    colNodes.forEach((node, rowIdx) => {
      positions[node.id] = {
        x: clamp(startX + colIdx * colSpacing, 120, WORLD_W - 120),
        y: clamp(topY + rowIdx * rowSpacing, 90, WORLD_H - 90),
      };
    });
  }
  return positions;
}

/**
 * Computes organic branching Mindmap Tree positions fanning outward from root concepts.
 */
function computeMindmapPositions(
  nodes: readonly ContinuumNodeSummary[],
  edges: readonly ContinuumEdgeSummary[],
): Record<string, Point> {
  if (nodes.length === 0) return {};
  const idSet = new Set(nodes.map((n) => n.id));
  const childrenMap = new Map<string, string[]>();
  const hasParent = new Set<string>();

  for (const node of nodes) {
    childrenMap.set(node.id, []);
  }
  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to) continue;
    if (!hasParent.has(edge.to)) {
      childrenMap.get(edge.from)!.push(edge.to);
      hasParent.add(edge.to);
    }
  }

  const roots = nodes.filter((n) => !hasParent.has(n.id));
  const effectiveRoots = roots.length > 0 ? roots : [nodes[0]!];
  const visited = new Set<string>();
  const depthMap = new Map<string, number>();
  const orderByDepth = new Map<number, string[]>();

  const queue: Array<{ id: string; depth: number }> = effectiveRoots.map((r) => ({
    id: r.id,
    depth: 0,
  }));
  while (queue.length > 0) {
    const item = queue.shift()!;
    if (visited.has(item.id)) continue;
    visited.add(item.id);
    depthMap.set(item.id, item.depth);
    const list = orderByDepth.get(item.depth) ?? [];
    list.push(item.id);
    orderByDepth.set(item.depth, list);
    for (const childId of childrenMap.get(item.id) ?? []) {
      if (!visited.has(childId)) {
        queue.push({ id: childId, depth: item.depth + 1 });
      }
    }
  }

  for (const node of nodes) {
    if (!visited.has(node.id)) {
      const list = orderByDepth.get(1) ?? [];
      list.push(node.id);
      orderByDepth.set(1, list);
      depthMap.set(node.id, 1);
    }
  }

  const positions: Record<string, Point> = {};
  const centerX = 600;
  const centerY = 380;
  const depths = Array.from(orderByDepth.keys()).sort((a, b) => a - b);

  for (const depth of depths) {
    const ids = orderByDepth.get(depth) ?? [];
    if (depth === 0) {
      if (ids.length === 1) {
        positions[ids[0]!] = { x: centerX, y: centerY };
      } else {
        ids.forEach((id, idx) => {
          const angle = (idx / ids.length) * Math.PI * 2 - Math.PI / 2;
          positions[id] = {
            x: clamp(centerX + Math.cos(angle) * 190, 120, WORLD_W - 120),
            y: clamp(centerY + Math.sin(angle) * 130, 90, WORLD_H - 90),
          };
        });
      }
      continue;
    }

    const radiusX = 250 + (depth - 1) * 230;
    const radiusY = 175 + (depth - 1) * 150;
    ids.forEach((id, idx) => {
      const angle = ((idx + 0.5) / Math.max(1, ids.length)) * Math.PI * 2 - Math.PI / 3;
      positions[id] = {
        x: clamp(centerX + Math.cos(angle) * radiusX, 120, WORLD_W - 120),
        y: clamp(centerY + Math.sin(angle) * radiusY, 90, WORLD_H - 90),
      };
    });
  }

  return positions;
}

function buildEdgePath(from: Point, to: Point, organic: boolean, bendOffset = 0): {
  d: string;
  mid: Point;
} {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (organic) {
    const c1x = from.x + dx * 0.45;
    const c1y = from.y + bendOffset;
    const c2x = to.x - dx * 0.45;
    const c2y = to.y - bendOffset;
    const mid = {
      x: (from.x + to.x) / 2,
      y: (from.y + to.y) / 2 + bendOffset * 0.25,
    };
    return {
      d: `M${from.x.toFixed(1)},${from.y.toFixed(1)} C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}`,
      mid,
    };
  }
  const c1x = from.x + Math.max(60, Math.abs(dx) * 0.42);
  const c1y = from.y + dy * 0.08 + bendOffset;
  const c2x = to.x - Math.max(60, Math.abs(dx) * 0.42);
  const c2y = to.y - dy * 0.08 + bendOffset;
  const mid = {
    x: (from.x + to.x) / 2,
    y: (from.y + to.y) / 2 + bendOffset * 0.5,
  };
  return {
    d: `M${from.x.toFixed(1)},${from.y.toFixed(1)} C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}`,
    mid,
  };
}

export function ScaleTwoMindmap({
  course,
  selectedNodeId,
  onZoomNode,
  fetcher = fetch,
}: ScaleTwoMindmapProps) {
  const courseId = course?.course.id ?? null;

  const [layout, setLayout] = useState<CourseGraphLayoutV1>(DEFAULT_LAYOUT);
  const [undoStack, setUndoStack] = useState<CourseGraphLayoutV1[]>([]);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(selectedNodeId);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedEdgeKey, setSelectedEdgeKey] = useState<string | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState<string>("");
  const [zonePopoverOpen, setZonePopoverOpen] = useState<boolean>(false);
  const [zoneLabelDraft, setZoneLabelDraft] = useState<string>("");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [knowledgeVersion, setKnowledgeVersion] = useState<number | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);

  const svgInstanceId = useId().replace(/:/g, "");
  const markerDefaultId = `vellum-arrow-default-${svgInstanceId}`;
  const markerFocusId = `vellum-arrow-focus-${svgInstanceId}`;
  const markerUnconfirmedId = `vellum-arrow-unconfirmed-${svgInstanceId}`;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const layoutRef = useRef<CourseGraphLayoutV1>(layout);
  layoutRef.current = layout;
  const activeCourseIdRef = useRef<string | null>(courseId);
  activeCourseIdRef.current = courseId;
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    setFocusedNodeId(selectedNodeId);
  }, [selectedNodeId]);

  // Load persisted layout + fresh knowledge record when course changes.
  useEffect(() => {
    setDragState(null);
    setLayout(DEFAULT_LAYOUT);
    setUndoStack([]);
    setSelectedEdgeKey(null);
    setZonePopoverOpen(false);
    setStatusNotice(null);
    if (!courseId) {
      return;
    }

    const targetCourseId = courseId;
    const controller = new AbortController();

    fetchGraphLayout(targetCourseId, fetcher, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted || activeCourseIdRef.current !== targetCourseId) return;
        setLayout(loaded);
      })
      .catch(() => {
        if (controller.signal.aborted || activeCourseIdRef.current !== targetCourseId) return;
        setLayout(DEFAULT_LAYOUT);
      });

    fetchCourseKnowledge(targetCourseId, fetcher, controller.signal)
      .then((record) => {
        if (controller.signal.aborted || activeCourseIdRef.current !== targetCourseId) return;
        setKnowledgeVersion(record.version);
      })
      .catch(() => {
        if (controller.signal.aborted || activeCourseIdRef.current !== targetCourseId) return;
        setKnowledgeVersion(null);
      });

    return () => controller.abort();
  }, [courseId, fetcher]);

  const nodes = useMemo(() => course?.knowledge.nodes ?? [], [course]);
  const edges = useMemo(() => course?.knowledge.edges ?? [], [course]);

  const archPositions = useMemo(() => computeArchitecturePositions(nodes, edges), [nodes, edges]);
  const mindmapPositions = useMemo(() => computeMindmapPositions(nodes, edges), [nodes, edges]);

  const effectivePositions = useMemo(() => {
    const result: Record<string, Point> = {};
    const isMindmap = layout.viewMode === "mindmap";
    for (const node of nodes) {
      if (dragState?.kind === "node" && dragState.nodeId === node.id) {
        result[node.id] = { x: dragState.currentX, y: dragState.currentY };
        continue;
      }
      const saved = layout.nodes[node.id];
      if (!isMindmap && saved?.pinned) {
        result[node.id] = { x: saved.x, y: saved.y };
        continue;
      }
      if (isMindmap) {
        result[node.id] = mindmapPositions[node.id] ?? { x: 600, y: 380 };
      } else {
        result[node.id] = saved
          ? { x: saved.x, y: saved.y }
          : (archPositions[node.id] ?? { x: 260, y: 380 });
      }
    }
    return result;
  }, [archPositions, dragState, layout.nodes, layout.viewMode, mindmapPositions, nodes]);

  // Compute Focus Cone (transitive upstream prerequisites + transitive downstream dependents).
  const activeFocusId = hoveredNodeId ?? focusedNodeId;
  const focusConeSet = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    const upstream = new Map<string, string[]>();
    const downstream = new Map<string, string[]>();

    for (const edge of edges) {
      const up = upstream.get(edge.to) ?? [];
      up.push(edge.from);
      upstream.set(edge.to, up);

      const down = downstream.get(edge.from) ?? [];
      down.push(edge.to);
      downstream.set(edge.from, down);
    }
    for (const node of nodes) {
      if (node.prerequisiteIds.length > 0) {
        upstream.set(node.id, [...(upstream.get(node.id) ?? []), ...node.prerequisiteIds]);
      }
      if (node.dependentIds.length > 0) {
        downstream.set(node.id, [...(downstream.get(node.id) ?? []), ...node.dependentIds]);
      }
    }

    const walk = (start: string, adj: Map<string, string[]>) => {
      const q = [start];
      while (q.length > 0) {
        const cur = q.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!set.has(nxt)) {
            set.add(nxt);
            q.push(nxt);
          }
        }
      }
    };
    walk(activeFocusId, upstream);
    walk(activeFocusId, downstream);
    return set;
  }, [activeFocusId, edges, nodes]);

  const persistLayoutMutation = useCallback(
    async (
      updater: (prev: CourseGraphLayoutV1) => CourseGraphLayoutV1,
      options: { recordUndo?: boolean } = { recordUndo: true },
    ) => {
      if (!courseId) return;
      const targetCourseId = courseId;

      // Serialize mutations so rapid edits rebase onto the newest layoutRevision
      // instead of sending duplicate expectedRevision values and triggering self-409s.
      const run = async () => {
        if (activeCourseIdRef.current !== targetCourseId) return;
        const previous = layoutRef.current;
        const nextCandidate = updater(previous);

        if (options.recordUndo !== false) {
          setUndoStack((stack) => [...stack.slice(-29), previous]);
        }
        layoutRef.current = nextCandidate;
        setLayout(nextCandidate);
        setStatusNotice("正在保存排布…");

        try {
          const persisted = await putGraphLayout(
            targetCourseId,
            {
              expectedRevision: previous.layoutRevision,
              layout: {
                schemaVersion: 1,
                viewMode: nextCandidate.viewMode,
                heatmapEnabled: nextCandidate.heatmapEnabled,
                viewport: nextCandidate.viewport,
                nodes: nextCandidate.nodes,
                zones: nextCandidate.zones,
                ...(nextCandidate.edgeWaypoints
                  ? { edgeWaypoints: nextCandidate.edgeWaypoints }
                  : {}),
              },
            },
            fetcher,
          );
          if (activeCourseIdRef.current !== targetCourseId) return;
          // Preserve live camera pan/zoom while adopting authoritative server revision.
          const mergedPersisted = { ...persisted, viewport: layoutRef.current.viewport };
          layoutRef.current = mergedPersisted;
          setLayout(mergedPersisted);
          setStatusNotice("已保存排布");
        } catch (err) {
          if (activeCourseIdRef.current !== targetCourseId) return;
          if (err instanceof OpeningApiError && err.status === 409) {
            try {
              const latest = await fetchGraphLayout(targetCourseId, fetcher);
              if (activeCourseIdRef.current !== targetCourseId) return;
              layoutRef.current = latest;
              setLayout(latest);
              setUndoStack([]);
              setStatusNotice("排布已在别处更新，已自动同步最新视图");
            } catch {
              setStatusNotice("同步最新排布失败，请稍后重试");
            }
            return;
          }
          setStatusNotice("排布保存失败，已保留当前画布");
        }
      };

      const chained = mutationChainRef.current.then(run, run);
      mutationChainRef.current = chained;
      await chained;
    },
    [courseId, fetcher],
  );

  const handleToggleViewMode = useCallback(() => {
    void persistLayoutMutation((prev) => ({
      ...prev,
      viewMode: prev.viewMode === "architecture" ? "mindmap" : "architecture",
    }));
  }, [persistLayoutMutation]);

  const handleToggleHeatmap = useCallback(() => {
    void persistLayoutMutation((prev) => ({
      ...prev,
      heatmapEnabled: !prev.heatmapEnabled,
    }));
  }, [persistLayoutMutation]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const restored = undoStack[undoStack.length - 1]!;
    setUndoStack((stack) => stack.slice(0, -1));
    void persistLayoutMutation(
      (current) => ({
        ...restored,
        layoutRevision: current.layoutRevision,
      }),
      { recordUndo: false },
    );
  }, [persistLayoutMutation, undoStack]);

  const handleChangeArchetype = useCallback(
    (node: ContinuumNodeSummary, archetype: NodeArchetype) => {
      const pos = effectivePositions[node.id] ?? { x: 260, y: 380 };
      void persistLayoutMutation((prev) => ({
        ...prev,
        nodes: {
          ...prev.nodes,
          [node.id]: {
            x: clamp(pos.x, 0, WORLD_W),
            y: clamp(pos.y, 0, WORLD_H),
            archetype,
            pinned: prev.nodes[node.id]?.pinned ?? false,
            ...(prev.nodes[node.id]?.collapsed !== undefined
              ? { collapsed: prev.nodes[node.id]!.collapsed }
              : {}),
          },
        },
      }));
    },
    [effectivePositions, persistLayoutMutation],
  );

  const handleSaveEdgeLabel = useCallback(() => {
    if (!selectedEdgeKey) return;
    const trimmed = edgeLabelDraft.trim();
    const targetKey = selectedEdgeKey;
    setSelectedEdgeKey(null);
    void persistLayoutMutation((prev) => {
      const nextWaypoints = { ...(prev.edgeWaypoints ?? {}) };
      if (trimmed.length === 0) {
        delete nextWaypoints[targetKey];
      } else {
        nextWaypoints[targetKey] = {
          ...(nextWaypoints[targetKey] ?? {}),
          labelOverride: trimmed.slice(0, 60),
        };
      }
      return {
        ...prev,
        edgeWaypoints: nextWaypoints,
      };
    });
  }, [edgeLabelDraft, persistLayoutMutation, selectedEdgeKey]);

  const handleAddZone = useCallback(() => {
    const label = zoneLabelDraft.trim();
    if (!label) return;
    setZonePopoverOpen(false);
    setZoneLabelDraft("");
    const zoneIndex = layoutRef.current.zones.length;
    const zoneX = clamp(140 + zoneIndex * 60, 40, WORLD_W - 420);
    const zoneY = clamp(90 + zoneIndex * 40, 40, WORLD_H - 300);
    void persistLayoutMutation((prev) => ({
      ...prev,
      zones: [
        ...prev.zones.slice(0, 31),
        {
          id: `zone-${Date.now()}`,
          label: label.slice(0, 48),
          x: zoneX,
          y: zoneY,
          width: 360,
          height: 240,
        },
      ],
    }));
  }, [persistLayoutMutation, zoneLabelDraft]);

  const handleZoomBy = useCallback((delta: number) => {
    setLayout((prev) => ({
      ...prev,
      viewport: {
        ...prev.viewport,
        zoom: Number(clamp(prev.viewport.zoom + delta, MIN_ZOOM, MAX_ZOOM).toFixed(2)),
      },
    }));
  }, []);

  const handleFitCenter = useCallback(() => {
    const pts = Object.values(effectivePositions);
    if (pts.length === 0) {
      setLayout((prev) => ({ ...prev, viewport: { panX: 0, panY: 0, zoom: 1 } }));
      return;
    }
    const minX = Math.min(...pts.map((p) => p.x)) - NODE_W / 2;
    const maxX = Math.max(...pts.map((p) => p.x)) + NODE_W / 2;
    const minY = Math.min(...pts.map((p) => p.y)) - NODE_H / 2;
    const maxY = Math.max(...pts.map((p) => p.y)) + NODE_H / 2;
    const spanW = Math.max(240, maxX - minX + 120);
    const spanH = Math.max(180, maxY - minY + 120);
    const fitZoom = Number(
      clamp(Math.min(VIEWBOX_W / spanW, VIEWBOX_H / spanH, 1.15), MIN_ZOOM, MAX_ZOOM).toFixed(2),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setLayout((prev) => ({
      ...prev,
      viewport: {
        zoom: fitZoom,
        panX: Math.round(VIEWBOX_W / 2 - cx * fitZoom),
        panY: Math.round(VIEWBOX_H / 2 - cy * fitZoom),
      },
    }));
  }, [effectivePositions]);

  // Shortcuts: V toggles Architecture <-> Mindmap; Ctrl+Z undoes last layout change.
  useShortcut({
    id: "scale2-toggle-view-mode",
    combo: "v",
    scope: "workbench",
    enabled: Boolean(course && nodes.length > 0),
    handler: () => handleToggleViewMode(),
  });

  useShortcut({
    id: "scale2-undo-layout",
    combo: "mod+z",
    scope: "workbench",
    enabled: Boolean(course && undoStack.length > 0),
    handler: () => handleUndo(),
  });

  useEscapeLayer(
    EscapePriority.INLINE_POPOVER_OR_MENU,
    selectedEdgeKey !== null || zonePopoverOpen,
    () => {
      setSelectedEdgeKey(null);
      setZonePopoverOpen(false);
      return true;
    },
  );

  const clientToSvgScale = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return { sx: 1, sy: 1 };
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { sx: 1, sy: 1 };
    return {
      sx: VIEWBOX_W / rect.width,
      sy: VIEWBOX_H / rect.height,
    };
  }, []);

  const handleWheel = useCallback((event: ReactWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    const step = event.deltaY < 0 ? 0.1 : -0.1;
    setLayout((prev) => ({
      ...prev,
      viewport: {
        ...prev.viewport,
        zoom: Number(clamp(prev.viewport.zoom + step, MIN_ZOOM, MAX_ZOOM).toFixed(2)),
      },
    }));
  }, []);

  const handleCanvasPointerDown = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    if ((event.target as Element)?.closest?.("[data-graph-node],[data-graph-edge]")) return;
    try {
      svgRef.current?.setPointerCapture?.(event.pointerId);
    } catch {
      /* jsdom or detached pointer */
    }
    setDragState({
      kind: "pan",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originPanX: layoutRef.current.viewport.panX,
      originPanY: layoutRef.current.viewport.panY,
      moved: false,
    });
  }, []);

  const handleNodePointerDown = useCallback(
    (event: ReactPointerEvent<SVGGElement>, node: ContinuumNodeSummary) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      setFocusedNodeId(node.id);
      // Mindmap mode uses deterministic organic radial positions; avoid overwriting DAG coords.
      if (layoutRef.current.viewMode === "mindmap") return;
      try {
        svgRef.current?.setPointerCapture?.(event.pointerId);
      } catch {
        /* jsdom or detached pointer */
      }
      const pos = effectivePositions[node.id] ?? { x: 260, y: 380 };
      setDragState({
        kind: "node",
        pointerId: event.pointerId,
        nodeId: node.id,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originX: pos.x,
        originY: pos.y,
        currentX: pos.x,
        currentY: pos.y,
        moved: false,
      });
    },
    [effectivePositions],
  );

  const handleCanvasPointerMove = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (!dragState || dragState.pointerId !== event.pointerId) return;
      const { sx, sy } = clientToSvgScale();
      const dxSvg = (event.clientX - dragState.startClientX) * sx;
      const dySvg = (event.clientY - dragState.startClientY) * sy;

      if (dragState.kind === "pan") {
        setLayout((prev) => ({
          ...prev,
          viewport: {
            ...prev.viewport,
            panX: Math.round(dragState.originPanX + dxSvg),
            panY: Math.round(dragState.originPanY + dySvg),
          },
        }));
        if (!dragState.moved && (Math.abs(dxSvg) > 3 || Math.abs(dySvg) > 3)) {
          setDragState({ ...dragState, moved: true });
        }
        return;
      }

      const zoom = Math.max(MIN_ZOOM, layoutRef.current.viewport.zoom);
      const nextX = clamp(Math.round(dragState.originX + dxSvg / zoom), 110, WORLD_W - 110);
      const nextY = clamp(Math.round(dragState.originY + dySvg / zoom), 70, WORLD_H - 70);
      setDragState({
        ...dragState,
        currentX: nextX,
        currentY: nextY,
        moved: dragState.moved || Math.abs(nextX - dragState.originX) > 2 || Math.abs(nextY - dragState.originY) > 2,
      });
    },
    [clientToSvgScale, dragState],
  );

  const handleCanvasPointerUp = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (!dragState || dragState.pointerId !== event.pointerId) return;
      try {
        svgRef.current?.releasePointerCapture?.(event.pointerId);
      } catch {
        /* ignore if not captured */
      }
      const finished = dragState;
      setDragState(null);

      if (finished.kind === "node" && finished.moved) {
        const node = nodes.find((n) => n.id === finished.nodeId);
        if (!node) return;
        void persistLayoutMutation((prev) => ({
          ...prev,
          nodes: {
            ...prev.nodes,
            [node.id]: {
              x: finished.currentX,
              y: finished.currentY,
              archetype: prev.nodes[node.id]?.archetype ?? inferDefaultArchetype(node),
              pinned: true,
              ...(prev.nodes[node.id]?.collapsed !== undefined
                ? { collapsed: prev.nodes[node.id]!.collapsed }
                : {}),
            },
          },
        }));
      }
    },
    [dragState, nodes, persistLayoutMutation],
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === focusedNodeId) ?? null,
    [focusedNodeId, nodes],
  );

  if (!course) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12 text-center md:px-10">
        <GitBranch className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
        <h2 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
          请先在顶栏选择一门课程
        </h2>
        <p className="mt-1.5 text-sm text-vellum-ink-2">
          选定课程后，即可在暖纸画布上浏览并编排课程知识脉络。
        </p>
      </div>
    );
  }

  const { confirmedCount, unconfirmedCount, hasUnconfirmedGraph } = course.knowledge;

  if (nodes.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12 md:px-10">
        <section className="rounded-2xl border border-dashed border-vellum-hairline-strong bg-vellum-recess/45 p-8 text-center">
          <Compass className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
          <h1 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
            「{course.course.title}」尚未生成知识脉络
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-vellum-ink-2">
            为课程导入讲义、教材或课堂资料并完成整理后，这里会自动生成可缩放的知识图谱与思维导图。
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <TransitionLink
              href="/opening/library/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
            >
              <Upload className="size-3.5" aria-hidden="true" />
              导入课程资料
            </TransitionLink>
            <TransitionLink
              href={`/opening/courses/${course.course.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-vellum-hairline bg-vellum-paper px-3.5 py-2 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover"
            >
              前往课程整理知识
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </TransitionLink>
          </div>
        </section>
      </div>
    );
  }

  const zoomPct = Math.round(layout.viewport.zoom * 100);
  const miniViewX = clamp(-layout.viewport.panX / layout.viewport.zoom, 0, WORLD_W - 200);
  const miniViewY = clamp(-layout.viewport.panY / layout.viewport.zoom, 0, WORLD_H - 140);
  const miniViewW = clamp(VIEWBOX_W / layout.viewport.zoom, 120, WORLD_W);
  const miniViewH = clamp(VIEWBOX_H / layout.viewport.zoom, 90, WORLD_H);

  return (
    <div
      data-scale-two-mindmap="true"
      data-view-mode={layout.viewMode}
      className="flex h-full min-h-[600px] flex-col bg-vellum-paper"
    >
      {/* Wild / Unconfirmed Graph Honesty Lock Banner */}
      {hasUnconfirmedGraph ? (
        <div
          role="status"
          data-testid="unconfirmed-graph-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-vellum-ochre/35 bg-vellum-ochre-wash px-4 py-2.5 text-xs"
        >
          <div className="flex items-center gap-2 text-vellum-ochre">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">
              未校准图谱已锁定 · 确认节点后才驱动复习跳过
            </span>
            <span className="text-vellum-ink-2">
              （已确认 {confirmedCount} / 待确认 {unconfirmedCount}）
            </span>
          </div>
          <TransitionLink
            href={`/opening/courses/${course.course.id}`}
            className="inline-flex items-center gap-1 font-medium text-vellum-ochre hover:underline"
          >
            前往确认节点
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </TransitionLink>
        </div>
      ) : null}

      {/* Top Interactive HUD Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vellum-hairline-faint bg-vellum-float px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-serif text-sm font-semibold text-vellum-ink-1">
            {course.course.title}
          </h1>
          <span className="text-vellum-ink-3">
            {nodes.length} 节点 · {edges.length} 关系
            {knowledgeVersion !== null ? ` · 第 ${knowledgeVersion} 版` : ""}
          </span>

          {/* Architecture DAG <-> Organic Mindmap Tree toggle */}
          <div
            role="group"
            aria-label="图谱模式切换"
            className="inline-flex rounded-lg border border-vellum-hairline bg-vellum-recess p-0.5"
          >
            <button
              type="button"
              aria-pressed={layout.viewMode === "architecture"}
              onClick={() => {
                if (layout.viewMode !== "architecture") handleToggleViewMode();
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                layout.viewMode === "architecture"
                  ? "bg-vellum-paper text-vellum-pine shadow-xs"
                  : "text-vellum-ink-2 hover:text-vellum-ink-1"
              }`}
            >
              <Network className="size-3.5" aria-hidden="true" />
              架构图
            </button>
            <button
              type="button"
              aria-pressed={layout.viewMode === "mindmap"}
              onClick={() => {
                if (layout.viewMode !== "mindmap") handleToggleViewMode();
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                layout.viewMode === "mindmap"
                  ? "bg-vellum-paper text-vellum-pine shadow-xs"
                  : "text-vellum-ink-2 hover:text-vellum-ink-1"
              }`}
            >
              <GitBranch className="size-3.5" aria-hidden="true" />
              导图树
            </button>
          </div>
          <span className="hidden text-[11px] text-vellum-ink-3 lg:inline">快捷键 V 切换</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={layout.heatmapEnabled}
            onClick={handleToggleHeatmap}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition ${
              layout.heatmapEnabled
                ? "border-vellum-pine/50 bg-vellum-pine-wash text-vellum-pine"
                : "border-vellum-hairline bg-vellum-paper text-vellum-ink-2 hover:bg-vellum-hover"
            }`}
          >
            <Flame className="size-3.5" aria-hidden="true" />
            掌握热力
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedEdgeKey(null);
              setZonePopoverOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1 font-medium text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            <PlusSquare className="size-3.5" aria-hidden="true" />
            新增分区
          </button>

          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            aria-label="撤销上次排布改动"
            title="撤销 · Ctrl+Z"
            className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1 font-medium text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1 disabled:opacity-40"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            撤销
          </button>

          <div className="ml-1 inline-flex items-center rounded-lg border border-vellum-hairline bg-vellum-paper">
            <button
              type="button"
              aria-label="缩小画布"
              onClick={() => handleZoomBy(-0.15)}
              className="px-2 py-1 text-vellum-ink-2 hover:bg-vellum-hover"
            >
              <ZoomOut className="size-3.5" aria-hidden="true" />
            </button>
            <span
              data-testid="mindmap-zoom-pct"
              className="min-w-11 px-1 text-center tabular-nums text-vellum-ink-1"
            >
              {zoomPct}%
            </span>
            <button
              type="button"
              aria-label="放大画布"
              onClick={() => handleZoomBy(0.15)}
              className="px-2 py-1 text-vellum-ink-2 hover:bg-vellum-hover"
            >
              <ZoomIn className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="居中适配画布"
              title="居中适配"
              onClick={handleFitCenter}
              className="border-l border-vellum-hairline-faint px-2 py-1 text-vellum-ink-2 hover:bg-vellum-hover"
            >
              <Maximize2 className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Whiteboard Stage */}
      <div className="relative min-h-0 flex-1 overflow-hidden vellum-dot-grid">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
          role="region"
          aria-label={`${course.course.title} 交互知识图谱画布`}
          onWheel={handleWheel}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          className="h-full w-full select-none touch-none cursor-grab active:cursor-grabbing"
        >
          <defs>
            <marker
              id={markerDefaultId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" className="fill-vellum-hairline-strong" />
            </marker>
            <marker
              id={markerFocusId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" className="fill-vellum-pine" />
            </marker>
            <marker
              id={markerUnconfirmedId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" className="fill-vellum-ochre" />
            </marker>
          </defs>

          <g
            data-testid="mindmap-camera"
            transform={`translate(${layout.viewport.panX}, ${layout.viewport.panY}) scale(${layout.viewport.zoom})`}
          >
            {/* Semantic Zones */}
            {layout.zones.map((zone) => (
              <g key={zone.id} data-graph-zone={zone.id}>
                <rect
                  x={zone.x}
                  y={zone.y}
                  width={zone.width}
                  height={zone.height}
                  rx={18}
                  strokeDasharray="6 4"
                  strokeWidth={1.25}
                  className="fill-vellum-pine-wash/35 stroke-vellum-pine/40"
                />
                <text
                  x={zone.x + 14}
                  y={zone.y + 24}
                  className="fill-vellum-pine text-xs font-medium"
                >
                  {zone.label}
                </text>
              </g>
            ))}

            {/* Edges */}
            {edges.map((edge) => {
              const fromPos = effectivePositions[edge.from];
              const toPos = effectivePositions[edge.to];
              if (!fromPos || !toPos) return null;

              const edgeKey = makeEdgeKey(edge);
              const override = layout.edgeWaypoints?.[edgeKey];
              const isInCone =
                !focusConeSet || (focusConeSet.has(edge.from) && focusConeSet.has(edge.to));
              const isUnconfirmedEdge =
                edge.status !== "supported" ||
                nodes.some((n) => (n.id === edge.from || n.id === edge.to) && n.status !== "supported");
              const isSelectedEdge = selectedEdgeKey === edgeKey;
              const { d, mid } = buildEdgePath(
                fromPos,
                toPos,
                layout.viewMode === "mindmap",
                override?.bendOffset ?? 0,
              );
              const labelText = override?.labelOverride || EDGE_KIND_LABELS[edge.kind] || edge.kind;

              return (
                <g
                  key={edgeKey}
                  data-graph-edge={edgeKey}
                  className={`cursor-pointer transition-opacity duration-200 ${
                    isInCone ? "opacity-100" : "opacity-25"
                  }`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setZonePopoverOpen(false);
                    setSelectedEdgeKey(edgeKey);
                    setEdgeLabelDraft(override?.labelOverride ?? "");
                  }}
                >
                  {/* Wide transparent hit target */}
                  <path d={d} fill="none" strokeWidth={14} className="stroke-transparent" />
                  <path
                    d={d}
                    fill="none"
                    strokeWidth={isSelectedEdge ? 2.6 : isInCone && focusConeSet ? 2.1 : 1.5}
                    strokeDasharray={isUnconfirmedEdge ? "6 4" : undefined}
                    markerEnd={
                      isSelectedEdge || (isInCone && focusConeSet)
                        ? `url(#${markerFocusId})`
                        : isUnconfirmedEdge
                          ? `url(#${markerUnconfirmedId})`
                          : `url(#${markerDefaultId})`
                    }
                    className={
                      isSelectedEdge || (isInCone && focusConeSet)
                        ? "stroke-vellum-pine"
                        : isUnconfirmedEdge
                          ? "stroke-vellum-ochre/75"
                          : "stroke-vellum-hairline-strong"
                    }
                  />
                  <g transform={`translate(${mid.x}, ${mid.y})`}>
                    <rect
                      x={-36}
                      y={-11}
                      width={72}
                      height={22}
                      rx={11}
                      className={
                        isSelectedEdge
                          ? "fill-vellum-pine-wash stroke-vellum-pine"
                          : "fill-vellum-paper stroke-vellum-hairline"
                      }
                      strokeWidth={1}
                    />
                    <text
                      x={0}
                      y={4}
                      textAnchor="middle"
                      className="fill-vellum-ink-2 text-[10px] font-medium"
                    >
                      {truncateLabel(labelText, 8)}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const pos = effectivePositions[node.id] ?? { x: 260, y: 380 };
              const savedMeta = layout.nodes[node.id];
              const archetype: NodeArchetype = savedMeta?.archetype ?? inferDefaultArchetype(node);
              const isSelected = focusedNodeId === node.id;
              const isDraggingThisNode = dragState?.kind === "node" && dragState.nodeId === node.id;
              const isUnconfirmedNode = node.status !== "supported";
              const isInCone = !focusConeSet || focusConeSet.has(node.id);
              const cardFillClass = layout.heatmapEnabled
                ? MASTERY_HEAT_FILL_CLASSES[node.masteryState]
                : "fill-vellum-float";

              return (
                <g
                  key={node.id}
                  data-graph-node={node.id}
                  data-in-focus-cone={isInCone ? "true" : "false"}
                  tabIndex={0}
                  role="button"
                  aria-label={`${node.label}（${node.masteryLabel}${isUnconfirmedNode ? "，待确认" : ""}）`}
                  transform={`translate(${pos.x - NODE_W / 2}, ${pos.y - NODE_H / 2})`}
                  onPointerDown={(event) => handleNodePointerDown(event, node)}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                  onClick={(event) => {
                    event.stopPropagation();
                    setFocusedNodeId(node.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setFocusedNodeId(node.id);
                    }
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    onZoomNode(node.id, 4);
                  }}
                  className={`cursor-pointer ${
                    isDraggingThisNode ? "" : "transition-all duration-300 ease-out"
                  } ${isInCone ? "opacity-100" : "opacity-30"}`}
                >
                  <rect
                    x={0}
                    y={0}
                    width={NODE_W}
                    height={NODE_H}
                    rx={14}
                    strokeWidth={isSelected ? 2.2 : 1.2}
                    strokeDasharray={isUnconfirmedNode ? "5 3" : undefined}
                    className={`${cardFillClass} ${
                      isSelected
                        ? "stroke-vellum-pine"
                        : isUnconfirmedNode
                          ? "stroke-vellum-ochre"
                          : MASTERY_STROKE_CLASSES[node.masteryState]
                    }`}
                  />
                  {/* Archetype pill + Mastery dot */}
                  <rect
                    x={12}
                    y={10}
                    width={42}
                    height={18}
                    rx={9}
                    className="fill-vellum-recess"
                  />
                  <text
                    x={33}
                    y={22}
                    textAnchor="middle"
                    className="fill-vellum-ink-2 text-[10px] font-medium"
                  >
                    {ARCHETYPE_LABELS[archetype]}
                  </text>
                  <circle
                    cx={NODE_W - 46}
                    cy={19}
                    r={4}
                    className={MASTERY_DOT_CLASSES[node.masteryState]}
                  />
                  <text
                    x={NODE_W - 12}
                    y={22}
                    textAnchor="end"
                    className="fill-vellum-ink-2 text-[10px]"
                  >
                    {CONTINUUM_MASTERY_LABELS[node.masteryState]}
                  </text>

                  {/* Node Title */}
                  <text
                    x={12}
                    y={49}
                    className="fill-vellum-ink-1 text-[13px] font-semibold"
                  >
                    {truncateLabel(node.label, 14)}
                  </text>

                  {/* Sub-meta */}
                  <text x={12} y={71} className="fill-vellum-ink-3 text-[10px]">
                    {layout.heatmapEnabled
                      ? `独立 ${node.independentPassCount} · 受助 ${node.assistedPassCount}`
                      : `${node.evidenceChunkCount} 处依据 · 双击精学`}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Status Toast Pill (Top-Left) */}
        {statusNotice ? (
          <div
            role="status"
            data-testid="mindmap-status-notice"
            className="pointer-events-none absolute left-4 top-3 rounded-full border border-vellum-hairline bg-vellum-float px-3 py-1 text-[11px] text-vellum-ink-2 shadow-xs backdrop-blur-md"
          >
            {statusNotice}
          </div>
        ) : null}

        {/* Selected Node Action Bar (Bottom-Left) */}
        {selectedNode ? (
          <div
            data-testid="selected-node-inspector"
            className="absolute bottom-4 left-4 z-20 max-w-sm rounded-2xl border border-vellum-hairline-strong bg-vellum-float p-3.5 text-xs shadow-md backdrop-blur-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-serif text-sm font-semibold text-vellum-ink-1">
                  {selectedNode.label}
                </div>
                <div className="mt-0.5 text-[11px] text-vellum-ink-3">
                  掌握状态：{CONTINUUM_MASTERY_LABELS[selectedNode.masteryState]} · 独立通过{" "}
                  {selectedNode.independentPassCount} 次
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭节点面板"
                onClick={() => setFocusedNodeId(null)}
                className="rounded p-0.5 text-vellum-ink-3 hover:bg-vellum-hover hover:text-vellum-ink-1"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[11px] text-vellum-ink-3">角色：</span>
              {ARCHETYPE_OPTIONS.map((arch) => {
                const currentArch =
                  layout.nodes[selectedNode.id]?.archetype ?? inferDefaultArchetype(selectedNode);
                const active = currentArch === arch;
                return (
                  <button
                    key={arch}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleChangeArchetype(selectedNode, arch)}
                    className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                      active
                        ? "bg-vellum-pine text-vellum-paper font-medium"
                        : "bg-vellum-recess text-vellum-ink-2 hover:bg-vellum-hover"
                    }`}
                  >
                    {ARCHETYPE_LABELS[arch]}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex items-center gap-2 border-t border-vellum-hairline-faint pt-2.5">
              <button
                type="button"
                onClick={() => onZoomNode(selectedNode.id, 3)}
                className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1 text-vellum-ink-2 hover:bg-vellum-hover hover:text-vellum-ink-1"
              >
                <Layers className="size-3.5" aria-hidden="true" />
                看骨架
              </button>
              <button
                type="button"
                onClick={() => onZoomNode(selectedNode.id, 4)}
                className="inline-flex items-center gap-1 rounded-lg bg-vellum-pine px-3 py-1 font-medium text-vellum-paper transition hover:opacity-90"
              >
                进入精学
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        {/* Inline Edge Label Editor Popover (NO window.prompt!) */}
        {selectedEdgeKey ? (
          <div
            role="dialog"
            aria-label="编辑关系标注"
            data-testid="edge-label-popover"
            className="absolute right-4 top-4 z-30 w-72 rounded-2xl border border-vellum-hairline-strong bg-vellum-float p-4 text-xs shadow-lg backdrop-blur-md"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-serif font-semibold text-vellum-ink-1">
                <Tag className="size-3.5 text-vellum-pine" aria-hidden="true" />
                编辑关系标注
              </span>
              <button
                type="button"
                aria-label="关闭关系标注弹窗"
                onClick={() => setSelectedEdgeKey(null)}
                className="rounded p-0.5 text-vellum-ink-3 hover:bg-vellum-hover"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            <label htmlFor="edge-label-input" className="mt-2.5 block text-[11px] text-vellum-ink-2">
              自定义边标签（留空则恢复默认）
            </label>
            <input
              id="edge-label-input"
              type="text"
              value={edgeLabelDraft}
              onChange={(event) => setEdgeLabelDraft(event.target.value)}
              placeholder="例如：依赖推导、必要条件"
              className="mt-1.5 w-full rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1.5 text-xs text-vellum-ink-1 focus-visible:border-vellum-pine focus-visible:outline-none"
            />
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedEdgeKey(null)}
                className="rounded-lg px-2.5 py-1 text-vellum-ink-2 hover:bg-vellum-hover"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveEdgeLabel}
                className="rounded-lg bg-vellum-pine px-3 py-1 font-medium text-vellum-paper hover:opacity-90"
              >
                保存标注
              </button>
            </div>
          </div>
        ) : null}

        {/* Inline Semantic Zone Creator Popover (NO window.prompt!) */}
        {zonePopoverOpen ? (
          <div
            role="dialog"
            aria-label="新增语义分区"
            data-testid="zone-creator-popover"
            className="absolute right-4 top-4 z-30 w-72 rounded-2xl border border-vellum-hairline-strong bg-vellum-float p-4 text-xs shadow-lg backdrop-blur-md"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-serif font-semibold text-vellum-ink-1">
                <PlusSquare className="size-3.5 text-vellum-pine" aria-hidden="true" />
                新增语义分区
              </span>
              <button
                type="button"
                aria-label="关闭分区弹窗"
                onClick={() => setZonePopoverOpen(false)}
                className="rounded p-0.5 text-vellum-ink-3 hover:bg-vellum-hover"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            <label htmlFor="zone-label-input" className="mt-2.5 block text-[11px] text-vellum-ink-2">
              分区名称
            </label>
            <input
              id="zone-label-input"
              type="text"
              value={zoneLabelDraft}
              onChange={(event) => setZoneLabelDraft(event.target.value)}
              placeholder="例如：实数完备性核心公理区"
              className="mt-1.5 w-full rounded-lg border border-vellum-hairline bg-vellum-paper px-2.5 py-1.5 text-xs text-vellum-ink-1 focus-visible:border-vellum-pine focus-visible:outline-none"
            />
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setZonePopoverOpen(false)}
                className="rounded-lg px-2.5 py-1 text-vellum-ink-2 hover:bg-vellum-hover"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!zoneLabelDraft.trim()}
                onClick={handleAddZone}
                className="rounded-lg bg-vellum-pine px-3 py-1 font-medium text-vellum-paper hover:opacity-90 disabled:opacity-40"
              >
                添加分区
              </button>
            </div>
          </div>
        ) : null}

        {/* Bottom-Right Minimap (鹰眼) */}
        <aside
          aria-label="画布鹰眼缩略图"
          data-testid="mindmap-minimap"
          className="absolute bottom-4 right-4 z-20 hidden rounded-xl border border-vellum-hairline bg-vellum-float p-2 shadow-sm backdrop-blur-md sm:block"
        >
          <div className="mb-1 flex items-center justify-between text-[10px] text-vellum-ink-3">
            <span>鹰眼</span>
            <span className="tabular-nums">{zoomPct}%</span>
          </div>
          <svg
            viewBox={`0 0 ${WORLD_W} ${WORLD_H}`}
            role="img"
            aria-label="知识图谱鹰眼缩略图"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return;
              const worldX = ((event.clientX - rect.left) / rect.width) * WORLD_W;
              const worldY = ((event.clientY - rect.top) / rect.height) * WORLD_H;
              setLayout((prev) => ({
                ...prev,
                viewport: {
                  ...prev.viewport,
                  panX: Math.round(VIEWBOX_W / 2 - worldX * prev.viewport.zoom),
                  panY: Math.round(VIEWBOX_H / 2 - worldY * prev.viewport.zoom),
                },
              }));
            }}
            className="h-24 w-36 cursor-pointer rounded-lg border border-vellum-hairline-faint bg-vellum-recess/65"
          >
            {layout.zones.map((zone) => (
              <rect
                key={zone.id}
                x={zone.x}
                y={zone.y}
                width={zone.width}
                height={zone.height}
                rx={24}
                className="fill-vellum-pine-wash stroke-vellum-pine/40"
                strokeWidth={12}
              />
            ))}
            {nodes.map((node) => {
              const pos = effectivePositions[node.id];
              if (!pos) return null;
              return (
                <rect
                  key={node.id}
                  x={pos.x - 50}
                  y={pos.y - 24}
                  width={100}
                  height={48}
                  rx={12}
                  className={
                    focusedNodeId === node.id ? "fill-vellum-pine" : MASTERY_DOT_CLASSES[node.masteryState]
                  }
                />
              );
            })}
            <rect
              data-testid="minimap-viewport-frame"
              x={miniViewX}
              y={miniViewY}
              width={miniViewW}
              height={miniViewH}
              rx={16}
              fill="none"
              strokeWidth={22}
              className="stroke-vellum-pine"
            />
          </svg>
        </aside>
      </div>
    </div>
  );
}
