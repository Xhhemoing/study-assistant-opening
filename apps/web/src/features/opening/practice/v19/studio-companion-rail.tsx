"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  NotebookPen,
  Pin,
  PinOff,
  Play,
  Plus,
  Sigma,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { findAtomById, type KnowledgeAtomGraph } from "../knowledge-atom-graph";
import type { StudioDeconstructReply } from "../studio-agent-service";
import { STUDIO_C408_PROGRAM_LIST, STUDIO_C408_PROGRAMS, type StudioC408ProgramId } from "../studio-c408-programs";
import type { StudioNoteBlock, StudioParkedQuestion, StudioUploadedMaterial } from "../studio-local-store";
import { getPrimarySourcesForAtom } from "../studio-primary-sources";
import type { StudioScratchC408Reply, StudioScratchMathReply } from "../studio-scratch-service";
import type { CompanionToolTab, LiveScratchSeed, ZoomLens } from "./stage-types";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";

export type StudioCompanionRailProps = {
  open: boolean;
  tab: CompanionToolTab;
  pinnedNodeId: string | null;
  activeLens: ZoomLens;
  focalNodeId: string;
  activeSessionToken?: string;
  graph: KnowledgeAtomGraph;
  scratchSeed: LiveScratchSeed | null;
  notes: readonly StudioNoteBlock[];
  parkedQuestions: readonly StudioParkedQuestion[];
  uploadedMaterials: readonly StudioUploadedMaterial[];
  onClose: () => void;
  onChangeTab: (tab: CompanionToolTab) => void;
  onTogglePinNode: (nodeId: string | null) => void;
  onAddNote: (cue: string, body: string, sourceLabel: string) => void;
  onResolveDoubt: (id: string) => void;
  onJumpToSource: (nodeId: string) => void;
};

/**
 * V22 Dockable Freeform Companion Rail (`活工作舱`, ⌘\):
 * - Desktop >=1024px: 388px hairline sticky right pane synced (or pinned!) beside Z1/Z2/Z3.
 * - Mobile <1024px: clean safe-area bottom sheet sharing the EXACT same state & draft persistence!
 * - Auto-unmounted by shell in CLOSED_BOOK; never duplicates Z3 primary text when Z3 is active.
 */
