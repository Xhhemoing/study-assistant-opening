"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  BookmarkPlus,
  GitBranch,
  Link2,
  MessageSquare,
  Network,
  Plus,
  RotateCcw,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { WorkbenchSubject } from "./workbench-contract";

type MapDeckId = "math" | "cs408";
type MapLayoutMode = "mindmap" | "causal";

export type MindmapNode = Readonly<{
  id: string;
  label: string;
  sublabel: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
  tier: "root" | "branch" | "trap";
  mastery: "solid" | "practiced" | "unseen";
  plainRule: string;
  examTrap: string;
  moduleId: string;
  subject: WorkbenchSubject;
  problemId: string;
}>;

export type MindmapEdge = Readonly<{
  id: string;
  from: string;
  to: string;
  relation: string;
}>;

type MapDeckState = Readonly<{
  nodes: readonly MindmapNode[];
  edges: readonly MindmapEdge[];
}>;

const STORAGE_KEY = "aistudy.studio.mindmap.v1";

const INITIAL_DECKS: Readonly<Record<MapDeckId, MapDeckState>> = {
  math: {
    nodes: [
      {
        id: "m-root",
        label: "函数极限求值",
        sublabel: "先代入验型",
        x: 92,
        y: 195,
        cx: 92,
        cy: 195,
        tier: "root",
        mastery: "solid",
        plainRule: "所有极限第一步都是代入趋近点验明题型：分母不为 0 直接算，0/0 型再选等价变形。",
        examTrap: "跳过验型直接上下求导，会在非 0/0 题上直接算错。",
        moduleId: "mod-lf1-punctured",
        subject: "math_lf1",
        problemId: "lf1_3_2",
      },
      {
        id: "m-lf1",
        label: "有理分式约分",
        sublabel: "去心邻域 x ≠ a",
        x: 348,
        y: 82,
        cx: 348,
        cy: 82,
        tier: "branch",
        mastery: "solid",
        plainRule: "极限只看趋近点附近、不看该点本身，所以在去心邻域内可合法约去 (x − a)。",
        examTrap: "因式分解常数项正负号写反，导致约分后多错一个符号。",
        moduleId: "mod-lf1-punctured",
        subject: "math_lf1",
        problemId: "lf1_3_2",
      },
      {
        id: "m-lf2",
        label: "洛必达法则",
        sublabel: "先验 0/0 或 ∞/∞",
        x: 348,
        y: 195,
        cx: 348,
        cy: 195,
        tier: "branch",
        mastery: "practiced",
        plainRule: "只有确认属于 0/0 或 ∞/∞ 且导数之比极限存在，才可对分子分母分别求导。",
        examTrap: "把非未定式 (1+2x)/(2+x) 直接求导，得到错误结果 2。",
        moduleId: "mod-lf2-lhopital",
        subject: "math_lf2",
        problemId: "lf2_trap_0",
      },
      {
        id: "m-lf3",
        label: "根式有理化",
        sublabel: "分子分母同乘共轭",
        x: 348,
        y: 308,
        cx: 348,
        cy: 308,
        tier: "branch",
        mastery: "practiced",
        plainRule: "对 √(kx+b) − c 乘共轭消根号时，分母必须同时乘上 √(kx+b) + c 保持分式值不变。",
        examTrap: "只改写分子却忘了给分母乘共轭，或者化简后把根号内 x 的系数 k 丢掉。",
        moduleId: "mod-lf3-radical",
        subject: "math_lf3",
        problemId: "lf3_rad_0",
      },
      {
        id: "m-trap-sign",
        label: "反乘验符号",
        sublabel: "2 秒防错动作",
        x: 616,
        y: 82,
        cx: 616,
        cy: 82,
        tier: "trap",
        mastery: "solid",
        plainRule: "拆成 (x − a)(x + b) 后，口算 −a + b 与 −ab 是否还原回原多项式。",
        examTrap: "一次正负号看错会让后面代入步骤全部牵连偏移。",
        moduleId: "mod-lf1-punctured",
        subject: "math_lf1",
        problemId: "lf1_-2_3",
      },
      {
        id: "m-trap-dom",
        label: "二阶再验型",
        sublabel: "二次求导须复验",
        x: 616,
        y: 195,
        cx: 616,
        cy: 195,
        tier: "trap",
        mastery: "unseen",
        plainRule: "一阶求导后若仍为 0/0 才可继续用二阶洛必达；分母已非零则直接代入结束。",
        examTrap: "一阶求导后分母已不为 0 却惯性再求一次导。",
        moduleId: "mod-lf2-lhopital",
        subject: "math_lf2",
        problemId: "lf2_second_0",
      },
      {
        id: "m-trap-coef",
        label: "系数 k 守恒",
        sublabel: "平方差保留系数 k",
        x: 616,
        y: 308,
        cx: 616,
        cy: 308,
        tier: "trap",
        mastery: "unseen",
        plainRule: "利用平方差后分子为 (kx+b)−b = kx，约去分母 x 时务必保留系数 k。",
        examTrap: "误把 √(2x+4)−2 平方差写成 x，漏掉系数 2。",
        moduleId: "mod-lf3-radical",
        subject: "math_lf3",
        problemId: "lf3_rad_0",
      },
    ],
    edges: [
      { id: "me-1", from: "m-root", to: "m-lf1", relation: "0/0 多项式" },
      { id: "me-2", from: "m-root", to: "m-lf2", relation: "先验未定式" },
      { id: "me-3", from: "m-root", to: "m-lf3", relation: "含根号差" },
      { id: "me-4", from: "m-lf1", to: "m-trap-sign", relation: "防错回乘" },
      { id: "me-5", from: "m-lf2", to: "m-trap-dom", relation: "每步重验型" },
      { id: "me-6", from: "m-lf3", to: "m-trap-coef", relation: "上下守恒" },
    ],
  },
  cs408: {
    nodes: [
      {
        id: "c-root",
        label: "408 系统轨迹",
        sublabel: "状态转移建模",
        x: 92,
        y: 195,
        cx: 92,
        cy: 195,
        tier: "root",
        mastery: "practiced",
        plainRule: "408 硬件与网络大题都看「初始态 → 触发事件 → 状态更新 → 下一拍结果」。",
        examTrap: "只背文字口诀不手推逐拍轨迹，很容易在初始空态或边界值翻车。",
        moduleId: "mod-408-tlb",
        subject: "cs408_pages",
        problemId: "cs408_pages_v1",
      },
      {
        id: "c-tlb",
        label: "快表 TLB 首访",
        sublabel: "空表必先 walk",
        x: 348,
        y: 102,
        cx: 348,
        cy: 102,
        tier: "branch",
        mastery: "practiced",
        plainRule: "页表已有映射但快表初始为空时，首次访存结果是 walk 并回填快表，二次访问才 hit。",
        examTrap: "把页表已映射误判为快表首次命中（hit）。",
        moduleId: "mod-408-tlb",
        subject: "cs408_pages",
        problemId: "cs408_pages_v1",
      },
      {
        id: "c-lru",
        label: "LRU 淘汰顺序",
        sublabel: "命中会刷新新鲜度",
        x: 616,
        y: 102,
        cx: 616,
        cy: 102,
        tier: "trap",
        mastery: "unseen",
        plainRule: "每次命中都会把对应页表项移到最近使用端，满容量时踢掉最久未被触碰的那一项。",
        examTrap: "把 LRU 错当成先进先出 FIFO，忽略中间 hit 对顺序的刷新。",
        moduleId: "mod-408-tlb",
        subject: "cs408_pages",
        problemId: "cs408_pages_v1",
      },
      {
        id: "c-dup",
        label: "3×DupACK 快恢复",
        sublabel: "cwnd = ssthresh + 3",
        x: 348,
        y: 282,
        cx: 348,
        cy: 282,
        tier: "branch",
        mastery: "unseen",
        plainRule: "连续 3 次重复 ACK 说明网络仍有包能到达，仅减半 ssthresh 并置 cwnd = ssthresh + 3。",
        examTrap: "把快恢复错当成超时，直接把 cwnd 打回 1。",
        moduleId: "mod-408-tcp",
        subject: "cs408_tcp",
        problemId: "cs408_tcp_0",
      },
      {
        id: "c-rto",
        label: "超时 RTO 慢启动",
        sublabel: "cwnd 归 1 重来",
        x: 616,
        y: 282,
        cx: 616,
        cy: 282,
        tier: "trap",
        mastery: "unseen",
        plainRule: "RTO 超时意味着严重拥塞：ssthresh = max(2, ⌊cwnd/2⌋)，cwnd 立刻归 1 进入慢启动。",
        examTrap: "把 RTO 后的 ssthresh 错用旧值，或者忘了 ⌊cwnd/2⌋ 向下取整。",
        moduleId: "mod-408-tcp",
        subject: "cs408_tcp",
        problemId: "cs408_tcp_0",
      },
    ],
    edges: [
      { id: "ce-1", from: "c-root", to: "c-tlb", relation: "虚存访存" },
      { id: "ce-2", from: "c-tlb", to: "c-lru", relation: "表满淘汰" },
      { id: "ce-3", from: "c-root", to: "c-dup", relation: "轻度丢包" },
      { id: "ce-4", from: "c-dup", to: "c-rto", relation: "对比重度拥塞" },
    ],
  },
};

