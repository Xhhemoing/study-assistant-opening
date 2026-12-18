"use client";

import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useEffect, useId, useMemo, useState } from "react";
import type { LearningAttempt } from "@aistudy/contracts";
import { createEditorApi } from "../editor/editor-api";
import { libraryNotePath } from "../editor/library-paths";
import { AssistantView } from "../assistant/assistant-view";
import { studyConversationIdentity, type StudyConversationContext } from "../assistant/study-conversation-context";
import { textareaClass, ui } from "../design/ui";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { associateStudyNote, hasExistingStudyNote, readStudyNote, saveStudyNote, subscribeStudyNote, writeStudyNote, type StudyNoteDraft } from "./study-note-draft";
import { StudyNoteComposer } from "../learning-links/study-note-composer";
import { AssetLearningLinks } from "../learning-links/asset-learning-links";
import {
  resolveCompanionSessionContext,
  toCompanionPromptRequest,
  type SelectionAskRequest,
} from "./selection-ask-payload";

const QUESTION_QUICK_PILLS = [
  {
    id: "first-step",
    label: "只给第 1 步方向",
    prompt: "请严格防剧透：不要直接给出最终答案或完整解法，只点破我这道题第 1 步该往哪个定理、条件或状态切入，等我继续算。",
  },
  {
    id: "missing-premise",
    label: "查我漏了哪条前提",
    prompt: "请先不给完整正解，帮我核对我的原答案里是否漏掉了关键前提、边界条件或定义域限制，只指出问题位置。",
  },
  {
    id: "min-counterexample",
    label: "构造最小边界反例",
    prompt: "请先不要剧透标准答案，针对我当前的思路构造一个最简单的具体数字或边界反例，让我自己看出漏洞。",
  },
] as const;

const READING_QUICK_PILLS = [
  {
    id: "plain-premise",
    label: "大白话拆解核心前提",
    prompt: "请用大白话拆解这一段的核心概念与适用前提，讲清它解决什么问题，先别直接套整套标准题解。",
  },
  {
    id: "exam-counterexample",
    label: "举个考场易错反例",
    prompt: "请针对这一页讲义最容易混淆的考点，举一个考场高频易错反例，点明哪一步条件一松就会翻车。",
  },
  {
    id: "no-answer-quiz",
    label: "出 1 道无答案微测题",
    prompt: "请围绕当前讲义内容给我出 1 道考场风格的小微测题，严禁附带答案或解析，等我自己先做再核对。",
  },
] as const;

