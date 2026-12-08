"use client";

import { TransitionLink } from "../../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookmarkPlus,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileText,
  HelpCircle,
  Highlighter,
  Layers,
  PenLine,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  CONTINUUM_MASTERY_LABELS,
  CONTINUUM_NODE_KIND_LABELS,
  type ContinuumActivitySummary,
  type ContinuumCourseAssembly,
  type ContinuumDogEar,
  type ContinuumHighlight,
  type ContinuumMasteryState,
  type ContinuumNodeSummary,
  type ContinuumOpenQuestion,
  type ContinuumScale,
  type ContinuumWorkspaceStatePatch,
} from "../types";
import type { FetchLike } from "../client";
import {
  extractWikiLinks,
  listNoteCommands,
  matchNoteCommands,
  type NoteSlashCommand,
} from "../extensions/note-commands";
import { InteractiveMathLabHost } from "../widgets/interactive-math-labs";
import { ResistanceZipperCard } from "./resistance-zipper-card";
import { VellumMathProse } from "./vellum-math-prose";

export type CompanionAskContext = {
  activityId?: string | null;
  attemptId?: string | null;
  ensureAttempt?: () => Promise<string | null>;
};

export type ScaleThreeFourStudyProps = {
  course: ContinuumCourseAssembly | null;
  scale: 3 | 4;
  selectedNodeId: string | null;
  saveStatus: "idle" | "saving" | "saved" | "error";
  fetcher?: FetchLike;
  onFocusNode: (nodeId: string, scale: ContinuumScale) => void;
  onOpenSource?: (sourceId: string) => void;
  onPatchState: (patch: ContinuumWorkspaceStatePatch) => Promise<void>;
  onAskCompanion: (prompt: string, context?: CompanionAskContext) => void;
};

type InlineCopilotTab = "socratic" | "bridge" | "counter";

const MASTERY_STYLE: Record<ContinuumMasteryState, { dot: string; text: string }> = {
  solid: { dot: "bg-vellum-jade", text: "text-vellum-jade" },
  usable: { dot: "bg-vellum-pine", text: "text-vellum-pine" },
  weak: { dot: "bg-vellum-ochre", text: "text-vellum-ochre" },
  untested: { dot: "bg-vellum-hairline-strong", text: "text-vellum-ink-3" },
};

function makeLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function matchActivitiesForNode(
  node: ContinuumNodeSummary,
  activities: ContinuumActivitySummary[],
  index: number,
): ContinuumActivitySummary[] {
  const normalizedLabel = node.label.trim().toLowerCase();
  const matched = activities.filter((act) => {
    const skill = act.skillLabel?.trim().toLowerCase() ?? "";
    const title = act.title.trim().toLowerCase();
    return (
      (skill.length > 0 && (skill === normalizedLabel || normalizedLabel.includes(skill) || skill.includes(normalizedLabel))) ||
      (normalizedLabel.length >= 2 && title.includes(normalizedLabel))
    );
  });
  if (matched.length > 0) return matched;
  if (index === 0 && activities.length > 0) return [activities[0]!];
  return [];
}

function buildInlineCopilotGuidance(
  node: ContinuumNodeSummary,
  tab: InlineCopilotTab,
): { heading: string; body: string; insightSeed: string } {
  if (tab === "socratic") {
    return {
      heading: `先不看答案，问自己一个核心问题`,
      body: `关于「${node.label}」：如果考题里把前提条件改动一处（例如去掉边界、改变区间开闭或出现重根），结论的哪一步会最先失效？`,
      insightSeed: `[追问自检 · ${node.label}] 核查核心前提与边界条件是否全部满足。`,
    };
  }
  if (tab === "bridge") {
    const prereqHint =
      node.prerequisiteIds.length > 0
        ? `它直接建立在 ${node.prerequisiteIds.length} 个前置概念之上，建议顺着前置链路逐行补齐跳步。`
        : "建议按「确认前提/定义域 → 执行主变换 → 回代或求导验算」三步补齐推导链。";
    return {
      heading: "补全中间推导跳步",
      body: `梳理「${node.label}」的完整推导链：${prereqHint}`,
      insightSeed: `[推导补桥 · ${node.label}] ${prereqHint}`,
    };
  }
  return {
    heading: "看一个典型边界反例",
    body: `检验「${node.label}」时，刻意构造一个「满足局部直觉但违背严格前提」的边界例子（如端点未验、非零/绝对值遗漏、逐点与一致混淆），避免考场惯性失分。`,
    insightSeed: `[边界反例 · ${node.label}] 必须显式检验端点/非零/符号约束，防止惯性套公式。`,
  };
}

