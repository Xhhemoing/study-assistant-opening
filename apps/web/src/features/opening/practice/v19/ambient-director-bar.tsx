"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  ChevronUp,
  CornerDownLeft,
  PanelRightOpen,
  Search,
  Shield,
  Sigma,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { StudioInlineVerifyReply } from "../studio-agent-service";
import type { StageShutter, ZoomLens } from "./stage-types";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";

export type AmbientDirectorBarProps = {
  focal: KnowledgeAtomNode;
  zoom: number;
  lens: ZoomLens;
  shutter: StageShutter;
  activeSessionToken?: string;
  subtitle: string;
  busy: boolean;
  companionOpen?: boolean;
  companionBadgeCount?: number;
  onUserSetZoom: (zoom: number) => void;
  onOpenCapture: () => void;
  onOpenCommandPalette?: () => void;
  onToggleCompanion?: () => void;
  onQuickCompare?: () => void;
  onOpenScratchWithExpr?: (left: string, right: string) => void;
  onSubmitPrompt: (prompt: string) => void;
};

const MOBILE_OPTICAL_STOPS = [
  { id: "Z0_COMPASS", label: "今日", zoom: 0.15 },
  { id: "Z1_CONSTELLATION", label: "关联", zoom: 0.4 },
  { id: "Z2_SKELETON", label: "精学·浅", zoom: 0.62 },
  { id: "Z2_FULL", label: "精学·中/深", zoom: 0.76 },
  { id: "Z3_SOURCE_PROOF", label: "原书", zoom: 0.95 },
] as const;

function currentMobileLensLabel(lens: ZoomLens, zoom: number): string {
  if (lens === "Z0_COMPASS") return "今日";
  if (lens === "Z1_CONSTELLATION") return "关联";
  if (lens === "Z3_SOURCE_PROOF") return "原书";
  return zoom >= 0.68 ? "精学·中/深" : "精学·浅";
}

function directorSuggestionsForFocal(
  focal: KnowledgeAtomNode,
  isClosed: boolean,
): readonly { label: string; prompt: string }[] {
  if (isClosed) {
    return [
      { label: "核对前提", prompt: "帮我检查这道题的前提条件，别给答案" },
      { label: "反例自查", prompt: "这道题最容易踩坑的符号或边界误区是什么？" },
    ];
  }
  const shortTitle = focal.title.slice(0, 10);
  if (focal.id === "math.calc.deriv_def") {
    return [
      { label: "左/右导数对比", prompt: "把一点可导的差商极限定义和常见不可导反例讲清楚" },
      { label: "对照原书", prompt: `把「${shortTitle}」的原版教材出处高亮出来` },
      { label: "出题考我", prompt: `围绕「${shortTitle}」出一道随堂自测` },
    ];
  }
  if (focal.id === "math.calc.product_rule" || focal.id === "math.calc.quotient_rule") {
    return [
      { label: "对比求导与洛必达", prompt: "对比商求导法则和洛必达法则的区别" },
      { label: "对照原书", prompt: `把「${shortTitle}」的原版教材出处高亮出来` },
      { label: "出题考我", prompt: `围绕「${shortTitle}」出一道随堂自测` },
    ];
  }
  if (focal.id === "408.ds.linked_stack_push" || focal.id === "408.ds.linked_stack_pop") {
    return [
      { label: "对比入栈与出栈", prompt: "把链栈头插和链栈出栈的指针顺序左右对比" },
      { label: "对照原书", prompt: `把「${shortTitle}」的原版教材出处高亮出来` },
      { label: "408 内存实跑", prompt: "打开 408 内存虚拟机单步演示链栈指针" },
    ];
  }
  if (focal.courseId === "cs408") {
    return [
      { label: "对比 FIFO/LRU", prompt: "把 Belady 异常和 TLB LRU 左右对比并调到 4 帧" },
      { label: "对照原书", prompt: `把「${shortTitle}」的原版教材出处高亮出来` },
      { label: "出题考我", prompt: `围绕「${shortTitle}」闭卷出题考我一道` },
    ];
  }
  return [
    { label: "实算验等价", prompt: "(x^2 - 9)/(x - 3) = x + 3" },
    { label: "对比洛必达", prompt: "把洛必达陷阱和去心邻域约分左右对比" },
    { label: "出题考我", prompt: `围绕「${shortTitle}」闭卷出题考我一道` },
  ];
}