export type StudioMindmapCanvasProps = {
  focusedCourse?: MapDeckId;
  masteryBySubject?: Readonly<Partial<Record<WorkbenchSubject, "solid" | "practiced">>>;
  onJumpToModule: (moduleId: string) => void;
  onLaunchPractice: (subject: WorkbenchSubject, problemId: string) => void;
  onSendToAgent: (prompt: string) => void;
  onSaveNote: (cue: string, body: string, sourceLabel: string) => void;
};

/**
 * Interactive SVG Mindmap ⇄ Causal Architecture Studio (V10.8 Crown Jewel elevated to V11 Ceramic Paper).
 * Supports drag-to-reposition nodes, zoom +/-, add custom node, connect causal edge, undo, live mastery sync, and 1-click drill/practice handoff.
 */
export function StudioMindmapCanvas({
  focusedCourse,
  masteryBySubject,
  onJumpToModule,
  onLaunchPractice,
  onSendToAgent,
  onSaveNote,
}: StudioMindmapCanvasProps) {
  const [deckId, setDeckId] = useState<MapDeckId>(focusedCourse ?? "math");
  const [layoutMode, setLayoutMode] = useState<MapLayoutMode>("causal");
  const [decks, setDecks] = useState<Record<MapDeckId, MapDeckState>>(() => ({
    math: INITIAL_DECKS.math,
    cs408: INITIAL_DECKS.cs408,
  }));
  const [undoStack, setUndoStack] = useState<Record<MapDeckId, MapDeckState[]>>({ math: [], cs408: [] });
  const [selectedId, setSelectedId] = useState<string>(focusedCourse === "cs408" ? "c-tlb" : "m-lf1");

  useEffect(() => {
    if (!focusedCourse) return;
    setDeckId(focusedCourse);
    setConnectMode(false);
    setConnectFromId(null);
    setSelectedId(focusedCourse === "cs408" ? "c-tlb" : "m-lf1");
  }, [focusedCourse]);
  const [zoom, setZoom] = useState(1);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [newNodeLabel, setNewNodeLabel] = useState("");
  const [addingNode, setAddingNode] = useState(false);
  const [editMenuOpen, setEditMenuOpen] = useState(false);
  const [inspectorMoreOpen, setInspectorMoreOpen] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    nodeId: string;
    startSvgX: number;
    startSvgY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw || raw.length > 120_000) return;
      const parsed = JSON.parse(raw) as Partial<Record<MapDeckId, MapDeckState>>;
      if (parsed.math?.nodes?.length && parsed.cs408?.nodes?.length) {
        setDecks({ math: parsed.math, cs408: parsed.cs408 });
      }
    } catch {
      // ignore corrupted storage
    }
  }, []);

  function persistDecks(next: Record<MapDeckId, MapDeckState>) {
    setDecks(next);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota
    }
  }

  function pushUndo(targetDeck: MapDeckId) {
    setUndoStack(prev => ({
      ...prev,
      [targetDeck]: [...prev[targetDeck].slice(-15), decks[targetDeck]],
    }));
  }

  const rawDeck = decks[deckId];
  const currentDeck = useMemo<MapDeckState>(() => {
    if (!masteryBySubject) return rawDeck;
    return {
      ...rawDeck,
      nodes: rawDeck.nodes.map(node => {
        const live = masteryBySubject[node.subject];
        if (!live) return node;
        // Solid ● always upgrades practiced/unseen; practiced ○ upgrades unseen (never downgrades earned ●!)
        const merged =
          node.mastery === "solid" || live === "solid"
            ? "solid"
            : "practiced";
        return merged === node.mastery ? node : { ...node, mastery: merged };
      }),
    };
  }, [rawDeck, masteryBySubject]);
  const selectedNode = useMemo(
    () => currentDeck.nodes.find(n => n.id === selectedId) ?? currentDeck.nodes[0]!,
    [currentDeck.nodes, selectedId],
  );

  function switchDeck(nextId: MapDeckId) {
    setDeckId(nextId);
    setConnectMode(false);
    setConnectFromId(null);
    setSelectedId(decks[nextId].nodes[0]?.id ?? "");
  }

  function getCoords(node: MindmapNode) {
    return layoutMode === "mindmap" ? { x: node.x, y: node.y } : { x: node.cx, y: node.cy };
  }

  function clientToSvg(clientX: number, clientY: number) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const vbW = 740 / zoom;
    const vbH = 390 / zoom;
    const vbX = (740 - vbW) / 2;
    const vbY = (390 - vbH) / 2;
    return {
      x: vbX + ((clientX - rect.left) / Math.max(1, rect.width)) * vbW,
      y: vbY + ((clientY - rect.top) / Math.max(1, rect.height)) * vbH,
    };
  }

  function handleNodePointerDown(e: ReactPointerEvent<SVGGElement>, node: MindmapNode) {
    if (connectMode) {
      e.stopPropagation();
      if (!connectFromId) {
        setConnectFromId(node.id);
        setSelectedId(node.id);
        return;
      }
      if (connectFromId !== node.id) {
        const exists = currentDeck.edges.some(ed => ed.from === connectFromId && ed.to === node.id);
        if (!exists) {
          pushUndo(deckId);
          const nextEdge: MindmapEdge = {
            id: `edge-${Date.now()}`,
            from: connectFromId,
            to: node.id,
            relation: "自建关联",
          };
          persistDecks({
            ...decks,
            [deckId]: { ...currentDeck, edges: [...currentDeck.edges, nextEdge] },
          });
        }
      }
      setConnectFromId(null);
      setConnectMode(false);
      setSelectedId(node.id);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = clientToSvg(e.clientX, e.clientY);
    const pos = getCoords(node);
    dragRef.current = {
      nodeId: node.id,
      startSvgX: pt.x,
      startSvgY: pt.y,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
    setSelectedId(node.id);
  }

  function handleNodePointerMove(e: ReactPointerEvent<SVGGElement>) {
    const d = dragRef.current;
    if (!d) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    const dx = pt.x - d.startSvgX;
    const dy = pt.y - d.startSvgY;
    if (!d.moved && Math.hypot(dx, dy) > 4) {
      d.moved = true;
      pushUndo(deckId);
    }
    if (!d.moved) return;
    const nx = Math.max(76, Math.min(664, Math.round(d.origX + dx)));
    const ny = Math.max(40, Math.min(350, Math.round(d.origY + dy)));
    setDecks(prev => ({
      ...prev,
      [deckId]: {
        ...prev[deckId],
        nodes: prev[deckId].nodes.map(n =>
          n.id === d.nodeId
            ? layoutMode === "mindmap"
              ? { ...n, x: nx, y: ny }
              : { ...n, cx: nx, cy: ny }
            : n,
        ),
      },
    }));
  }

  function handleNodePointerUp() {
    if (dragRef.current?.moved) {
      persistDecks(decks);
    }
    dragRef.current = null;
  }

  function handleAddNode() {
    const label = newNodeLabel.trim().slice(0, 14);
    if (!label) return;
    pushUndo(deckId);
    const anchor = selectedNode;
    const basePos = getCoords(anchor);
    const nx = Math.min(620, basePos.x + 110);
    const ny = Math.max(44, Math.min(336, basePos.y + 52));
    const id = `custom-node-${Date.now()}`;
    const created: MindmapNode = {
      id,
      label,
      sublabel: "我的自建节点",
      x: nx,
      y: ny,
      cx: nx,
      cy: ny,
      tier: "branch",
      mastery: "unseen",
      plainRule: `围绕「${label}」补充你自己的核心前提与易错提醒，也可直接送给 Agent 拆解反例。`,
      examTrap: "建议用一道换数字的新变式检验是否真正掌握。",
      moduleId: anchor.moduleId,
      subject: anchor.subject,
      problemId: anchor.problemId,
    };
    const nextEdge: MindmapEdge = {
      id: `edge-${Date.now()}`,
      from: anchor.id,
      to: id,
      relation: "自建延伸",
    };
    persistDecks({
      ...decks,
      [deckId]: {
        nodes: [...currentDeck.nodes, created],
        edges: [...currentDeck.edges, nextEdge],
      },
    });
    setSelectedId(id);
    setNewNodeLabel("");
    setAddingNode(false);
  }

  function handleUndo() {
    const stack = undoStack[deckId];
    if (stack.length === 0) return;
    const prevDeck = stack[stack.length - 1]!;
    setUndoStack(s => ({ ...s, [deckId]: s[deckId].slice(0, -1) }));
    persistDecks({ ...decks, [deckId]: prevDeck });
  }

  function handleReset() {
    pushUndo(deckId);
    persistDecks({ ...decks, [deckId]: INITIAL_DECKS[deckId] });
    setZoom(1);
    setSelectedId(INITIAL_DECKS[deckId].nodes[0]!.id);
  }

  const vbW = 740 / zoom;
  const vbH = 390 / zoom;
  const vbX = (740 - vbW) / 2;
  const vbY = (390 - vbH) / 2;

  return (
    <div data-testid="studio-mindmap-canvas" className="space-y-4">
      {/* Quiet V10.8 Mindmap Header — hides duplicate course tabs when locked by Plane B Topbar, collapses edit tools */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-2">
          {!focusedCourse ? (
            <div role="group" aria-label="知识脉络学科" className="studio-v11-lens inline-flex gap-1 rounded-[9px] p-0.5">
              {(
                [
                  { id: "math", label: "高数 · 极限脉络" },
                  { id: "cs408", label: "408 · 虚存与拥塞" },
                ] as const
              ).map(d => (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={deckId === d.id}
                  onClick={() => switchDeck(d.id)}
                  className={`min-h-8 whitespace-nowrap rounded-[7px] px-2.5 text-cap font-medium transition-colors sm:px-3 sm:text-ui ${
                    deckId === d.id ? "studio-v11-lens-active text-text" : "text-text-2 hover:text-text"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-serif text-[18px] font-semibold text-text">
              {deckId === "cs408" ? "虚存页表与拥塞控制 · 因果架构" : "函数极限求值 · 因果架构"}
            </span>
          )}
        </div>

        <div className="relative flex items-center gap-1.5">
          <button
            type="button"
            aria-expanded={editMenuOpen}
            onClick={() => setEditMenuOpen(v => !v)}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-cap font-medium ${
              editMenuOpen || connectMode || addingNode
                ? "bg-studio-pine-soft text-studio-pine"
                : "studio-v11-keycap text-text-2 hover:text-text"
            }`}
          >
            <Plus size={13} aria-hidden="true" />
            <span>{connectMode ? (connectFromId ? "点目标连线" : "点起点连线") : "视图与编辑"}</span>
          </button>

          {editMenuOpen ? (
            <div className="studio-v11-float absolute right-0 top-[calc(100%+6px)] z-30 flex flex-wrap items-center gap-1.5 rounded-panel p-2">
              <button
                type="button"
                onClick={() => {
                  setLayoutMode(m => (m === "causal" ? "mindmap" : "causal"));
                  setEditMenuOpen(false);
                }}
                className="hidden min-h-8 items-center gap-1 whitespace-nowrap rounded-md bg-studio-well px-2.5 text-cap font-medium text-text hover:bg-studio-pine-soft hover:text-studio-pine sm:inline-flex"
              >
                {layoutMode === "causal" ? (
                  <>
                    <GitBranch size={13} aria-hidden="true" />
                    <span>切到思维导图</span>
                  </>
                ) : (
                  <>
                    <Network size={13} aria-hidden="true" />
                    <span>切回因果架构</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingNode(v => !v);
                  setEditMenuOpen(false);
                }}
                className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-md bg-studio-well px-2.5 text-cap font-medium text-text hover:bg-studio-pine-soft hover:text-studio-pine"
              >
                <Plus size={13} aria-hidden="true" />
                <span>新增节点</span>
              </button>
              <button
                type="button"
                aria-pressed={connectMode}
                onClick={() => {
                  setConnectMode(v => !v);
                  setConnectFromId(null);
                  setEditMenuOpen(false);
                }}
                className="hidden min-h-8 items-center gap-1 whitespace-nowrap rounded-md bg-studio-well px-2.5 text-cap font-medium text-text hover:bg-studio-pine-soft hover:text-studio-pine sm:inline-flex"
              >
                <Link2 size={13} aria-hidden="true" />
                <span>{connectMode ? "退出连线" : "节点连线"}</span>
              </button>
              <button
                type="button"
                aria-label="放大脉络图"
                onClick={() => setZoom(z => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
                className="hidden min-h-8 min-w-8 items-center justify-center rounded-md bg-studio-well text-text hover:bg-studio-pine-soft sm:inline-flex"
              >
                <ZoomIn size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="缩小脉络图"
                onClick={() => setZoom(z => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                className="hidden min-h-8 min-w-8 items-center justify-center rounded-md bg-studio-well text-text hover:bg-studio-pine-soft sm:inline-flex"
              >
                <ZoomOut size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="撤销上一步图谱编辑"
                disabled={undoStack[deckId].length === 0}
                onClick={handleUndo}
                className="hidden min-h-8 min-w-8 items-center justify-center rounded-md bg-studio-well text-text hover:bg-studio-pine-soft disabled:opacity-40 sm:inline-flex"
              >
                <Undo2 size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="恢复默认脉络布局"
                onClick={() => {
                  handleReset();
                  setEditMenuOpen(false);
                }}
                className="hidden min-h-8 min-w-8 items-center justify-center rounded-md bg-studio-well text-text hover:bg-studio-pine-soft sm:inline-flex"
              >
                <RotateCcw size={13} aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {addingNode ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-studio-pine-border bg-studio-pine-soft/45 px-3.5 py-2.5">
          <input
            type="text"
            value={newNodeLabel}
            onChange={e => setNewNodeLabel(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddNode();
              }
            }}
            placeholder={`从「${selectedNode.label}」延伸一个新节点名称…`}
            aria-label="新节点名称"
            className="min-h-9 flex-1 rounded-md border border-line-strong bg-surface px-3 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
          <button
            type="button"
            onClick={handleAddNode}
            disabled={!newNodeLabel.trim()}
            className="min-h-9 rounded-md border border-studio-pine bg-studio-pine px-3.5 text-ui font-medium text-studio-on-pine disabled:opacity-45"
          >
            添加到画布
          </button>
        </div>
      ) : null}

      {/* Main SVG Interactive Canvas (UI v3 Desk-Mat × V10.8 Kyoto Dot Canvas) + Glass Inspector */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_324px]">
        <div className="desk-mat">
        <div className="studio-v11-sheet rounded-[17px] p-3.5 sm:studio-v11-dot-grid sm:overflow-hidden sm:p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1.5 text-cap text-text-2">
            <span className="sm:hidden">点选任意节点就地展开前提、陷阱与练习入口</span>
            <span className="hidden sm:inline">拖拽节点调布局 · ● 独立做对 · ○ 练过 · 赭脊为考场高频陷阱</span>
            <span className="hidden font-mono tabular-nums text-text-2 sm:inline">缩放 {Math.round(zoom * 100)}%</span>
          </div>

          {/* Mobile (< 640px) Native Accordion Causal Node Tree (zero button bloat, crisp thumb ergonomics!) */}
          <div className="space-y-2 pb-2 sm:hidden" aria-label="移动端知识脉络列表">
            {currentDeck.nodes.map(node => {
              const isSelected = node.id === selectedNode.id;
              const incoming = currentDeck.edges.find(ed => ed.to === node.id);
              return (
                <details
                  key={`mob-${node.id}`}
                  open={isSelected}
                  onToggle={e => {
                    if (e.currentTarget.open && selectedId !== node.id) {
                      setSelectedId(node.id);
                    }
                  }}
                  className={`rounded-ctl border transition-colors ${
                    isSelected
                      ? "border-studio-pine bg-studio-pine-soft/45 shadow-card"
                      : node.tier === "trap"
                        ? "border-ocr-uncertain/60 bg-surface"
                        : "border-line bg-surface"
                  }`}
                >
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={`inline-block size-2.5 shrink-0 rounded-pill border ${
                            node.mastery === "solid"
                              ? "border-verified bg-verified"
                              : node.mastery === "practiced"
                                ? "border-verified bg-surface"
                                : "border-text-3 bg-studio-well"
                          }`}
                        />
                        <span className="text-ui-lg font-semibold text-text">{node.label}</span>
                        {incoming ? (
                          <span className="rounded-pill bg-surface px-2 py-0.5 text-[11px] font-medium text-text-2">
                            {incoming.relation}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-cap text-text-2">{node.sublabel}</p>
                    </div>
                    <span aria-hidden="true" className="shrink-0 text-ui font-semibold text-studio-pine">
                      {isSelected ? "收起 ▴" : "展开 ▾"}
                    </span>
                  </summary>

                  {isSelected ? (
                    <div className="space-y-2.5 border-t border-studio-pine-border bg-surface px-3.5 py-3">
                      <p className="font-serif text-ui-lg leading-relaxed text-text">{node.plainRule}</p>
                      <p className="rounded-md border border-dashed border-ocr-uncertain bg-ocr-uncertain-soft/75 px-2.5 py-2 text-cap leading-relaxed text-text">
                        <strong className="font-semibold text-ocr-uncertain">考场陷阱：</strong>
                        {node.examTrap}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => onLaunchPractice(node.subject, node.problemId)}
                          className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md bg-studio-pine px-3 text-ui font-medium text-studio-on-pine"
                        >
                          <span>测一道真题变式</span>
                          <ArrowRight size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpToModule(node.moduleId)}
                          className="inline-flex min-h-10 items-center justify-center gap-1 rounded-md border border-line-strong bg-studio-panel px-3 text-cap font-medium text-text"
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          <span>精读</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </details>
              );
            })}
          </div>

          {/* Desktop / Tablet Interactive Draggable & Zoomable SVG Canvas */}
          <svg
            ref={svgRef}
            viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
            role="img"
            aria-label="互动知识脉络图与因果架构画布"
            className="hidden h-[388px] w-full select-none rounded-[12px] bg-transparent sm:block"
          >
            <defs>
              <marker id="v11-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--color-studio-pine)" />
              </marker>
              <filter id="v16-node-shadow" x="-10%" y="-14%" width="120%" height="136%">
                <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="currentColor" floodOpacity="0.09" />
              </filter>
            </defs>

            {/* Edges with Smooth Kyoto Bezier Curves & Pill Halos */}
            {currentDeck.edges.map(edge => {
              const fromNode = currentDeck.nodes.find(n => n.id === edge.from);
              const toNode = currentDeck.nodes.find(n => n.id === edge.to);
              if (!fromNode || !toNode) return null;
              const a = getCoords(fromNode);
              const b = getCoords(toNode);
              const x1 = a.x + 72;
              const y1 = a.y;
              const x2 = b.x - 75;
              const y2 = b.y;
              const midX = (x1 + x2) / 2;
              const pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
              const labelX = (x1 + x2) / 2;
              const labelY = (y1 + y2) / 2;
              const pillW = Math.max(58, edge.relation.length * 11 + 18);
              const isHighlighted = edge.from === selectedNode.id || edge.to === selectedNode.id;
              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={isHighlighted ? "var(--color-studio-pine)" : "var(--color-line-strong)"}
                    strokeWidth={isHighlighted ? 2 : 1.35}
                    strokeOpacity={isHighlighted ? 0.92 : 0.65}
                    markerEnd={layoutMode === "causal" ? "url(#v11-arrow)" : undefined}
                  />
                  {layoutMode === "causal" ? (
                    <g>
                      <rect
                        x={labelX - pillW / 2}
                        y={labelY - 10}
                        width={pillW}
                        height={20}
                        rx={10}
                        fill="var(--color-surface)"
                        stroke={isHighlighted ? "var(--color-studio-pine-border)" : "var(--color-line)"}
                        strokeWidth={1}
                      />
                      <text
                        x={labelX}
                        y={labelY + 3.5}
                        textAnchor="middle"
                        fill={isHighlighted ? "var(--color-studio-pine)" : "var(--color-text-2)"}
                        fontSize="10.5"
                        fontWeight={isHighlighted ? "600" : "500"}
                      >
                        {edge.relation}
                      </text>
                    </g>
                  ) : null}
                </g>
              );
            })}

            {/* Draggable V10.8 4-Archetype Kyoto Spine Nodes (rounded 12px + soft shadow + 3px semantic left spine) */}
            {currentDeck.nodes.map(node => {
              const pos = getCoords(node);
              const isSelected = node.id === selectedNode.id;
              const isConnectSrc = connectFromId === node.id;
              const fill =
                isSelected || isConnectSrc
                  ? "var(--color-studio-pine-soft)"
                  : "var(--color-surface)";
              const stroke =
                isSelected || isConnectSrc
                  ? "var(--color-studio-pine)"
                  : "var(--color-line)";
              const spineFill =
                isSelected || isConnectSrc || node.tier === "root"
                  ? "var(--color-studio-pine)"
                  : node.tier === "trap"
                    ? "var(--color-ocr-uncertain)"
                    : "var(--color-line-strong)";
              const dotFill =
                node.mastery === "solid"
                  ? "var(--color-verified)"
                  : node.mastery === "practiced"
                    ? "var(--color-surface)"
                    : "var(--color-studio-well)";
              return (
                <g
                  key={node.id}
                  data-testid={`mindmap-node-${node.id}`}
                  transform={`translate(${pos.x - 72}, ${pos.y - 28})`}
                  onPointerDown={e => handleNodePointerDown(e, node)}
                  onPointerMove={handleNodePointerMove}
                  onPointerUp={handleNodePointerUp}
                  onPointerCancel={handleNodePointerUp}
                  className="cursor-grab touch-none active:cursor-grabbing"
                >
                  <rect
                    width={144}
                    height={56}
                    rx={12}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={isSelected || isConnectSrc ? 1.5 : 1}
                    filter="url(#v16-node-shadow)"
                  />
                  <rect
                    x={3}
                    y={10}
                    width={3}
                    height={36}
                    rx={1.5}
                    fill={spineFill}
                  />
                  <circle
                    cx={18}
                    cy={19}
                    r={3.8}
                    fill={dotFill}
                    stroke={node.mastery === "unseen" ? "var(--color-text-3)" : "var(--color-verified)"}
                    strokeWidth={1.4}
                  />
                  <text x={28} y={23} fill="var(--color-text)" fontSize="12.5" fontWeight="600">
                    {node.label}
                  </text>
                  <text x={15} y={42} fill="var(--color-text-2)" fontSize="10.5">
                    {node.sublabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        </div>

        {/* Selected Node Inspector (UI v3 Frosted Glass Sheet — zero heavy box border!) */}
        <aside
          data-testid="mindmap-node-inspector"
          aria-label="当前脉络节点详情"
          className="studio-v11-sheet hidden space-y-3.5 rounded-panel p-5 sm:block"
        >
          <div className="flex items-start justify-between gap-2 border-b border-line pb-3">
            <div>
              <span className="text-cap font-medium text-studio-pine">
                {selectedNode.tier === "trap" ? "高频防错节点" : selectedNode.tier === "root" ? "核心主干" : "关键分支"}
              </span>
              <h3 className="mt-0.5 font-serif text-[19px] font-semibold text-text">{selectedNode.label}</h3>
            </div>
            <span className="rounded-pill bg-studio-well px-2.5 py-0.5 text-cap font-medium text-text-2">
              {selectedNode.mastery === "solid" ? "● 独立做对" : selectedNode.mastery === "practiced" ? "○ 练过" : "未实测"}
            </span>
          </div>

          <div className="space-y-3 text-ui-lg">
            <div>
              <p className="text-cap font-semibold text-text-3">成立前提与直觉</p>
              <p className="mt-1 font-serif text-read leading-relaxed text-text">{selectedNode.plainRule}</p>
            </div>
            <div className="border-l-2 border-l-ocr-uncertain pl-3.5 py-0.5">
              <p className="text-cap font-semibold text-ocr-uncertain">考场失分陷阱</p>
              <p className="mt-0.5 text-ui leading-relaxed text-text-2">{selectedNode.examTrap}</p>
            </div>
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            <button
              type="button"
              onClick={() => onLaunchPractice(selectedNode.subject, selectedNode.problemId)}
              className="keycap-ink inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-pill px-4 text-ui font-medium"
            >
              <span>去做题台测一道真题变式</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
            <details
              open={inspectorMoreOpen}
              onToggle={e => setInspectorMoreOpen(e.currentTarget.open)}
              className="text-cap text-text-2"
            >
              <summary className="cursor-pointer list-none rounded-pill px-2.5 py-1.5 text-center font-medium text-text-2 hover:bg-studio-well hover:text-text [&::-webkit-details-marker]:hidden">
                回精读讲义 / 问 Agent / 收进笔记 ▾
              </summary>
              {inspectorMoreOpen ? (
                <div className="mt-1.5 grid gap-1.5">
                  <button
                    type="button"
                    onClick={() => onJumpToModule(selectedNode.moduleId)}
                    className="studio-v11-keycap inline-flex min-h-8 items-center justify-center gap-1 rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine"
                  >
                    <BookOpen size={12} aria-hidden="true" />
                    <span>回精读讲义</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSendToAgent(
                        `结合脉络节点「${selectedNode.label}」，请帮我深入拆解为什么「${selectedNode.examTrap}」会发生，并出一道辨析提问。`,
                      )
                    }
                    className="studio-v11-keycap inline-flex min-h-8 items-center justify-center gap-1 rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine"
                  >
                    <MessageSquare size={12} aria-hidden="true" />
                    <span>问 Agent 拆反例</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSaveNote(
                        selectedNode.label,
                        `${selectedNode.plainRule} 陷阱提醒：${selectedNode.examTrap}`,
                        "专门学习 · 知识脉络",
                      )
                    }
                    className="studio-v11-keycap inline-flex min-h-8 items-center justify-center gap-1 rounded-pill px-3 text-cap font-medium text-text-2 hover:text-text"
                  >
                    <BookmarkPlus size={12} aria-hidden="true" />
                    <span>收进双墨笔记</span>
                  </button>
                </div>
              ) : null}
            </details>
          </div>
        </aside>
      </div>
    </div>
  );
}