/**
 * Kyoto Vellum Borderless Editorial Book Stream (Scale 3 Outline ⇄ Scale 4 Deep Study).
 * - Continuous calm paper stream without heavy CRUD card boxes.
 * - Independent per-node expand/collapse so the learner freely arranges depth in place.
 * - Quiet hover actions, KaTeX math prose, interactive subject labs, inline `✦ 共笔`,
 *   seamless `/slash` + `[[wikilink]]` notes, and latched Resistance Zipper.
 */
export function ScaleThreeFourStudy({
  course,
  scale,
  selectedNodeId,
  saveStatus,
  fetcher,
  onFocusNode,
  onOpenSource,
  onPatchState,
  onAskCompanion,
}: ScaleThreeFourStudyProps) {
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  const [editingNoteByNode, setEditingNoteByNode] = useState<Record<string, boolean>>({});
  const [copilotByNode, setCopilotByNode] = useState<
    Record<string, { open: boolean; tab: InlineCopilotTab }>
  >({});
  const [expandedEvidenceByNode, setExpandedEvidenceByNode] = useState<Record<string, boolean>>({});
  const [questionDraftByNode, setQuestionDraftByNode] = useState<Record<string, string>>({});
  const [openQuestionFormNode, setOpenQuestionFormNode] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [slashQueryByNode, setSlashQueryByNode] = useState<Record<string, string | null>>({});
  const debounceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const courseId = course?.course.id ?? null;
  const persistedNotesByNode = course?.state.notesByNode;

  useEffect(() => {
    setDraftNotes(persistedNotesByNode ?? {});
    setExpandedNodes({});
    setEditingNoteByNode({});
    setCopilotByNode({});
    setOpenQuestionFormNode(null);
    const timers = debounceTimersRef.current;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }, [courseId]);

  // Sync newly saved notes from outside (e.g. GlobalSelectionDock "存入本节手记") without clobbering active typing
  useEffect(() => {
    if (!persistedNotesByNode) return;
    setDraftNotes((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [nid, val] of Object.entries(persistedNotesByNode)) {
        if (!editingNoteByNode[nid] && next[nid] !== val) {
          next[nid] = val;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [editingNoteByNode, persistedNotesByNode]);

  useEffect(() => {
    const timers = debounceTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const nodes = useMemo(() => course?.knowledge.nodes ?? [], [course]);
  const activeNode = useMemo(() => {
    if (!nodes.length) return null;
    if (selectedNodeId) {
      const exact = nodes.find((n) => n.id === selectedNodeId);
      if (exact) return exact;
    }
    return nodes[0]!;
  }, [nodes, selectedNodeId]);

  const nodeLabelById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node.label])),
    [nodes],
  );
  const nodeIdByLabel = useMemo(
    () => new Map(nodes.map((node) => [node.label.trim().toLowerCase(), node.id])),
    [nodes],
  );

  const flushNoteSave = useCallback(
    (nodeId: string, nextValue: string) => {
      if (!course) return;
      const existing = debounceTimersRef.current.get(nodeId);
      if (existing) {
        clearTimeout(existing);
        debounceTimersRef.current.delete(nodeId);
      }
      void onPatchState({ notesByNode: { [nodeId]: nextValue } });
    },
    [course, onPatchState],
  );

  const handleNoteChange = useCallback(
    (nodeId: string, nextValue: string) => {
      setDraftNotes((prev) => ({ ...prev, [nodeId]: nextValue }));
      const slashMatch = nextValue.match(/(?:^|\s)(\/[^\s]{0,16})$/);
      setSlashQueryByNode((prev) => ({
        ...prev,
        [nodeId]: slashMatch ? slashMatch[1]! : null,
      }));
      const existing = debounceTimersRef.current.get(nodeId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        debounceTimersRef.current.delete(nodeId);
        if (!course) return;
        void onPatchState({ notesByNode: { [nodeId]: nextValue } });
      }, 450);
      debounceTimersRef.current.set(nodeId, timer);
    },
    [course, onPatchState],
  );

  const appendInsightToNote = useCallback(
    (nodeId: string, line: string) => {
      const cur = (draftNotes[nodeId] ?? course?.state.notesByNode[nodeId] ?? "").trimEnd();
      const next = cur ? `${cur}\n${line}` : line;
      setDraftNotes((prev) => ({ ...prev, [nodeId]: next }));
      flushNoteSave(nodeId, next);
    },
    [course, draftNotes, flushNoteSave],
  );

  const insertSlashCommand = useCallback(
    (nodeId: string, command: NoteSlashCommand) => {
      const cur = draftNotes[nodeId] ?? course?.state.notesByNode[nodeId] ?? "";
      const stripped = cur.replace(/(?:^|\s)\/[^\s]{0,16}$/, "");
      const next = `${stripped}${command.insertText}`;
      setDraftNotes((prev) => ({ ...prev, [nodeId]: next }));
      setSlashQueryByNode((prev) => ({ ...prev, [nodeId]: null }));
      flushNoteSave(nodeId, next);
    },
    [course, draftNotes, flushNoteSave],
  );

  const removeHighlight = useCallback(
    (highlightId: string) => {
      if (!course) return;
      const next = course.state.highlights.filter((item) => item.id !== highlightId);
      void onPatchState({ highlights: next });
    },
    [course, onPatchState],
  );

  const addOpenQuestion = useCallback(
    (nodeId: string, text: string, quote?: string) => {
      if (!course) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      const entry: ContinuumOpenQuestion = {
        id: makeLocalId("oq"),
        nodeId,
        text: trimmed.slice(0, 2000),
        ...(quote ? { quote: quote.slice(0, 1000) } : {}),
        resolved: false,
        createdAt: new Date().toISOString(),
      };
      const next = [...course.state.openQuestions, entry].slice(-100);
      void onPatchState({ openQuestions: next });
    },
    [course, onPatchState],
  );

  const toggleQuestionResolved = useCallback(
    (questionId: string) => {
      if (!course) return;
      const next = course.state.openQuestions.map((item) =>
        item.id === questionId ? { ...item, resolved: !item.resolved } : item,
      );
      void onPatchState({ openQuestions: next });
    },
    [course, onPatchState],
  );

  const removeQuestion = useCallback(
    (questionId: string) => {
      if (!course) return;
      const next = course.state.openQuestions.filter((item) => item.id !== questionId);
      void onPatchState({ openQuestions: next });
    },
    [course, onPatchState],
  );

  const pinDogEar = useCallback(
    (node: ContinuumNodeSummary, excerpt?: string) => {
      if (!course) return;
      const entry: ContinuumDogEar = {
        id: makeLocalId("de"),
        label: node.label.slice(0, 120),
        scale,
        nodeId: node.id,
        sourceId: null,
        ...(excerpt ? { excerpt: excerpt.slice(0, 400) } : {}),
        createdAt: new Date().toISOString(),
      };
      const next = [...course.state.dogEars, entry].slice(-40);
      void onPatchState({ dogEars: next });
    },
    [course, onPatchState, scale],
  );

  const jumpToNodeCard = useCallback(
    (targetNodeId: string, expandTarget: boolean) => {
      if (expandTarget) {
        setExpandedNodes((prev) => ({ ...prev, [targetNodeId]: true }));
      }
      onFocusNode(targetNodeId, expandTarget ? 4 : scale);
      if (typeof document !== "undefined") {
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>(`[data-node-card="${targetNodeId}"]`);
          el?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    },
    [onFocusNode, scale],
  );

  if (!course) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16 text-center md:px-12">
        <Layers className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
        <h2 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
          请先在顶栏或全景书桌选择课程
        </h2>
        <p className="mt-1.5 text-sm text-vellum-ink-2">
          进入课程后，可以在同一张暖纸书页上自由展开任意概念、运行交互实验并随文共笔。
        </p>
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16 md:px-12">
        <section className="border-y border-dashed border-vellum-hairline-strong py-10 text-center">
          <BookOpenCheck className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
            「{course.course.title}」还没有知识节点
          </h2>
          <p className="mt-1.5 text-sm text-vellum-ink-2">
            上传讲义并完成整理后，这里会自动铺展成连续可读的章节骨架与精学书页。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2.5">
            <TransitionLink
              href="/opening/library/new"
              className="rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
            >
              上传讲义原材
            </TransitionLink>
            <TransitionLink
              href={`/opening/courses/${course.course.id}`}
              className="rounded-lg border border-vellum-hairline bg-vellum-paper px-4 py-2 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover"
            >
              查看课程页
            </TransitionLink>
          </div>
        </section>
      </div>
    );
  }

  const allExpanded = nodes.every((n) => expandedNodes[n.id] || (scale === 4 && n.id === activeNode?.id));

  return (
    <div className="relative mx-auto flex max-w-[1040px] gap-10 px-6 py-8 pb-32 md:px-12">
      {/* Quiet Editorial Reading Spine */}
      <nav
        aria-label="概念导航脊柱"
        className="sticky top-6 hidden h-fit max-h-[calc(100dvh-7rem)] w-48 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-vellum-hairline-faint pr-4 vellum-scroll xl:flex"
      >
        <div className="mb-2 flex items-center justify-between text-[11px] font-medium tracking-wider text-vellum-ink-3">
          <span>{scale === 3 ? "书页目录" : "精学脊柱"}</span>
          <button
            type="button"
            onClick={() => {
              if (allExpanded) {
                setExpandedNodes({});
              } else {
                setExpandedNodes(Object.fromEntries(nodes.map((n) => [n.id, true])));
              }
            }}
            className="text-[10.5px] text-vellum-pine hover:underline"
          >
            {allExpanded ? "全收起" : "全展开"}
          </button>
        </div>
        {nodes.map((node) => {
          const isCurrent = node.id === activeNode?.id;
          const isChapter = node.kind === "chapter";
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => jumpToNodeCard(node.id, scale === 4)}
              className={`flex items-center gap-2 rounded-md py-1.5 text-left text-xs transition ${
                isChapter ? "mt-2 px-1.5 font-semibold" : "pl-3.5 pr-1.5"
              } ${
                isCurrent
                  ? "bg-vellum-pine-wash/80 font-medium text-vellum-pine"
                  : "text-vellum-ink-2 hover:bg-vellum-hover/50 hover:text-vellum-ink-1"
              }`}
            >
              <span
                className={`size-1.5 shrink-0 rounded-full ${MASTERY_STYLE[node.masteryState].dot}`}
                aria-hidden="true"
              />
              <span className="truncate">{node.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Main Borderless Kyoto Vellum Book Column */}
      <div className="min-w-0 flex-1 max-w-[720px]">
        <header className="border-b border-vellum-hairline pb-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-vellum-ink-3">
            <span className="tracking-wide">
              {course.course.title} · {scale === 3 ? "知识骨架流" : "深水精学纸面"}
            </span>
            <div className="flex items-center gap-3 tabular-nums">
              <span>{nodes.length} 个概念 · {course.activities.length} 项练习</span>
              <span aria-live="polite" className="text-vellum-pine">
                {saveStatus === "saving"
                  ? "同步中…"
                  : saveStatus === "saved"
                    ? "已自动云端保存"
                    : saveStatus === "error"
                      ? "同步失败"
                      : ""}
              </span>
            </div>
          </div>
          <h1 className="mt-2 font-serif text-[26px] font-semibold leading-tight tracking-tight text-vellum-ink-1">
            {scale === 4 && activeNode ? activeNode.label : course.course.title}
          </h1>
          <p className="mt-1.5 text-xs text-vellum-ink-3">
            点击任意概念的「▸ 展开推演」原地展开精学与动手实验；任意位置划词即可高亮或呼出独立深解卡。
          </p>
        </header>

        {/* Continuous Borderless Editorial Entries */}
        <div className="divide-y divide-vellum-hairline-faint">
          {nodes.map((node, nodeIdx) => {
            const isSelected = node.id === activeNode?.id;
            const isDeepExpanded =
              expandedNodes[node.id] !== undefined
                ? Boolean(expandedNodes[node.id])
                : scale === 4 && isSelected;
            const mastery = MASTERY_STYLE[node.masteryState];
            const kindLabel = CONTINUUM_NODE_KIND_LABELS[node.kind] ?? "知识点";
            const evidenceOpen = Boolean(expandedEvidenceByNode[node.id]);
            const nodeHighlights = course.state.highlights.filter((h) => h.nodeId === node.id);
            const nodeQuestions = course.state.openQuestions.filter((q) => q.nodeId === node.id);
            const noteValue = draftNotes[node.id] ?? course.state.notesByNode[node.id] ?? "";
            const isEditingNote = Boolean(editingNoteByNode[node.id]);
            const copilot = copilotByNode[node.id] ?? { open: false, tab: "socratic" as const };
            const firstCitation = node.evidenceSnippets?.[0] ?? null;
            const wikiLinks = extractWikiLinks(noteValue);
            const slashQuery = slashQueryByNode[node.id] ?? null;
            const matchingSlash = slashQuery ? matchNoteCommands(slashQuery) : [];
            const nodeActivities = isDeepExpanded
              ? matchActivitiesForNode(node, course.activities, nodeIdx)
              : [];

            return (
              <article
                key={node.id}
                data-node-card={node.id}
                data-node-label={node.label}
                className={`group relative py-7 transition-colors ${
                  isSelected ? "scroll-mt-6" : ""
                }`}
              >
                {/* Delicate Left Ink Hairline for Focused Concept */}
                {isSelected ? (
                  <span
                    aria-hidden="true"
                    className="absolute -left-4 top-7 bottom-7 hidden w-[2px] rounded-full bg-vellum-pine/70 md:block"
                  />
                ) : null}

                {/* Quiet Editorial Meta Row (secondary actions stay hushed until hover/focus) */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedEvidenceByNode((prev) => ({
                          ...prev,
                          [node.id]: !prev[node.id],
                        }))
                      }
                      aria-expanded={evidenceOpen}
                      className={`inline-flex items-center gap-1.5 font-medium transition hover:opacity-80 ${mastery.text}`}
                    >
                      <span className={`size-1.5 rounded-full ${mastery.dot}`} aria-hidden="true" />
                      <span>{CONTINUUM_MASTERY_LABELS[node.masteryState]}</span>
                    </button>
                    <span className="text-vellum-ink-4">·</span>
                    <span className="text-vellum-ink-3">{kindLabel}</span>
                    {firstCitation ? (
                      <>
                        <span className="text-vellum-ink-4">·</span>
                        <button
                          type="button"
                          onClick={() => onOpenSource?.(firstCitation.sourceId)}
                          className="inline-flex items-center gap-0.5 text-vellum-ink-3 transition hover:text-vellum-pine"
                        >
                          <FileText className="size-3" aria-hidden="true" />
                          <span className="max-w-44 truncate">
                            {firstCitation.sourceName}
                            {firstCitation.page ? ` P.${firstCitation.page}` : ""}
                          </span>
                          <ArrowUpRight className="size-3" aria-hidden="true" />
                        </button>
                      </>
                    ) : null}
                  </div>

                  {/* Quiet Hover Actions */}
                  <div className="flex items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 md:opacity-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNoteByNode((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
                    >
                      <PenLine className="size-3" aria-hidden="true" />
                      <span>{noteValue.trim() ? "编辑笔记" : "笔记"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenQuestionFormNode((prev) => (prev === node.id ? null : node.id))
                      }
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
                    >
                      <HelpCircle className="size-3" aria-hidden="true" />
                      <span>记疑</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => pinDogEar(node, node.description?.slice(0, 120))}
                      aria-label={`将「${node.label}」钉到右缘折耳`}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
                    >
                      <BookmarkPlus className="size-3" aria-hidden="true" />
                      <span>折耳</span>
                    </button>
                  </div>
                </div>

                {/* Layer 2 Evidence Breakdown (only when Mastery Chip clicked) */}
                {evidenceOpen ? (
                  <div className="mt-2.5 border-l-2 border-vellum-hairline-strong bg-vellum-recess/50 px-3.5 py-2 text-xs text-vellum-ink-2">
                    <div className="flex flex-wrap gap-3 tabular-nums text-vellum-ink-1">
                      <span>独立通过 {node.independentPassCount} 次</span>
                      <span>受助完成 {node.assistedPassCount} 次</span>
                      <span>累计记录 {node.totalObservations} 次</span>
                    </div>
                    {node.whyReasons.length > 0 ? (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {node.whyReasons.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                {/* Book Heading */}
                <h2 className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedNodes((prev) => ({ ...prev, [node.id]: !isDeepExpanded }));
                      onFocusNode(node.id, !isDeepExpanded ? 4 : scale);
                    }}
                    className={`text-left font-serif font-semibold leading-snug tracking-tight transition hover:text-vellum-pine ${
                      node.kind === "chapter" ? "text-[22px] text-vellum-ink-1" : "text-[19px] text-vellum-ink-1"
                    }`}
                  >
                    {node.label}
                  </button>
                </h2>

                {/* Prerequisite Pills */}
                {node.prerequisiteIds.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px] text-vellum-ink-3">
                    <span>先修：</span>
                    {node.prerequisiteIds.map((pid) => (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => jumpToNodeCard(pid, true)}
                        className="rounded-md bg-vellum-recess/80 px-2 py-0.5 text-vellum-ink-2 transition hover:bg-vellum-pine-wash hover:text-vellum-pine"
                      >
                        {nodeLabelById.get(pid) ?? pid}
                      </button>
                    ))}
                  </div>
                ) : null}

                {/* Real Editorial KaTeX Prose (Directly from PostgreSQL source chunks!) */}
                <div data-selectable-node={node.id} className="mt-3">
                  {node.description ? (
                    <VellumMathProse text={node.description} compact={!isDeepExpanded} />
                  ) : (
                    <p className="font-serif text-sm italic text-vellum-ink-3">
                      本节点尚未关联原文段落。可直接点击下方「✦ 共笔」向主 Agent 索取讲义，或在右侧原材中关联讲义块。
                    </p>
                  )}
                </div>

                {/* Seamless One-Line Human Note Preview (Scale 3) OR Borderless Inline Editor (editing or deep-expanded) */}
                {isEditingNote || isDeepExpanded ? (
                  <div className="mt-4 border-l-2 border-vellum-pine/60 pl-3.5">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-vellum-ink-3">
                      <label htmlFor={`study-note-${node.id}`} className="font-medium text-vellum-pine">
                        个人精学手记（输入 / 唤出模板 · [[概念名]] 建立双链）
                      </label>
                      <div className="flex items-center gap-2">
                        {listNoteCommands()
                          .slice(0, 4)
                          .map((cmd) => (
                            <button
                              key={cmd.id}
                              type="button"
                              onClick={() => insertSlashCommand(node.id, cmd)}
                              className="rounded bg-vellum-recess px-1.5 py-0.5 text-[10.5px] text-vellum-ink-2 hover:bg-vellum-pine-wash hover:text-vellum-pine"
                            >
                              {cmd.trigger}
                            </button>
                          ))}
                        <button
                          type="button"
                          onClick={() =>
                            setEditingNoteByNode((prev) => ({ ...prev, [node.id]: false }))
                          }
                          className="text-vellum-ink-3 hover:text-vellum-ink-1"
                        >
                          完成
                        </button>
                      </div>
                    </div>
                    <textarea
                      id={`study-note-${node.id}`}
                      rows={Math.min(12, Math.max(3, noteValue.split("\n").length + 1))}
                      value={noteValue}
                      onChange={(e) => handleNoteChange(node.id, e.target.value)}
                      onBlur={(e) => flushNoteSave(node.id, e.target.value)}
                      placeholder="写下你的几何直觉、关键步骤、边界反例，或输入 /抓手 /步骤 /避坑 /公式…"
                      className="w-full resize-y bg-transparent font-serif text-sm leading-relaxed text-vellum-ink-1 placeholder:text-vellum-ink-4 focus:outline-none"
                    />
                    {slashQuery && matchingSlash.length > 0 ? (
                      <div
                        role="listbox"
                        aria-label="斜杠笔记模板"
                        className="mt-1 flex flex-wrap gap-1.5 rounded-lg border border-vellum-hairline bg-vellum-float p-2 shadow-sm"
                      >
                        {matchingSlash.map((cmd) => (
                          <button
                            key={cmd.id}
                            type="button"
                            onClick={() => insertSlashCommand(node.id, cmd)}
                            className="rounded-md px-2 py-1 text-left text-xs transition hover:bg-vellum-pine-wash"
                          >
                            <span className="font-medium text-vellum-pine">{cmd.trigger}</span>
                            <span className="ml-1.5 text-[11px] text-vellum-ink-3">{cmd.label}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : noteValue.trim() ? (
                  <div className="mt-3.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingNoteByNode((prev) => ({ ...prev, [node.id]: true }))
                      }
                      className="group/note flex w-full items-start gap-2 border-l-2 border-vellum-pine/40 bg-vellum-recess/35 px-3.5 py-2 text-left transition hover:border-vellum-pine hover:bg-vellum-recess/65"
                    >
                      <PenLine className="mt-0.5 size-3.5 shrink-0 text-vellum-pine" aria-hidden="true" />
                      <span className="line-clamp-2 flex-1 whitespace-pre-line font-serif text-xs leading-relaxed text-vellum-ink-1">
                        {noteValue}
                      </span>
                    </button>
                    {wikiLinks.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1.5 pl-4 text-[11px]">
                        {wikiLinks.map((wl) => {
                          const targetId = nodeIdByLabel.get(wl.targetLabel.toLowerCase());
                          return (
                            <button
                              key={wl.raw}
                              type="button"
                              onClick={() => {
                                if (targetId) jumpToNodeCard(targetId, true);
                              }}
                              disabled={!targetId}
                              className={`rounded-full px-2 py-0.5 transition ${
                                targetId
                                  ? "bg-vellum-pine-wash text-vellum-pine hover:opacity-85"
                                  : "bg-vellum-recess text-vellum-ink-3"
                              }`}
                            >
                              [[{wl.targetLabel}]]
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Inline Expand & Co-Writing Strip Controls (Exact V10.8 Cadence) */}
                <div className="mt-3.5 flex flex-wrap items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !isDeepExpanded;
                      setExpandedNodes((prev) => ({ ...prev, [node.id]: next }));
                      onFocusNode(node.id, next ? 4 : 3);
                    }}
                    className={`inline-flex items-center gap-1 font-medium transition ${
                      isDeepExpanded
                        ? "text-vellum-pine"
                        : "text-vellum-ink-2 hover:text-vellum-pine"
                    }`}
                  >
                    {isDeepExpanded ? (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{isDeepExpanded ? "收起推演与练习" : "展开推演与动手实验"}</span>
                  </button>

                  <span className="text-vellum-ink-4">·</span>

                  <button
                    type="button"
                    onClick={() =>
                      setCopilotByNode((prev) => ({
                        ...prev,
                        [node.id]: {
                          open: !(prev[node.id]?.open ?? false),
                          tab: prev[node.id]?.tab ?? "socratic",
                        },
                      }))
                    }
                    className={`inline-flex items-center gap-1 transition ${
                      copilot.open
                        ? "font-medium text-vellum-pine"
                        : "text-vellum-ink-2 hover:text-vellum-pine"
                    }`}
                  >
                    <Sparkles className="size-3" aria-hidden="true" />
                    <span>{copilot.open ? "收起行间共笔" : "行间共笔"}</span>
                  </button>

                  {nodeHighlights.length > 0 ? (
                    <>
                      <span className="text-vellum-ink-4">·</span>
                      <span className="text-[11px] text-vellum-ink-3">
                        {nodeHighlights.length} 处高亮
                      </span>
                    </>
                  ) : null}
                  {nodeQuestions.filter((q) => !q.resolved).length > 0 ? (
                    <>
                      <span className="text-vellum-ink-4">·</span>
                      <span className="text-[11px] text-vellum-ochre">
                        {nodeQuestions.filter((q) => !q.resolved).length} 条未解疑点
                      </span>
                    </>
                  ) : null}
                </div>

                {/* Inline Co-Writing Strip (`✦ 共笔`: 追问 / 补跳步 / 看反例) */}
                {copilot.open ? (
                  <section
                    aria-label="行间共笔"
                    className="mt-4 rounded-xl border border-vellum-pine/25 bg-vellum-pine-wash/35 px-4 py-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-lg bg-vellum-paper/80 p-0.5">
                        {(
                          [
                            { id: "socratic", label: "追问" },
                            { id: "bridge", label: "补跳步" },
                            { id: "counter", label: "看反例" },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() =>
                              setCopilotByNode((prev) => ({
                                ...prev,
                                [node.id]: { open: true, tab: tab.id },
                              }))
                            }
                            className={`rounded-md px-2.5 py-1 text-[11.5px] transition ${
                              copilot.tab === tab.id
                                ? "bg-vellum-pine font-medium text-vellum-paper"
                                : "text-vellum-ink-2 hover:text-vellum-ink-1"
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCopilotByNode((prev) => ({
                            ...prev,
                            [node.id]: { ...copilot, open: false },
                          }))
                        }
                        aria-label="关闭行间共笔"
                        className="rounded p-1 text-vellum-ink-3 hover:text-vellum-ink-1"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    {(() => {
                      const guide = buildInlineCopilotGuidance(node, copilot.tab);
                      return (
                        <div className="mt-3 space-y-2.5">
                          <div className="font-medium text-vellum-ink-1">{guide.heading}</div>
                          <p className="leading-relaxed text-vellum-ink-2">{guide.body}</p>
                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                onAskCompanion(
                                  `围绕「${node.label}」执行「${
                                    copilot.tab === "socratic"
                                      ? "苏格拉底追问（不要直接给结论，先问我一步）"
                                      : copilot.tab === "bridge"
                                        ? "补全所有省略的中间推导跳步"
                                        : "给出 1 个去掉关键前提就会翻车的经典边界反例"
                                  }」`,
                                )
                              }
                              className="inline-flex items-center gap-1 font-medium text-vellum-pine hover:underline"
                            >
                              <Sparkles className="size-3" aria-hidden="true" />
                              让主 Agent 实时展开
                            </button>
                            <button
                              type="button"
                              onClick={() => appendInsightToNote(node.id, guide.insightSeed)}
                              className="text-vellum-ink-2 hover:text-vellum-ink-1 hover:underline"
                            >
                              + 存为手记
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </section>
                ) : null}

                {/* Quick Park-Question Inline Input */}
                {openQuestionFormNode === node.id ? (
                  <div className="mt-3 flex gap-2">
                    <input
                      type="text"
                      value={questionDraftByNode[node.id] ?? ""}
                      onChange={(e) =>
                        setQuestionDraftByNode((prev) => ({
                          ...prev,
                          [node.id]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          const val = (questionDraftByNode[node.id] ?? "").trim();
                          if (val) {
                            addOpenQuestion(node.id, val);
                            setQuestionDraftByNode((prev) => ({ ...prev, [node.id]: "" }));
                            setOpenQuestionFormNode(null);
                          }
                        }
                      }}
                      placeholder="随手记下一个卡壳的疑问（回车保存）…"
                      className="min-w-0 flex-1 border-b border-vellum-hairline-strong bg-transparent py-1.5 text-xs text-vellum-ink-1 placeholder:text-vellum-ink-4 focus:border-vellum-pine focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const val = (questionDraftByNode[node.id] ?? "").trim();
                        if (val) {
                          addOpenQuestion(node.id, val);
                          setQuestionDraftByNode((prev) => ({ ...prev, [node.id]: "" }));
                          setOpenQuestionFormNode(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-vellum-pine px-2.5 py-1 text-xs font-medium text-vellum-paper"
                    >
                      <Plus className="size-3" aria-hidden="true" />
                      记疑
                    </button>
                  </div>
                ) : null}

                {/* Deep Study Zone (Unfolded in place — Interactive Math Lab + Highlights + Open Questions + Resistance Zipper) */}
                {isDeepExpanded ? (
                  <div className="mt-5 space-y-5 pl-0 md:pl-2">
                    {/* Pluggable Interactive Math Lab */}
                    <InteractiveMathLabHost
                      node={node}
                      onCaptureInsight={(insight) => appendInsightToNote(node.id, insight)}
                    />

                    {/* Persisted Highlights */}
                    {nodeHighlights.length > 0 ? (
                      <section aria-label="本节高亮摘录" className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-vellum-ink-3">
                          <Highlighter className="size-3 text-vellum-pine" aria-hidden="true" />
                          <span>高亮摘录</span>
                        </div>
                        <ul className="space-y-1.5">
                          {nodeHighlights.map((hl: ContinuumHighlight) => (
                            <li
                              key={hl.id}
                              className="flex items-start justify-between gap-2 text-xs"
                            >
                              <mark
                                className={`rounded px-2 py-1 font-serif text-vellum-ink-1 ${
                                  hl.color === "yellow"
                                    ? "bg-vellum-hl-yellow"
                                    : "bg-vellum-hl-mint"
                                }`}
                              >
                                {hl.text}
                              </mark>
                              <button
                                type="button"
                                onClick={() => removeHighlight(hl.id)}
                                aria-label="删除这条高亮"
                                className="shrink-0 p-1 text-vellum-ink-3 hover:text-vellum-crimson"
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    {/* Parked Open Questions */}
                    {nodeQuestions.length > 0 ? (
                      <section aria-label="本节疑点清单" className="space-y-1.5">
                        <div className="text-[11.5px] font-medium text-vellum-ink-3">疑点备忘</div>
                        <ul className="space-y-1.5">
                          {nodeQuestions.map((q) => (
                            <li
                              key={q.id}
                              className="flex items-start justify-between gap-2 text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => toggleQuestionResolved(q.id)}
                                className="flex min-w-0 flex-1 items-start gap-2 text-left"
                              >
                                {q.resolved ? (
                                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-vellum-jade" aria-hidden="true" />
                                ) : (
                                  <Circle className="mt-0.5 size-3.5 shrink-0 text-vellum-ochre" aria-hidden="true" />
                                )}
                                <span
                                  className={
                                    q.resolved
                                      ? "text-vellum-ink-3 line-through"
                                      : "text-vellum-ink-1"
                                  }
                                >
                                  {q.text}
                                  {q.quote ? (
                                    <span className="ml-1.5 text-vellum-ink-3">「{q.quote}」</span>
                                  ) : null}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => removeQuestion(q.id)}
                                aria-label="删除疑点"
                                className="shrink-0 p-0.5 text-vellum-ink-3 hover:text-vellum-crimson"
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    {/* Active Resistance Zipper Self-Test */}
                    {nodeActivities.length > 0 ? (
                      <section aria-label="闭卷阻力自测" className="space-y-3 pt-1">
                        <ResistanceZipperCard
                          courseId={course.course.id}
                          node={node}
                          activities={nodeActivities}
                          fetcher={fetcher}
                          onAskCompanion={onAskCompanion}
                        />
                      </section>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