function directorPlaceholderForFocal(focal: KnowledgeAtomNode, isClosed: boolean, mobile = false): string {
  if (isClosed) {
    return mobile
      ? "问前提条件或核对思路（不剧透）…"
      : "闭卷中：问前提条件或查边界误区（绝不剧透答案）…";
  }
  if (focal.id === "math.calc.deriv_def") {
    return mobile
      ? "问导数定义、左右导数反例或对照原书…"
      : "输入导数定义问题，例如「对比左/右导数」「看不可导反例」「对照原书」…";
  }
  if (focal.id === "math.calc.product_rule" || focal.id === "math.calc.quotient_rule") {
    return mobile
      ? "问乘积/商求导公式、易错负号或对照原书…"
      : "输入求导法则问题，例如「对比商求导与洛必达」「对照原书」「出题考我」…";
  }
  if (focal.id === "408.ds.linked_stack_push" || focal.id === "408.ds.linked_stack_pop") {
    return mobile
      ? "问链栈指针顺序、防 UAF 或打开虚拟机…"
      : "输入链栈问题，例如「对比头插与出栈指针」「打开 408 内存实跑」「对照原书」…";
  }
  if (focal.courseId === "cs408") {
    return mobile
      ? "问 408 概念、对比 FIFO/LRU 或出题考我…"
      : "输入 408 问题，例如「对比 FIFO 与 LRU」「对照原书」「出题考我」…";
  }
  return mobile
    ? "输算式如 (x^2-9)/(x-3)=x+3，或说对比/出题…"
    : "直接验算式如 (x^2-9)/(x-3)=x+3，或输入「对比洛必达」「出题考我」…";
}

function parseDirectEquality(text: string): { left: string; right: string } | null {
  const m = text.trim().match(/^([^=]{2,80})\s*(?:==|=)\s*([^=]{1,80})$/);
  if (!m) return null;
  const left = m[1]!.trim();
  const right = m[2]!.trim();
  if (!/[xX]/.test(left) && !/[xX]/.test(right)) return null;
  if (/[\u4e00-\u9fff]/.test(left) || /[\u4e00-\u9fff]/.test(right)) return null;
  return { left, right };
}

/**
 * V22 De-Chatified Spatial Command & Direct Symbolic Verifier Dock (Desktop) + 48px Thumb Dock (390px):
 * - Replaces the fake prose chat wrapper with 3 direct spatial instruments:
 *   1) `⌘K` instant jump/compare keycap;
 *   2) Direct symbolic equality verifier (`(x^2-9)/(x-3) = x+3` -> instant deterministic verdict popover);
 *   3) 1-click `⇄ 对比` & `活工作舱 ⌘\` triggers — while keeping natural stage commands working cleanly!
 * - In CLOSED_BOOK, locks strictly to zero-spoiler premise check & companion guard.
 */