export function StudioCompanionRail({
  open,
  tab,
  pinnedNodeId,
  activeLens,
  focalNodeId,
  activeSessionToken,
  graph,
  scratchSeed,
  notes,
  parkedQuestions,
  uploadedMaterials,
  onClose,
  onChangeTab,
  onTogglePinNode,
  onAddNote,
  onResolveDoubt,
  onJumpToSource,
}: StudioCompanionRailProps) {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1024,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setIsDesktop(window.innerWidth >= 1024);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  // Persisted live scratchpad state (survives lens jumps & pane toggles!)
  const [scratchMode, setScratchMode] = useState<"math_chain" | "c408_vm">("math_chain");
  const [mathExprs, setMathExprs] = useState<string[]>(["(x^2 - 49)/(x - 7)", "x + 7"]);
  const [mathOp, setMathOp] = useState<"equivalence" | "derivative" | "limit">("equivalence");
  const [approachPoint, setApproachPoint] = useState("7");
  const [excludePoint, setExcludePoint] = useState(true);
  const [mathReply, setMathReply] = useState<StudioScratchMathReply | null>(null);

  const [vmProgId, setVmProgId] = useState<StudioC408ProgramId>("pointer_alias");
  const [vmReply, setVmReply] = useState<StudioScratchC408Reply | null>(null);
  const [vmCursor, setVmCursor] = useState(0);
  const [scratchBusy, setScratchBusy] = useState(false);

  // Notes quick composer
  const [noteInput, setNoteInput] = useState("");

  // External AI Deconstructor
  const [pasteText, setPasteText] = useState("");
  const [deconBusy, setDeconBusy] = useState(false);
  const [deconReply, setDeconReply] = useState<StudioDeconstructReply | null>(null);
  const [clozeOpen, setClozeOpen] = useState(false);

  // Hydrate live scratch when handed off from Z0 Pre-Tension Lab, Z2 selection, or Spatial Dock!
  useEffect(() => {
    if (!scratchSeed) return;
    setScratchMode(scratchSeed.mode);
    if (scratchSeed.mode === "math_chain" && scratchSeed.expressions && scratchSeed.expressions.length >= 2) {
      setMathExprs([...scratchSeed.expressions]);
      if (typeof scratchSeed.approachPoint === "number") setApproachPoint(String(scratchSeed.approachPoint));
      if (typeof scratchSeed.excludePoint === "boolean") setExcludePoint(scratchSeed.excludePoint);
      setMathOp(scratchSeed.operation ?? "equivalence");
      setMathReply(null);
    } else if (scratchSeed.mode === "c408_vm" && scratchSeed.programId) {
      setVmProgId(scratchSeed.programId);
      setVmReply(null);
    }
  }, [scratchSeed]);

  const effectiveNodeId = pinnedNodeId ?? focalNodeId;
  const effectiveNode = useMemo(() => findAtomById(graph, effectiveNodeId), [graph, effectiveNodeId]);
  const primarySources = useMemo(() => getPrimarySourcesForAtom(effectiveNode.id), [effectiveNode.id]);
  const openDoubts = useMemo(() => parkedQuestions.filter(q => !q.resolved), [parkedQuestions]);

  if (!open) return null;

  async function runMathScratch(e?: FormEvent) {
    e?.preventDefault();
    const cleaned = mathExprs.map(s => s.trim()).filter(Boolean);
    if (cleaned.length < 2 || scratchBusy) return;
    setScratchBusy(true);
    const pt = Number(approachPoint);
    const res = await fetchJsonWithTimeout<StudioScratchMathReply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "scratch_probe",
        mode: "math_chain",
        expressions: cleaned,
        approachPoint: Number.isFinite(pt) ? pt : undefined,
        excludePoint,
        operation: mathOp,
        activeSessionToken,
      }),
    });
    setScratchBusy(false);
    if (res.ok) setMathReply(res.data);
  }

  async function runVmScratch(nextId?: StudioC408ProgramId) {
    const targetId = nextId ?? vmProgId;
    if (nextId) setVmProgId(nextId);
    if (scratchBusy) return;
    setScratchBusy(true);
    const res = await fetchJsonWithTimeout<StudioScratchC408Reply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "scratch_probe",
        mode: "c408_vm",
        programId: targetId,
        activeSessionToken,
      }),
    });
    setScratchBusy(false);
    if (res.ok) {
      setVmReply(res.data);
      setVmCursor(0);
    }
  }

  async function runDeconstruct(e: FormEvent) {
    e.preventDefault();
    const clean = pasteText.trim();
    if (clean.length < 4 || deconBusy) return;
    setDeconBusy(true);
    setClozeOpen(false);
    const res = await fetchJsonWithTimeout<StudioDeconstructReply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "deconstruct_external_ai",
        pastedText: clean,
        activeSessionToken,
      }),
    });
    setDeconBusy(false);
    if (res.ok) setDeconReply(res.data);
  }

  function handleSaveQuickNote(e: FormEvent) {
    e.preventDefault();
    const clean = noteInput.trim();
    if (!clean) return;
    const short = effectiveNode.title.split("·")[0]?.trim().slice(0, 14) || "随手记";
    onAddNote(short, clean, "工作舱手记");
    setNoteInput("");
  }

  const tabs: readonly { id: CompanionToolTab; label: string; count?: number }[] = [
    { id: "scratch", label: "活草稿" },
    { id: "source", label: "原典" },
    { id: "notes", label: "手记", count: notes.length + openDoubts.length },
    { id: "deconstruct", label: "拆解" },
  ];

  const vmDef = STUDIO_C408_PROGRAMS[vmProgId];
  const vmSnap = vmReply?.trace[vmCursor];
  const vmActiveLine = vmSnap && vmReply ? (vmReply.pcToLine[vmSnap.pc] ?? 1) : null;

  const body = (
    <div className="flex h-full flex-col">
      {/* Header & Tabs */}
      <div className="v19-hair-b flex items-center justify-between gap-2 px-4 py-2.5">
        <div role="tablist" aria-label="活工作舱工具切换" className="flex items-center gap-1">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              data-testid={`companion-tab-${t.id}`}
              onClick={() => onChangeTab(t.id)}
              className={`inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:min-h-10 ${
                tab === t.id ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:bg-studio-well hover:text-text"
              }`}
            >
              <span>{t.label}</span>
              {typeof t.count === "number" && t.count > 0 ? (
                <span className="font-mono text-micro tabular-nums opacity-85">{t.count}</span>
              ) : null}
            </button>
          ))}
        </div>

        <button
          type="button"
          aria-label="收起活工作舱"
          data-testid="close-companion-rail-btn"
          onClick={onClose}
          className="inline-flex size-8 items-center justify-center rounded-pill text-text-3 hover:bg-studio-well hover:text-text"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {/* Body Scroll Area */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {/* TAB 1: LIVE SCRATCHPAD (Math Multi-Step verifyChain + 408 C-Subset VM) */}
        {tab === "scratch" ? (
          <div data-testid="companion-panel-scratch" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 rounded-pill bg-studio-well p-0.5">
                <button
                  type="button"
                  data-testid="scratch-mode-math"
                  onClick={() => setScratchMode("math_chain")}
                  className={`inline-flex min-h-7 items-center gap-1 rounded-pill px-2.5 text-micro font-medium ${
                    scratchMode === "math_chain" ? "bg-studio-paper text-studio-pine" : "text-text-2"
                  }`}
                >
                  <Sigma size={11} aria-hidden="true" />
                  <span>高数符号链</span>
                </button>
                <button
                  type="button"
                  data-testid="scratch-mode-c408"
                  onClick={() => setScratchMode("c408_vm")}
                  className={`inline-flex min-h-7 items-center gap-1 rounded-pill px-2.5 text-micro font-medium ${
                    scratchMode === "c408_vm" ? "bg-studio-paper text-studio-pine" : "text-text-2"
                  }`}
                >
                  <Cpu size={11} aria-hidden="true" />
                  <span>408 内存 VM</span>
                </button>
              </div>
              <span className="font-mono text-micro text-text-3">○ 自由草稿</span>
            </div>

            {scratchMode === "math_chain" ? (
              <form onSubmit={e => void runMathScratch(e)} className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5 text-micro">
                  {(
                    [
                      { id: "equivalence", label: "逐行等价" },
                      { id: "derivative", label: "导数核对" },
                      { id: "limit", label: "极限值核对" },
                    ] as const
                  ).map(op => (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => {
                        setMathOp(op.id);
                        setMathReply(null);
                      }}
                      className={`min-h-7 rounded-pill px-2.5 font-medium ${
                        mathOp === op.id ? "bg-studio-pine-soft text-studio-pine" : "bg-studio-well text-text-2"
                      }`}
                    >
                      {op.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2">
                  {mathExprs.map((expr, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <span className="w-7 shrink-0 font-mono text-micro text-text-3">
                        {idx === 0 ? "原式" : `步${idx}`}
                      </span>
                      <input
                        type="text"
                        data-testid={`scratch-math-line-${idx}`}
                        value={expr}
                        onChange={e => {
                          const next = [...mathExprs];
                          next[idx] = e.target.value;
                          setMathExprs(next);
                          setMathReply(null);
                        }}
                        placeholder={idx === 0 ? "(x^2 - 49)/(x - 7)" : "写下一步变形或目标值"}
                        aria-label={`活草稿第 ${idx + 1} 行算式`}
                        className="min-h-9 min-w-0 flex-1 rounded-ctl bg-studio-well px-2.5 font-mono text-cap text-text focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
                      />
                      {mathExprs.length > 2 ? (
                        <button
                          type="button"
                          aria-label={`删除第 ${idx + 1} 行`}
                          onClick={() => setMathExprs(prev => prev.filter((_, i) => i !== idx))}
                          className="inline-flex size-8 shrink-0 items-center justify-center text-text-3 hover:text-vermilion"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-text-2">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={excludePoint}
                        onChange={e => {
                          setExcludePoint(e.target.checked);
                          setMathReply(null);
                        }}
                        className="size-3.5 accent-studio-pine"
                      />
                      <span>x ≠</span>
                    </label>
                    <input
                      type="text"
                      value={approachPoint}
                      onChange={e => setApproachPoint(e.target.value)}
                      aria-label="趋近点或去心点"
                      className="h-7 w-12 rounded bg-studio-well px-1.5 text-center font-mono text-micro text-text max-sm:h-9 max-sm:w-14 max-sm:text-[16px]"
                    />
                    {mathOp === "equivalence" && mathExprs.length < 6 ? (
                      <button
                        type="button"
                        onClick={() => setMathExprs(prev => [...prev, ""])}
                        className="inline-flex items-center gap-0.5 text-studio-pine hover:underline"
                      >
                        <Plus size={11} aria-hidden="true" />
                        <span>加一步</span>
                      </button>
                    ) : null}
                  </div>

                  <button
                    type="submit"
                    disabled={scratchBusy}
                    data-testid="scratch-math-run-btn"
                    className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine disabled:opacity-40"
                  >
                    <Play size={11} aria-hidden="true" />
                    <span>{scratchBusy ? "核对中" : "整链验算"}</span>
                  </button>
                </div>

                {mathReply ? (
                  <div
                    data-testid="scratch-math-result"
                    data-epistemic={mathReply.epistemic}
                    className="v19-well space-y-2 p-3 text-cap animate-enter"
                  >
                    <div className="flex items-start gap-2">
                      {mathReply.status === "valid" ? (
                        <CheckCircle2 size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-verified" />
                      ) : (
                        <XCircle size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-vermilion" />
                      )}
                      <div className="min-w-0 space-y-1">
                        <p className="font-semibold text-text">{mathReply.summary}</p>
                        <p className="leading-relaxed text-text-2">{mathReply.detail}</p>
                      </div>
                    </div>
                    {mathReply.steps.length > 0 ? (
                      <div className="space-y-1 pt-1 font-mono text-micro">
                        {mathReply.steps.map(st => (
                          <div
                            key={st.stepIndex}
                            className={`rounded px-2 py-1 ${
                              st.status === "valid"
                                ? "bg-verified-soft text-verified"
                                : st.status === "invalid"
                                  ? "bg-vermilion-wash text-vermilion"
                                  : "bg-studio-paper text-text-2"
                            }`}
                          >
                            步{st.stepIndex}: {st.fromExpr} → {st.toExpr} ({st.status === "valid" ? "✓" : st.status === "invalid" ? "✗ 首错" : "?"})
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </form>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {STUDIO_C408_PROGRAM_LIST.map(prog => (
                    <button
                      key={prog.id}
                      type="button"
                      data-testid={`scratch-vm-prog-${prog.id}`}
                      onClick={() => void runVmScratch(prog.id)}
                      className={`min-h-7 rounded-pill px-2.5 text-micro font-medium ${
                        vmProgId === prog.id ? "bg-studio-pine text-studio-on-pine" : "bg-studio-well text-text-2"
                      }`}
                    >
                      {prog.id === "pointer_alias" ? "指针别名" : prog.id === "uaf_dangling" ? "悬空指针 UAF" : "顺序栈越界"}
                    </button>
                  ))}
                </div>

                <pre className="overflow-x-auto rounded-[10px] bg-studio-well p-3 font-mono text-micro leading-relaxed text-text">
                  {vmDef.sourceLines.map((line, idx) => (
                    <div
                      key={line}
                      className={vmActiveLine === idx + 1 ? "rounded bg-studio-pine-soft px-1 font-semibold text-studio-pine" : "px-1"}
                    >
                      {line}
                    </div>
                  ))}
                </pre>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={scratchBusy}
                    data-testid="scratch-vm-run-btn"
                    onClick={() => void runVmScratch()}
                    className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine disabled:opacity-40"
                  >
                    <Play size={11} aria-hidden="true" />
                    <span>{scratchBusy ? "运行中" : "实跑 408 虚拟机"}</span>
                  </button>
                  {vmReply && vmReply.trace.length > 0 ? (
                    <div className="flex items-center gap-1.5 text-micro">
                      <button
                        type="button"
                        disabled={vmCursor <= 0}
                        onClick={() => setVmCursor(c => Math.max(0, c - 1))}
                        className="inline-flex min-h-7 items-center gap-0.5 rounded-pill bg-studio-well px-2 text-text disabled:opacity-40"
                      >
                        <ChevronLeft size={12} aria-hidden="true" />
                        <span>步退</span>
                      </button>
                      <span className="font-mono tabular-nums text-text-3">
                        {vmCursor + 1}/{vmReply.trace.length}
                      </span>
                      <button
                        type="button"
                        disabled={vmCursor >= vmReply.trace.length - 1}
                        onClick={() => setVmCursor(c => Math.min(vmReply.trace.length - 1, c + 1))}
                        className="inline-flex min-h-7 items-center gap-0.5 rounded-pill bg-studio-well px-2 text-text disabled:opacity-40"
                      >
                        <span>单步</span>
                        <ChevronRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                </div>

                {vmReply ? (
                  <div
                    data-testid="scratch-vm-result"
                    data-epistemic={vmReply.epistemic}
                    className="v19-well space-y-2 p-3 text-cap animate-enter"
                  >
                    <p className="font-semibold text-text">{vmReply.summary}</p>
                    <p className="text-text-2">{vmReply.explanation}</p>
                    {vmSnap ? (
                      <div className="v19-hair-t space-y-1.5 pt-2 font-mono text-micro text-text-2">
                        <p className="text-studio-pine">
                          pc={vmSnap.pc} · {vmSnap.op} ({vmSnap.phase})
                        </p>
                        <p>
                          变量：
                          {Object.entries(vmSnap.variables)
                            .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
                            .join("  ")}
                        </p>
                        <p className="break-all">堆内存：{JSON.stringify(vmSnap.heap)}</p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 2: PINNABLE PRIMARY SOURCE (Auto-avoids duplicating Z3 when Z3 is the main stage!) */}
        {tab === "source" ? (
          <div data-testid="companion-panel-source" className="space-y-4">
            {activeLens === "Z3_SOURCE_PROOF" && !pinnedNodeId ? (
              <div className="v19-well space-y-2 p-3.5 text-cap text-text-2">
                <p className="font-medium text-text">左侧主区已在阅读当前节点原书全章</p>
                <p>为避免双栏重复贴同一段原典，你可以切到「活草稿」随读随验，或点下方钉住另一个知识点原典对照。</p>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onChangeTab("scratch")}
                    className="rounded-pill bg-studio-pine px-3 py-1 text-micro font-semibold text-studio-on-pine"
                  >
                    切到活草稿
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTab("notes")}
                    className="rounded-pill bg-studio-paper px-3 py-1 text-micro font-medium text-text"
                  >
                    看我的手记
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 text-micro">
                  <span className="truncate font-semibold text-studio-pine">
                    <BookOpen size={12} aria-hidden="true" className="mr-1 inline" />
                    {effectiveNode.title}
                  </span>
                  <button
                    type="button"
                    data-testid="companion-pin-source-btn"
                    onClick={() => onTogglePinNode(pinnedNodeId ? null : effectiveNode.id)}
                    className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-pill bg-studio-well px-2.5 text-text-2 hover:text-studio-pine"
                  >
                    {pinnedNodeId ? <PinOff size={11} aria-hidden="true" /> : <Pin size={11} aria-hidden="true" />}
                    <span>{pinnedNodeId ? "取消钉住" : "钉住此处"}</span>
                  </button>
                </div>

                {primarySources.map(src => (
                  <article
                    key={src.id}
                    data-epistemic="source_quoted"
                    className="v19-well space-y-2 p-3.5 text-cap"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-text">{src.sourceTitle}</p>
                        <p className="font-mono text-micro text-studio-pine">{src.locator}</p>
                      </div>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-0.5 text-micro text-text-3 hover:text-studio-pine"
                      >
                        <span>原文</span>
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    </div>
                    <blockquote className="rounded bg-studio-paper p-2.5 font-serif text-cap leading-relaxed text-text">
                      {src.archivalPassage}
                    </blockquote>
                    <p className="leading-relaxed text-text-2">{src.glossZh[0]}</p>
                    <p className="text-micro text-text-3">{src.rights}</p>
                  </article>
                ))}

                {uploadedMaterials.length > 0 ? (
                  <div className="v19-hair-t space-y-2 pt-3">
                    <p className="text-micro font-semibold text-text-3">你导入的本课讲义 ({uploadedMaterials.length})</p>
                    {uploadedMaterials.slice(0, 2).map(m => (
                      <div key={m.id} className="v19-well space-y-1 p-3 text-cap">
                        <p className="font-medium text-text">{m.title}</p>
                        <p className="line-clamp-3 text-text-2">{m.chunks[0]?.text}</p>
                      </div>
                    ))}
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => onJumpToSource(effectiveNode.id)}
                  className="text-cap font-medium text-studio-pine hover:underline"
                >
                  去「原书」全幅精读与检索 →
                </button>
              </>
            )}
          </div>
        ) : null}

        {/* TAB 3: LIVE SYNCED NOTES & PARKED DOUBTS (Notes never vanish to Z3!) */}
        {tab === "notes" ? (
          <div data-testid="companion-panel-notes" className="space-y-4">
            <form onSubmit={handleSaveQuickNote} className="flex gap-1.5">
              <input
                type="text"
                data-testid="companion-quick-note-input"
                value={noteInput}
                onChange={e => setNoteInput(e.target.value)}
                placeholder="记一句自己的大白话理解…"
                aria-label="在活工作舱记一条手记"
                className="min-h-9 min-w-0 flex-1 rounded-ctl bg-studio-well px-2.5 text-cap text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
              />
              <button
                type="submit"
                disabled={!noteInput.trim()}
                className="min-h-9 shrink-0 rounded-pill bg-studio-pine px-3 text-micro font-semibold text-studio-on-pine disabled:opacity-40"
              >
                记下
              </button>
            </form>

            {openDoubts.length > 0 ? (
              <div className="space-y-2">
                <p className="text-micro font-semibold text-warn">待解疑问 ({openDoubts.length})</p>
                {openDoubts.map(d => (
                  <div
                    key={d.id}
                    data-epistemic="unverified_note"
                    className="v19-well flex items-start justify-between gap-2 p-2.5 text-cap"
                  >
                    <span className="text-text">{d.text}</span>
                    <button
                      type="button"
                      onClick={() => onResolveDoubt(d.id)}
                      className="inline-flex shrink-0 items-center gap-0.5 text-micro font-medium text-studio-pine hover:underline"
                    >
                      <Check size={11} aria-hidden="true" />
                      <span>已懂</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="flex items-center gap-1 text-micro font-semibold text-text-3">
                <NotebookPen size={12} aria-hidden="true" />
                <span>本课手记与划词摘录 ({notes.length})</span>
              </p>
              {notes.length === 0 ? (
                <p className="text-cap text-text-3">
                  在左侧「精学」或「原书」划选任意一句点「收进手记」，就会实时同步到这里。
                </p>
              ) : (
                notes.map(n => (
                  <div key={n.id} className="v19-well space-y-1 p-3 text-cap animate-enter">
                    <div className="flex items-center justify-between text-micro text-text-3">
                      <span className="font-semibold text-studio-pine">{n.cue}</span>
                      <span>{n.sourceLabel}</span>
                    </div>
                    <p className="leading-relaxed text-text">{n.body}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {/* TAB 4: EXTERNAL AI DECONSTRUCTOR (Wired to real symbolic check + cloze!) */}
        {tab === "deconstruct" ? (
          <div data-testid="companion-panel-deconstruct" className="space-y-3.5">
            <p className="text-cap leading-relaxed text-text-2">
              把别处看到的 AI 讲解或网课结论贴进来：若含数学等式会当场调符号规则核对真假，并生成一条闭卷挖空自检。
            </p>
            <form onSubmit={e => void runDeconstruct(e)} className="space-y-2">
              <textarea
                rows={4}
                data-testid="companion-deconstruct-input"
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                placeholder="例如粘贴：(x^2 - 4)/(x - 2) = x - 2，或者粘贴一段洛必达/TLB 讲解…"
                aria-label="粘贴外部讲解文本进行拆解验真"
                className="w-full rounded-ctl bg-studio-well p-2.5 text-cap text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
              />
              <button
                type="submit"
                disabled={deconBusy || pasteText.trim().length < 4}
                data-testid="companion-deconstruct-btn"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-cap font-semibold text-studio-on-pine disabled:opacity-40"
              >
                <Sparkles size={12} aria-hidden="true" />
                <span>{deconBusy ? "拆解核对中…" : "验真并生成自检空"}</span>
              </button>
            </form>

            {deconReply ? (
              <div
                data-testid="companion-deconstruct-result"
                data-epistemic={deconReply.epistemic}
                className="v19-well space-y-2.5 p-3.5 text-cap animate-enter"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-text">{deconReply.topicTitle}</strong>
                  <span className="font-mono text-micro text-studio-pine">
                    {deconReply.epistemic === "rule_verified"
                      ? "规则已核"
                      : deconReply.epistemic === "source_quoted"
                        ? "原文对照"
                        : "待核摘录"}
                  </span>
                </div>
                <p className="leading-relaxed text-text-2">{deconReply.corePremise}</p>
                <div className="rounded bg-studio-paper p-2.5 leading-relaxed text-text">
                  <span>{deconReply.clozeBefore}</span>
                  {clozeOpen ? (
                    <strong className="rounded bg-studio-pine-soft px-1.5 py-0.5 text-studio-pine">
                      {deconReply.clozeBlank}
                    </strong>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setClozeOpen(true)}
                      className="studio-v16-cloze mx-1"
                    >
                      点此核对关键前提
                    </button>
                  )}
                  <span>{deconReply.clozeAfter}</span>
                </div>
                <p className="text-micro text-text-3">{deconReply.counterQuestion}</p>
                {deconReply.noteExcerpt ? (
                  <button
                    type="button"
                    onClick={() => {
                      onAddNote(deconReply.topicTitle.slice(0, 14), deconReply.noteExcerpt, "外部拆解");
                      onChangeTab("notes");
                    }}
                    className="text-micro font-semibold text-studio-pine hover:underline"
                  >
                    收进「手记」→
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );

  if (isDesktop) {
    return (
      <aside
        aria-label="活工作舱"
        data-testid="studio-companion-rail"
        data-craft-panel="companion-rail"
        className="sticky top-[44px] h-[calc(100dvh-92px)] w-[388px] shrink-0 border-l border-l-line-hair bg-studio-panel/80"
      >
        {body}
      </aside>
    );
  }

  return (
    <div>
      <button
        type="button"
        aria-label="关闭活工作舱遮罩"
        onClick={onClose}
        className="fixed inset-0 z-40 bg-ink/25"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="移动端活工作舱"
        data-testid="studio-companion-sheet"
        className="v19-elevated fixed inset-x-0 bottom-0 z-50 h-[76dvh] rounded-t-[20px] pb-[env(safe-area-inset-bottom)] animate-enter"
      >
        {body}
      </aside>
    </div>
  );
}