/** The prompt's tutor must use its real attempt, so delivered help stays in the evidence chain. */
export function StudyContextTools({ context, isQuestion = false, learningAttempt = null, initialQuestion = "", questionBlockedReason, section, askRequest }: {
  context: StudyConversationContext;
  isQuestion?: boolean;
  learningAttempt?: LearningAttempt | null;
  initialQuestion?: string;
  questionBlockedReason?: string;
  section?: "chat" | "notes";
  askRequest?: SelectionAskRequest;
}) {
  const diagnostics = useDiagnosticsEnabled();
  const [tab, setTab] = useState<"question" | "note">("question");
  const [questionVisited, setQuestionVisited] = useState(Boolean(initialQuestion));
  const [quickDraftState, setQuickDraftState] = useState<{ identity: string; text: string } | null>(null);
  const visibleTab = section ? section === "notes" ? "note" : "question" : tab;
  const sessionContext = useMemo(
    () => resolveCompanionSessionContext(context),
    [context],
  );
  const promptRequest = useMemo(
    () => toCompanionPromptRequest(askRequest),
    [askRequest],
  );
  const identity = studyConversationIdentity(sessionContext);
  const quickDraft = quickDraftState?.identity === identity ? quickDraftState.text : "";
  const quickPills = isQuestion ? QUESTION_QUICK_PILLS : READING_QUICK_PILLS;
  const canAsk = !questionBlockedReason && (!isQuestion || Boolean(learningAttempt));
  useEffect(() => { if (promptRequest && canAsk) setQuestionVisited(true); }, [promptRequest, canAsk]);
  return <div className="flex h-full min-h-0 min-w-0 flex-col gap-3">
    <p title={sessionContext.label} className="line-clamp-2 shrink-0 break-words text-xs leading-5 text-text-2">围绕：{sessionContext.label || "当前内容"}{diagnostics && sessionContext.sourceVersion !== undefined ? ` · v${sessionContext.sourceVersion}` : ""}{sessionContext.page ? ` · 指定第 ${sessionContext.page} 页` : ""}</p>
    <div hidden={Boolean(section)} className={section ? "hidden" : "flex flex-wrap gap-2"} aria-label="选择上下文工具">
      <button type="button" className={tab === "question" ? ui.secondary : ui.quiet} aria-pressed={tab === "question"} onClick={() => setTab("question")}>提问</button>
      <button type="button" className={tab === "note" ? ui.secondary : ui.quiet} aria-pressed={tab === "note"} onClick={() => setTab("note")}>记笔记</button>
    </div>
    <div hidden={visibleTab !== "question"} className={visibleTab === "question" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      {!canAsk ? <p className="text-sm leading-7 text-text-2">{questionBlockedReason || "先在题目下保存自己的原答案，再继续提问。之后的辅导会关联本次作答，并记录实际获得的帮助。"}</p> : <>
        {!questionVisited ? (
          <div className="space-y-3">
            <button type="button" className={ui.secondary} onClick={() => setQuestionVisited(true)}>打开此处提问</button>
            <div data-testid="study-context-quick-pills" role="group" aria-label={isQuestion ? "防剧透提问快捷胶囊" : "讲义伴读快捷胶囊"} className="flex flex-wrap gap-2">
              {quickPills.map(pill => (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`study-quick-pill-${pill.id}`}
                  onClick={() => { setQuickDraftState({ identity, text: pill.prompt }); setQuestionVisited(true); }}
                  className="min-h-9 rounded-pill border border-line-strong bg-surface px-3 text-xs font-medium text-text-2 transition-colors hover:border-studio-pine hover:bg-surface-2 hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {questionVisited ? <div className="min-h-0 min-w-0 flex-1" key={identity}><AssistantView embedded startFresh studyContext={sessionContext}
          initialCourseId={sessionContext.courseId} initialSourceIds={learningAttempt?.sourceIds ?? (sessionContext.sourceId ? [sessionContext.sourceId] : [])}
          initialPage={sessionContext.page ?? null} initialDraft={quickDraft || initialQuestion} promptRequest={promptRequest} learningAttempt={learningAttempt ?? undefined} /></div> : null}
      </>}
    </div>
    <div hidden={visibleTab !== "note"} className={visibleTab === "note" ? "min-h-0 flex-1 overflow-y-auto" : "hidden"}><StudyNotePanel key={identity} context={sessionContext} /></div>
  </div>;
}

export function StudyNotePanel({ context }: { context: StudyConversationContext }) {
  const safeContext = useMemo(() => resolveCompanionSessionContext(context), [context]);
  const [legacy, setLegacy] = useState(false), [legacyAvailable, setLegacyAvailable] = useState(false);
  useEffect(() => { setLegacyAvailable(hasExistingStudyNote(safeContext)); }, [safeContext]);
  return <div className="space-y-3">{legacyAvailable ? <div className="space-y-2"><p className="text-xs text-text-3">此前的笔记草稿与未知保存请求仍保留，新入口不会重新发送它。</p><button className={ui.quiet} type="button" onClick={() => setLegacy(value => !value)}>{legacy ? "返回新的理解与关联笔记" : "查看此前笔记草稿或保存结果"}</button></div> : null}{legacy ? <LegacyStudyNotePanel context={safeContext} /> : <StudyNoteComposer context={safeContext} />}</div>;
}

function LegacyStudyNotePanel({ context }: { context: StudyConversationContext }) {
  const [draft, setDraft] = useState<StudyNoteDraft | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [message, setMessage] = useState("");
  const api = useMemo(() => createEditorApi(), []);
  const id = useId();
  useEffect(() => {
    const update = () => setDraft(readStudyNote(context));
    const unsubscribe = subscribeStudyNote(context, update);
    update(); return unsubscribe;
  }, [context]);
  function edit(update: Partial<Pick<StudyNoteDraft, "title" | "text">>) {
    if (!draft || draft.status !== "editing") return;
    const next = { ...draft, ...update };
    setDraft(next);
    setStorageWarning(!writeStudyNote(context, next));
    setMessage("");
  }
  async function save() {
    if (!draft || !draft.title.trim() || !draft.text.trim() || draft.status !== "editing") return;
    const request = saveStudyNote(context, draft, api, associateStudyNote);
    setDraft(readStudyNote(context));
    const result = await request;
    if (result.status === "editing") setMessage("保存未完成，请核对内容后重试。");
  }
  const locked = !draft || draft.status !== "editing";
  return <div className="space-y-3">
    <p className="text-xs leading-6 text-text-3">写下自己的理解，保存后可从笔记回到本次学习和原文。</p>
    <label htmlFor={`${id}-title`} className="block space-y-1 text-xs text-text-2"><span>标题</span><input id={`${id}-title`} className={ui.input} value={draft?.title ?? ""} maxLength={200} disabled={locked} onChange={event => edit({ title: event.target.value })} /></label>
    <label htmlFor={`${id}-text`} className="block space-y-1 text-xs text-text-2"><span>笔记内容</span><textarea id={`${id}-text`} className={`${textareaClass} min-h-48`} value={draft?.text ?? ""} maxLength={20_000} readOnly={locked} onChange={event => edit({ text: event.target.value })} /></label>
    {draft?.status === "editing" ? <button type="button" className={ui.primary} disabled={!draft.title.trim() || !draft.text.trim()} onClick={() => void save()}>保存为笔记</button> : null}
    {draft?.status === "pending" ? <p role="status" className="text-xs text-text-2">正在保存笔记，请保留此处内容…</p> : null}
    {draft?.status === "unknown" ? <p role="alert" className="text-xs leading-6 text-warn">保存结果尚未确认，可能已经保存。原内容已保留，请先检查笔记列表，避免重复创建。</p> : null}
    {draft?.status === "unavailable" ? <p role="alert" className="text-xs leading-6 text-warn">原笔记或保存结果暂时无法读取，已暂停新建。请允许浏览器存储，或检查笔记列表后重新进入。</p> : null}
    {draft?.storageError && draft.status === "editing" ? <p role="alert" className="text-xs leading-6 text-warn">无法保留本次保存请求，尚未发送。原内容仍可编辑和复制；请释放浏览器存储空间后重试。</p> : null}
    {draft?.status === "saved" && draft.documentId ? <div role="status" className="space-y-2 text-xs leading-6 text-accent"><p>{draft.associationFailed ? "笔记已保存，课程关联未确认；文中的学习与原文链接仍保留。" : "笔记已保存。"}</p><Link className={ui.secondary} href={libraryNotePath("/opening/library", draft.documentId)}>打开笔记继续编辑</Link><button type="button" className={ui.quiet} onClick={() => { const next: StudyNoteDraft = { title: `${context.label || "学习"} · 笔记`.slice(0, 200), text: "", status: "editing", documentId: null, associationFailed: false, storageError: false }; setStorageWarning(!writeStudyNote(context, next)); setDraft(next); }}>另记一篇</button></div> : null}
    {message ? <p role="alert" className="text-xs text-danger">{message}</p> : null}
    {storageWarning ? <p role="status" className="text-xs leading-6 text-warn">此浏览器无法保留未保存的笔记。工具切换期间仍保留内容，刷新前请先复制或保存。</p> : null}
    <Link className={ui.quiet} href={`/opening/library?tab=notes${context.courseId ? `&courseId=${encodeURIComponent(context.courseId)}` : ""}`}>查看笔记列表</Link>
    {draft?.status === "saved" && draft.documentId ? <AssetLearningLinks assetType="document" assetId={draft.documentId} /> : null}
  </div>;
}