export function AmbientDirectorBar({
  focal,
  zoom,
  lens,
  shutter,
  activeSessionToken,
  subtitle,
  busy,
  companionOpen = false,
  companionBadgeCount = 0,
  onUserSetZoom,
  onOpenCapture,
  onOpenCommandPalette,
  onToggleCompanion,
  onQuickCompare,
  onOpenScratchWithExpr,
  onSubmitPrompt,
}: AmbientDirectorBarProps) {
  const [draft, setDraft] = useState("");
  const [desktopFocused, setDesktopFocused] = useState(false);
  const [mobileDirectorOpen, setMobileDirectorOpen] = useState(false);
  const [mobileLensMenuOpen, setMobileLensMenuOpen] = useState(false);
  const [inlineVerdict, setInlineVerdict] = useState<{
    left: string;
    right: string;
    reply: StudioInlineVerifyReply;
  } | null>(null);
  const [inlineBusy, setInlineBusy] = useState(false);
  const inlineReqSeqRef = useRef(0);

  const isClosed = shutter.mode === "CLOSED_BOOK";

  // Synchronously wipe open-mode dock draft/verdict and drop in-flight replies when entering CLOSED_BOOK!
  useEffect(() => {
    if (!isClosed) return;
    inlineReqSeqRef.current += 1;
    setInlineBusy(false);
    setInlineVerdict(null);
    setDraft("");
    setDesktopFocused(false);
    setMobileLensMenuOpen(false);
  }, [isClosed]);

  const dynamicSuggestions = directorSuggestionsForFocal(focal, isClosed);

  async function submitText(override?: string) {
    const clean = (override ?? draft).trim();
    if (!clean || busy || inlineBusy) return;

    // Direct symbolic equation verification in open mode -> instant deterministic verdict popover!
    const eq = !isClosed ? parseDirectEquality(clean) : null;
    if (eq) {
      const seq = ++inlineReqSeqRef.current;
      setDraft("");
      setMobileDirectorOpen(false);
      setInlineBusy(true);
      const res = await fetchJsonWithTimeout<StudioInlineVerifyReply>("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_inline_step",
          leftExpr: eq.left,
          candidateExpr: eq.right,
          activeSessionToken,
          closedBookMode: false,
        }),
      });
      if (seq !== inlineReqSeqRef.current) return;
      setInlineBusy(false);
      if (res.ok) {
        setInlineVerdict({ left: eq.left, right: eq.right, reply: res.data });
      }
      return;
    }

    setInlineVerdict(null);
    setDraft("");
    setMobileDirectorOpen(false);
    onSubmitPrompt(clean);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitText();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitText();
    }
  }

  const silkPct = Math.round(((zoom - 0.05) / 0.95) * 100);

  return (
    <footer
      aria-label="全局空间指令与实时验算坞"
      data-testid="ambient-director-bar"
      data-director-mode={isClosed ? "closed_book_guard" : "open_director"}
      className="v19-bar-bottom fixed inset-x-0 bottom-0 z-30 pb-[env(safe-area-inset-bottom)]"
    >
      {/* Direct Symbolic Verdict Popover right above the dock (zero chat bubble clutter!) */}
      {!isClosed && inlineVerdict ? (
        <div
          data-testid="dock-symbolic-verdict"
          data-epistemic={inlineVerdict.reply.status === "unknown" ? "unverified_note" : "rule_verified"}
          className="v19-elevated mx-auto mb-2 flex max-w-[780px] flex-wrap items-center justify-between gap-2 rounded-[12px] px-4 py-2.5 text-cap animate-enter"
        >
          <div className="flex min-w-0 items-start gap-2">
            {inlineVerdict.reply.status === "valid" ? (
              <CheckCircle2 size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-verified" />
            ) : (
              <XCircle size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-vermilion" />
            )}
            <div className="min-w-0">
              <p className="font-semibold text-text">{inlineVerdict.reply.summary}</p>
              <p className="text-micro text-text-2">
                {inlineVerdict.reply.witnessText ?? inlineVerdict.reply.detail}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onOpenScratchWithExpr ? (
              <button
                type="button"
                onClick={() => {
                  onOpenScratchWithExpr(inlineVerdict.left, inlineVerdict.right);
                  setInlineVerdict(null);
                }}
                className="rounded-pill bg-studio-pine-soft px-2.5 py-1 text-micro font-semibold text-studio-pine hover:opacity-85"
              >
                在活草稿展开 →
              </button>
            ) : null}
            <button
              type="button"
              aria-label="关闭验算条"
              onClick={() => setInlineVerdict(null)}
              className="inline-flex size-7 items-center justify-center rounded-pill text-text-3 hover:text-text"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* 2px Optical Progress Silk on Mobile */}
      {!isClosed ? (
        <div aria-hidden="true" className="h-[2px] w-full overflow-hidden bg-transparent md:hidden">
          <div
            style={{
              transform: `scaleX(${Math.max(0.08, Math.min(1, silkPct / 100))})`,
              transformOrigin: "left center",
            }}
            className="h-full w-full bg-studio-pine transition-transform duration-150"
          />
        </div>
      ) : null}

      {/* Mobile 390px Expandable 5-Stop Optical Lens Popover */}
      {mobileLensMenuOpen && !isClosed ? (
        <div
          role="menu"
          data-testid="mobile-optical-lens-popover"
          className="v19-elevated mx-3 mb-2 flex flex-wrap items-center justify-between gap-1.5 rounded-[12px] p-2 md:hidden"
        >
          {MOBILE_OPTICAL_STOPS.map(stop => {
            const active =
              stop.id === "Z2_SKELETON"
                ? lens === "Z2_LIVING_BOOK" && zoom < 0.68
                : stop.id === "Z2_FULL"
                  ? lens === "Z2_LIVING_BOOK" && zoom >= 0.68
                  : lens === stop.id;
            return (
              <button
                key={stop.id}
                type="button"
                role="menuitem"
                data-testid={`mobile-zoom-${stop.id}`}
                onClick={() => {
                  onUserSetZoom(stop.zoom);
                  setMobileLensMenuOpen(false);
                }}
                className={`min-h-10 flex-1 rounded-pill px-2.5 text-cap font-medium transition-colors ${
                  active
                    ? "bg-studio-pine text-studio-on-pine"
                    : "bg-studio-well text-text-2 hover:text-text"
                }`}
              >
                {stop.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Mobile 390px Expandable Command / Premise Drawer */}
      {mobileDirectorOpen ? (
        <>
          <button
            type="button"
            aria-label="收起指令抽屉"
            onClick={() => setMobileDirectorOpen(false)}
            className="fixed inset-0 z-20 bg-ink/20 md:hidden"
          />
          <div
            data-testid="mobile-director-drawer"
            className="v19-elevated relative z-30 mx-3 mb-2 max-h-[42dvh] space-y-2 overflow-y-auto rounded-[14px] p-3 md:hidden"
          >
            <div className="flex items-center justify-between gap-2 text-cap">
              <span className={isClosed ? "font-medium text-warn" : "font-medium text-studio-pine"}>
                {subtitle}
              </span>
              <button
                type="button"
                aria-label="收起抽屉"
                onClick={() => setMobileDirectorOpen(false)}
                className="inline-flex size-8 items-center justify-center rounded-pill text-text-3 hover:text-text"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label="移动端输入算式验等价或学习指令"
                placeholder={directorPlaceholderForFocal(focal, isClosed, true)}
                className="min-h-10 flex-1 rounded-ctl bg-studio-well px-3 text-ui text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
              />
              <button
                type="submit"
                disabled={busy || inlineBusy || !draft.trim()}
                className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-pill bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine disabled:opacity-40"
              >
                <span>{busy || inlineBusy ? "核算中" : isClosed ? "问思路" : "执行"}</span>
              </button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {dynamicSuggestions.map(chip => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={busy || inlineBusy}
                  onClick={() => void submitText(chip.prompt)}
                  className="min-h-8 rounded-pill bg-studio-well px-3 text-micro font-medium text-text-2"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {/* Mobile 390px Single 48px Safe-Area Thumb Dock (<=92px total fixed chrome!) */}
      <div className="mx-auto flex h-[48px] items-center justify-between gap-1.5 px-3 md:hidden">
        {!isClosed ? (
          <button
            type="button"
            data-testid="mobile-optical-dock-trigger"
            aria-expanded={mobileLensMenuOpen}
            onClick={() => {
              setMobileDirectorOpen(false);
              setMobileLensMenuOpen(v => !v);
            }}
            className="inline-flex min-h-11 items-center gap-1 rounded-pill bg-studio-well px-3 text-cap font-semibold text-studio-pine"
          >
            <span>{currentMobileLensLabel(lens, zoom)}</span>
            <ChevronUp
              size={13}
              aria-hidden="true"
              className={`transition-transform duration-150 ${mobileLensMenuOpen ? "rotate-180" : ""}`}
            />
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 truncate text-cap font-medium text-warn">
            <Shield size={13} aria-hidden="true" className="shrink-0" />
            <span className="truncate">闭卷保护中</span>
          </span>
        )}

        <div className="flex items-center gap-1.5">
          {!isClosed && onToggleCompanion ? (
            <button
              type="button"
              data-testid="mobile-companion-btn"
              onClick={() => {
                setMobileDirectorOpen(false);
                setMobileLensMenuOpen(false);
                onToggleCompanion();
              }}
              className={`inline-flex min-h-11 items-center gap-1 rounded-pill px-3 text-cap font-medium ${
                companionOpen ? "bg-studio-pine-soft text-studio-pine" : "bg-studio-well text-text-2"
              }`}
            >
              <PanelRightOpen size={14} aria-hidden="true" />
              <span>工作舱</span>
            </button>
          ) : null}

          <button
            type="button"
            data-testid="mobile-capture-btn"
            aria-label="拍题或粘贴公式"
            onClick={onOpenCapture}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text"
          >
            <Camera size={17} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="mobile-director-trigger"
            aria-expanded={mobileDirectorOpen}
            onClick={() => {
              setMobileLensMenuOpen(false);
              setMobileDirectorOpen(v => !v);
            }}
            className="inline-flex min-h-11 items-center gap-1 rounded-pill bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine"
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>{isClosed ? "问思路" : "指令"}</span>
          </button>
        </div>
      </div>

      {/* Desktop >=768px On-Focus Whisper Suggestions (0px at rest!) */}
      {desktopFocused && !draft.trim() ? (
        <div
          onMouseDown={e => e.preventDefault()}
          className="mx-auto hidden max-w-[1220px] items-center justify-end gap-1.5 px-6 pb-1 pt-1.5 md:flex"
        >
          <span className="text-micro text-text-3">快捷实算或调度：</span>
          {dynamicSuggestions.map(chip => (
            <button
              key={chip.label}
              type="button"
              disabled={busy || inlineBusy}
              onClick={() => {
                setDesktopFocused(false);
                void submitText(chip.prompt);
              }}
              className="rounded-pill bg-studio-well px-2.5 py-1 text-micro font-medium text-text-2 transition-colors hover:text-studio-pine"
            >
              {chip.label}
            </button>
          ))}
        </div>
      ) : null}

      {/* Desktop >=768px De-Chatified Spatial Command & Symbolic Dock */}
      <div className="mx-auto hidden min-h-[48px] max-w-[1220px] items-center gap-x-2.5 px-6 py-1.5 md:flex">
        {!isClosed && onOpenCommandPalette ? (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-pill bg-studio-well px-2.5 text-micro font-medium text-text-2 hover:text-studio-pine"
          >
            <Search size={12} aria-hidden="true" />
            <span>考点</span>
            <kbd className="font-mono text-[10px] text-text-3">⌘K</kbd>
          </button>
        ) : null}

        <div
          data-testid="director-subtitle"
          className={`flex min-w-0 max-w-[270px] items-center gap-1.5 text-cap ${
            isClosed ? "font-medium text-warn" : "font-medium text-studio-pine"
          }`}
        >
          {isClosed ? (
            <Shield size={13} aria-hidden="true" className="shrink-0" />
          ) : (
            <Sigma size={13} aria-hidden="true" className="shrink-0" />
          )}
          <span className="truncate">{subtitle}</span>
        </div>

        <form onSubmit={handleSubmit} className="flex min-w-[200px] flex-1 items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onFocus={() => setDesktopFocused(true)}
            onBlur={() => setDesktopFocused(false)}
            onKeyDown={handleKeyDown}
            aria-label="输入算式验等价或下达学习指令"
            placeholder={directorPlaceholderForFocal(focal, isClosed, false)}
            className="min-h-8 w-full rounded-ctl bg-transparent px-1.5 text-ui text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
          <button
            type="submit"
            data-testid="director-submit-btn"
            disabled={busy || inlineBusy || !draft.trim()}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-pill bg-studio-pine px-3 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:bg-studio-well disabled:text-text-3 disabled:opacity-100"
          >
            <span>{busy || inlineBusy ? "核算中" : isClosed ? "问思路" : "执行"}</span>
            <CornerDownLeft size={12} aria-hidden="true" />
          </button>
        </form>

        {!isClosed && onQuickCompare ? (
          <button
            type="button"
            title="与相邻易混知识点双栏对比"
            onClick={onQuickCompare}
            className="hidden min-h-8 shrink-0 items-center gap-1 rounded-pill px-2.5 text-micro font-medium text-text-2 hover:bg-studio-well hover:text-studio-pine xl:inline-flex"
          >
            <ArrowLeftRight size={12} aria-hidden="true" />
            <span>对比</span>
          </button>
        ) : null}

        {!isClosed && onToggleCompanion ? (
          <button
            type="button"
            onClick={onToggleCompanion}
            className={`hidden min-h-8 shrink-0 items-center gap-1 rounded-pill px-2.5 text-micro font-medium md:inline-flex lg:hidden ${
              companionOpen ? "bg-studio-pine-soft text-studio-pine" : "bg-studio-well text-text-2"
            }`}
          >
            <PanelRightOpen size={12} aria-hidden="true" />
            <span>工作舱{companionBadgeCount > 0 ? ` (${companionBadgeCount})` : ""}</span>
          </button>
        ) : null}
      </div>
    </footer>
  );
}
