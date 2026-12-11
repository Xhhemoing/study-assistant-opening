"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  BookmarkPlus,
  Check,
  Columns2,
  FileText,
  HelpCircle,
  NotebookPen,
  Plus,
  QrCode,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { BoundedCompanionRail, type CompanionMessageItem } from "@aistudy/ui";
import type { StudioActiveContext, StudioAgentReply, StudioGroundedSourceChunk } from "./studio-agent-service";
import type {
  StudioCitationItem,
  StudioNoteAnchor,
  StudioNoteBlock,
  StudioParkedQuestion,
} from "./studio-local-store";

export type FloatingDrawerTab = "ask" | "notes" | "doubts" | "qr";

type StudyReplyItem = Readonly<{
  id: string;
  role: "user" | "assistant";
  title?: string;
  body: string;
  citations?: readonly StudioCitationItem[];
}>;

export type StudioFloatingCapsuleProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drawerTab: FloatingDrawerTab;
  onChangeDrawerTab: (tab: FloatingDrawerTab) => void;
  /** "workbench" enforces anti-spoiler workbench companion; "study" uses live reading/video context + user uploaded materials */
  contextMode: "workbench" | "study";
  contextLabel: string;
  activeContext: StudioActiveContext;
  currentAnchor: StudioNoteAnchor;
  groundedSources: readonly StudioGroundedSourceChunk[];
  groundedMaterialCount: number;
  // Workbench anti-spoiler companion + QR props
  qrStatusText: string;
  qrUploadUrl?: string | null;
  perfReadout: string;
  qrDisabled?: boolean;
  onRefreshQr?: () => void;
  onLocalFilePick?: (file: File) => void;
  messages: readonly CompanionMessageItem[];
  asking: boolean;
  onAskWorkbench: (question: string) => void;
  // In-place course-scoped Notes & Parked Doubts
  courseNotes: readonly StudioNoteBlock[];
  onAddNote: (cue: string, body: string, anchor: StudioNoteAnchor) => void;
  onInternalizeNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onJumpToAnchor: (anchor: StudioNoteAnchor) => void;
  parkedQuestions: readonly StudioParkedQuestion[];
  onAddParkedQuestion: (text: string, contextLabel: string, anchor: StudioNoteAnchor) => void;
  onToggleResolveQuestion: (id: string) => void;
  onDeleteParkedQuestion: (id: string) => void;
  onExpandFullSplitAgent: () => void;
  showQrShortcut?: boolean;
};

/**
 * V14 Kyoto Vellum Non-Intrusive Multi-Tool Study Drawer:
 * - Resting state is STILL 1 single quiet pill (`✦ 伴学 · 笔记`), keeping 90%+ warm paper breathing room.
 * - Expands into an in-place side drawer for:
 *   1) 随页问 (context-aware & grounded in user-uploaded course materials; anti-spoiler on workbench!)
 *   2) 随页记 (in-place note-taking anchored to the current chapter / video timestamp / problem without switching tabs!)
 *   3) 记疑 (V10.8 Park Question so off-track doubts never break study flow)
 *   4) 扫码纸稿 (120s Paper-QR uploader on workbench)
 */
export function StudioFloatingCapsule({
  open,
  onOpenChange,
  drawerTab,
  onChangeDrawerTab,
  contextMode,
  contextLabel,
  activeContext,
  currentAnchor,
  groundedSources,
  groundedMaterialCount,
  qrStatusText,
  qrUploadUrl,
  perfReadout,
  qrDisabled,
  onRefreshQr,
  onLocalFilePick,
  messages,
  asking,
  onAskWorkbench,
  courseNotes,
  onAddNote,
  onInternalizeNote,
  onDeleteNote,
  onJumpToAnchor,
  parkedQuestions,
  onAddParkedQuestion,
  onToggleResolveQuestion,
  onDeleteParkedQuestion,
  onExpandFullSplitAgent,
  showQrShortcut = false,
}: StudioFloatingCapsuleProps) {
  // Study-plane context-aware Q&A state
  const [studyInput, setStudyInput] = useState("");
  const [studyBusy, setStudyBusy] = useState(false);
  const [studyFeed, setStudyFeed] = useState<StudyReplyItem[]>([]);

  // In-place note composer state
  const [noteCue, setNoteCue] = useState("");
  const [noteBody, setNoteBody] = useState("");

  // Park question state
  const [doubtText, setDoubtText] = useState("");

  const unresolvedCount = parkedQuestions.filter(q => !q.resolved).length;

  async function askStudyContext(rawQuestion: string) {
    const clean = rawQuestion.trim();
    if (!clean || studyBusy) return;
    setStudyInput("");
    setStudyFeed(prev => [...prev.slice(-8), { id: `su-${Date.now()}`, role: "user", body: clean }]);
    setStudyBusy(true);
    try {
      const res = await fetch("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "agent_ask",
          prompt: clean,
          peerView: activeContext.view,
          activeContext,
          groundedSources: groundedSources.slice(0, 12),
        }),
      });
      if (!res.ok) throw new Error("STUDY_ASK_FAIL");
      const reply = (await res.json()) as StudioAgentReply;
      setStudyFeed(prev => [
        ...prev.slice(-8),
        {
          id: `sa-${Date.now()}`,
          role: "assistant",
          title: reply.title,
          body: reply.body,
          citations: reply.citations,
        },
      ]);
    } catch {
      setStudyFeed(prev => [
        ...prev.slice(-8),
        {
          id: `se-${Date.now()}`,
          role: "assistant",
          body: "随页问答暂时未连通，你可以先把问题收进「记疑」或记在「随页记」里。",
        },
      ]);
    } finally {
      setStudyBusy(false);
    }
  }

  function handleSaveNote(e: FormEvent) {
    e.preventDefault();
    const cleanBody = noteBody.trim();
    if (!cleanBody) return;
    onAddNote(noteCue.trim() || contextLabel.slice(0, 20), cleanBody, currentAnchor);
    setNoteCue("");
    setNoteBody("");
  }

  function handleParkDoubt(e: FormEvent) {
    e.preventDefault();
    const clean = doubtText.trim();
    if (!clean) return;
    onAddParkedQuestion(clean, contextLabel, currentAnchor);
    setDoubtText("");
  }

  return (
    <div
      data-testid="floating-study-capsule-host"
      className="fixed bottom-[70px] right-4 z-30 flex flex-col items-end gap-2.5 md:bottom-5 md:right-6"
    >
      {open ? (
        <aside
          data-testid="floating-study-popover"
          aria-label="随页伴学、笔记与记疑抽屉"
          className="studio-v13-capsule flex w-[min(416px,calc(100vw-24px))] max-h-[76dvh] flex-col overflow-hidden rounded-panel"
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-ui font-semibold text-text">
                <Sparkles size={13} aria-hidden="true" className="shrink-0 text-studio-pine" />
                <span className="truncate">{contextLabel}</span>
              </div>
              {groundedMaterialCount > 0 ? (
                <p
                  data-testid="capsule-grounding-indicator"
                  className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-studio-pine"
                >
                  <FileText size={11} aria-hidden="true" />
                  <span>正参考你上传的 {groundedMaterialCount} 份本课资料</span>
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="toggle-split-btn"
                onClick={() => {
                  onOpenChange(false);
                  onExpandFullSplitAgent();
                }}
                className="hidden min-h-7 items-center gap-1 rounded-md px-2 text-cap font-medium text-studio-pine hover:bg-studio-pine-soft lg:inline-flex"
              >
                <Columns2 size={12} aria-hidden="true" />
                <span>展开双栏</span>
              </button>
              <button
                type="button"
                aria-label="收起伴学笔记抽屉"
                onClick={() => onOpenChange(false)}
                className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md text-text-2 hover:bg-studio-well hover:text-text"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Drawer Tabs: 随页问 | 随页记 | 记疑 | (扫码纸稿 on workbench) */}
          <div
            role="tablist"
            aria-label="随页工具切换"
            className="flex items-center gap-1 border-b border-line bg-studio-well/55 px-3 py-1.5"
          >
            {(
              [
                { id: "ask" as const, label: "随页问", icon: Sparkles },
                { id: "notes" as const, label: `随页记 (${courseNotes.length})`, icon: NotebookPen },
                { id: "doubts" as const, label: unresolvedCount > 0 ? `记疑 (${unresolvedCount})` : "记疑", icon: HelpCircle },
                ...(showQrShortcut ? [{ id: "qr" as const, label: "扫码纸稿", icon: QrCode }] : []),
              ] as const
            ).map(t => {
              const Icon = t.icon;
              const active = drawerTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  data-testid={`capsule-tab-${t.id}`}
                  aria-selected={active}
                  onClick={() => onChangeDrawerTab(t.id)}
                  className={`inline-flex min-h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                    active ? "bg-surface text-studio-pine shadow-card" : "text-text-2 hover:text-text"
                  }`}
                >
                  <Icon size={12} aria-hidden="true" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto p-3.5">
            {drawerTab === "ask" && contextMode === "workbench" ? (
              <BoundedCompanionRail
                activeTab="ask"
                onChangeTab={tab => onChangeDrawerTab(tab === "qr" ? "qr" : "ask")}
                qrStatusText={qrStatusText}
                qrUploadUrl={qrUploadUrl}
                perfReadout={perfReadout}
                qrDisabled={qrDisabled}
                onRefreshQr={onRefreshQr}
                onLocalFilePick={onLocalFilePick}
                messages={messages}
                asking={asking}
                onAsk={onAskWorkbench}
              />
            ) : drawerTab === "qr" && showQrShortcut ? (
              <BoundedCompanionRail
                activeTab="qr"
                onChangeTab={tab => onChangeDrawerTab(tab === "qr" ? "qr" : "ask")}
                qrStatusText={qrStatusText}
                qrUploadUrl={qrUploadUrl}
                perfReadout={perfReadout}
                qrDisabled={qrDisabled}
                onRefreshQr={onRefreshQr}
                onLocalFilePick={onLocalFilePick}
                messages={messages}
                asking={asking}
                onAsk={onAskWorkbench}
              />
            ) : drawerTab === "ask" ? (
              <div data-testid="study-context-qa" className="space-y-3">
                {studyFeed.length === 0 ? (
                  <div className="rounded-ctl bg-studio-well/75 p-3 text-ui leading-relaxed text-text-2">
                    <p className="font-medium text-text">直接问眼前这一节的疑问</p>
                    <p className="mt-1 text-cap">
                      我会结合当前页面「{contextLabel}」
                      {groundedMaterialCount > 0
                        ? `与你上传的 ${groundedMaterialCount} 份本课资料`
                        : "（在资料手记上传讲义后可优先引用你的资料）"}
                      作答，不打断你当前的阅读进度。
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5" aria-live="polite">
                    {studyFeed.map(item =>
                      item.role === "user" ? (
                        <div
                          key={item.id}
                          className="ml-auto max-w-[88%] rounded-ctl bg-studio-pine-soft px-3 py-2 text-ui text-text"
                        >
                          {item.body}
                        </div>
                      ) : (
                        <article
                          key={item.id}
                          data-testid="study-qa-reply"
                          className="space-y-2 rounded-ctl border border-line bg-surface p-3"
                        >
                          {item.title ? (
                            <p className="text-cap font-semibold text-studio-pine">{item.title}</p>
                          ) : null}
                          <p className="whitespace-pre-line font-serif text-ui leading-relaxed text-text">
                            {item.body}
                          </p>
                          {item.citations && item.citations.length > 0 ? (
                            <div data-testid="study-qa-citations" className="space-y-1 border-t border-line pt-2">
                              {item.citations.map((c, idx) => (
                                <p
                                  key={`${item.id}-c-${idx}`}
                                  className="rounded-sm bg-studio-pine-soft/65 px-2 py-1 text-[11px] font-medium text-studio-pine"
                                >
                                  {c.origin === "textbook" ? "引自课程原典" : "引自你上传的"}《{c.sourceTitle} · {c.heading}》
                                </p>
                              ))}
                            </div>
                          ) : null}
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                onAddNote(
                                  item.title?.slice(0, 18) || contextLabel.slice(0, 18),
                                  item.body.slice(0, 260),
                                  currentAnchor,
                                )
                              }
                              className="inline-flex min-h-7 items-center gap-1 rounded-sm px-2 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-studio-pine"
                            >
                              <BookmarkPlus size={11} aria-hidden="true" />
                              <span>收进随页记</span>
                            </button>
                          </div>
                        </article>
                      ),
                    )}
                  </div>
                )}

                <form
                  onSubmit={e => {
                    e.preventDefault();
                    void askStudyContext(studyInput);
                  }}
                  className="flex items-center gap-1.5 border-t border-line pt-2.5"
                >
                  <input
                    type="text"
                    data-testid="study-qa-input"
                    value={studyInput}
                    onChange={e => setStudyInput(e.target.value)}
                    placeholder="问这一节或已传资料里的疑问…"
                    aria-label="随页提问输入框"
                    className="min-h-9 flex-1 rounded-ctl border border-line-strong bg-surface px-3 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <button
                    type="submit"
                    data-testid="study-qa-send"
                    disabled={studyBusy || !studyInput.trim()}
                    aria-label="发送随页提问"
                    className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-ctl bg-studio-pine text-studio-on-pine disabled:bg-studio-well disabled:text-text-2"
                  >
                    <Send size={13} aria-hidden="true" />
                  </button>
                </form>
              </div>
            ) : drawerTab === "notes" ? (
              <div data-testid="in-place-notes-pane" className="space-y-3">
                <form onSubmit={handleSaveNote} className="space-y-2 rounded-ctl bg-studio-well/65 p-3">
                  <div className="flex items-center justify-between gap-2 text-cap text-text-2">
                    <span className="font-medium text-text">边学边记 · 自动记录原处</span>
                    <span className="truncate text-[11px] text-studio-pine">{contextLabel}</span>
                  </div>
                  <input
                    type="text"
                    data-testid="inplace-note-cue"
                    value={noteCue}
                    onChange={e => setNoteCue(e.target.value)}
                    placeholder="关键词 / 提示词（可选）"
                    aria-label="随页笔记关键词"
                    className="min-h-8 w-full rounded-md border border-line bg-surface px-2.5 text-cap text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <textarea
                    rows={2}
                    data-testid="inplace-note-body"
                    value={noteBody}
                    onChange={e => setNoteBody(e.target.value)}
                    placeholder="不用切页，直接写下这节的前提、口诀或自己的理解…"
                    aria-label="随页笔记正文"
                    className="w-full resize-none rounded-md border border-line-strong bg-surface p-2 font-serif text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      data-testid="inplace-note-save"
                      disabled={!noteBody.trim()}
                      className="inline-flex min-h-8 items-center gap-1 rounded-md bg-studio-pine px-3 text-cap font-medium text-studio-on-pine disabled:bg-studio-well disabled:text-text-2"
                    >
                      <Plus size={12} aria-hidden="true" />
                      <span>记在本课笔记</span>
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  {courseNotes.length === 0 ? (
                    <p className="py-4 text-center text-cap text-text-2">当前课程还没有笔记，上方写一句立刻记下来。</p>
                  ) : (
                    courseNotes.slice(0, 12).map(n => (
                      <article
                        key={n.id}
                        data-testid="inplace-note-item"
                        className={`rounded-ctl border p-2.5 ${
                          n.author === "ai"
                            ? "border-studio-pine-border bg-studio-pine-soft/35"
                            : "border-line bg-surface"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="truncate text-ui font-semibold text-text">{n.cue}</strong>
                          <span className="shrink-0 text-[11px] text-text-3">
                            {n.author === "ai" ? "AI 摘录" : "我的表达"}
                          </span>
                        </div>
                        <p className="mt-1 font-serif text-ui leading-relaxed text-text">{n.body}</p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-line pt-1.5 text-[11px] text-text-3">
                          <span className="truncate">{n.sourceLabel ?? "本课笔记"}</span>
                          <div className="flex items-center gap-1.5">
                            {n.anchor ? (
                              <button
                                type="button"
                                data-testid={`note-jump-${n.id}`}
                                onClick={() => onJumpToAnchor(n.anchor!)}
                                className="inline-flex items-center gap-0.5 rounded-sm bg-studio-well px-1.5 py-0.5 font-medium text-studio-pine hover:bg-studio-pine-soft"
                              >
                                <span>回原处</span>
                                <ArrowUpRight size={10} aria-hidden="true" />
                              </button>
                            ) : null}
                            {n.author === "ai" ? (
                              <button
                                type="button"
                                onClick={() => onInternalizeNote(n.id)}
                                className="inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 font-medium text-studio-pine hover:bg-studio-pine-soft"
                              >
                                <Check size={10} aria-hidden="true" />
                                <span>内化</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              aria-label="删除笔记"
                              onClick={() => onDeleteNote(n.id)}
                              className="rounded p-0.5 hover:bg-studio-well hover:text-text"
                            >
                              <Trash2 size={11} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </article>
                    ))
                  )}
                </div>
              </div>
            ) : (
              /* Park Questions (V10.8 记疑) */
              <div data-testid="parked-doubts-pane" className="space-y-3">
                <form onSubmit={handleParkDoubt} className="space-y-2 rounded-ctl bg-studio-well/65 p-3">
                  <p className="text-cap text-text-2">
                    学到一半突然冒出跑偏但重要的问题？先 1 秒暂存下来，不打断眼下进度，待会再清。
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="park-doubt-input"
                      value={doubtText}
                      onChange={e => setDoubtText(e.target.value)}
                      placeholder="例如：开区间上为什么不能套闭区间定理？"
                      aria-label="暂存疑问输入"
                      className="min-h-9 flex-1 rounded-md border border-line-strong bg-surface px-2.5 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                    />
                    <button
                      type="submit"
                      data-testid="park-doubt-submit"
                      disabled={!doubtText.trim()}
                      className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md bg-studio-pine px-3 text-cap font-medium text-studio-on-pine disabled:bg-studio-well disabled:text-text-2"
                    >
                      <span>记疑</span>
                    </button>
                  </div>
                </form>

                {parkedQuestions.length === 0 ? (
                  <p className="py-4 text-center text-cap text-text-2">本课暂无待解疑问，专注推进就好。</p>
                ) : (
                  <div className="space-y-2">
                    {parkedQuestions.map(q => (
                      <div
                        key={q.id}
                        data-testid="parked-doubt-item"
                        className={`space-y-1.5 rounded-ctl border p-2.5 ${
                          q.resolved ? "border-line bg-studio-well/40 opacity-70" : "border-line bg-surface"
                        }`}
                      >
                        <p className={`text-ui font-medium ${q.resolved ? "line-through text-text-2" : "text-text"}`}>
                          {q.text}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-text-3">
                          <span className="truncate">{q.contextLabel}</span>
                          <div className="flex items-center gap-1.5">
                            {!q.resolved ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onChangeDrawerTab("ask");
                                  if (contextMode === "workbench") {
                                    onAskWorkbench(q.text);
                                  } else {
                                    void askStudyContext(q.text);
                                  }
                                }}
                                className="rounded-sm bg-studio-pine-soft px-2 py-0.5 font-medium text-studio-pine hover:opacity-90"
                              >
                                现在问 AI
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => onToggleResolveQuestion(q.id)}
                              className="rounded-sm bg-studio-well px-2 py-0.5 font-medium text-text hover:text-studio-pine"
                            >
                              {q.resolved ? "重新打开" : "已搞懂"}
                            </button>
                            <button
                              type="button"
                              aria-label="删除这条疑问"
                              onClick={() => onDeleteParkedQuestion(q.id)}
                              className="rounded p-0.5 hover:bg-studio-well hover:text-text"
                            >
                              <Trash2 size={11} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      ) : null}

      {/* Quiet Single V16 UI v3 × V10.8 Floating Glass Capsule (STILL 1 serene pill at rest) */}
      <button
        type="button"
        data-testid="floating-capsule-ask-btn"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
          open
            ? "keycap-ink"
            : "studio-v13-capsule text-text hover:text-studio-pine"
        }`}
      >
        <Sparkles size={13} aria-hidden="true" className={open ? "" : "text-studio-pine"} />
        <span>{showQrShortcut ? "伴学 · 笔记 · 纸稿" : "随页伴学 · 笔记"}</span>
        {unresolvedCount > 0 ? (
          <span
            className={`rounded-pill px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
              open ? "bg-surface/20 text-studio-on-pine" : "bg-ocr-uncertain-soft text-ocr-uncertain"
            }`}
          >
            {unresolvedCount} 疑
          </span>
        ) : null}
      </button>
    </div>
  );
}
