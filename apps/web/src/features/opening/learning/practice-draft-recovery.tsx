"use client";

import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useRef, useState } from "react";
import { copyTextToClipboard } from "../../../lib/clipboard";
import type { PracticeContinuity, PracticeDraft } from "./practice-draft";

/** Keep the raw answer accessible even when the old material can no longer be resumed. */
export function PracticeDraftRecovery({ courseId, answer, recorded, pending, resumeDisabled = false, onResume }: {
  courseId: string; answer: string; recorded?: boolean; pending: boolean; resumeDisabled?: boolean; onResume: () => void;
}) {
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const [copyNotice, setCopyNotice] = useState("");
  async function copyAnswer() {
    answerRef.current?.select();
    const ok = await copyTextToClipboard(answer);
    if (ok) {
      setCopyNotice("已复制原答案。");
    } else {
      answerRef.current?.select();
      setCopyNotice("已选中原答案，请按 Ctrl+C 或 ⌘C 复制。");
    }
  }
  return <div className="space-y-3">
    <p className="text-sm text-text-2" role="status">
      {recorded ? "已找到这次提交的原稿，打开后可以核对反馈。" : "已找回未完成的练习，可以接着作答。"}
    </p>
    {answer ? <label className="block text-sm text-text-2">原答案（可选中复制）
      <textarea ref={answerRef} readOnly value={answer} rows={4} className="mt-1 w-full rounded border border-text-3 bg-bg px-3 py-2" />
    </label> : null}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={pending || resumeDisabled} onClick={onResume} className="rounded bg-ink px-3 py-2 text-sm text-on-ink disabled:opacity-50">{pending ? "正在读取…" : recorded ? "打开作答反馈" : "继续此练习"}</button>
      {answer ? <button type="button" onClick={() => void copyAnswer()} className="rounded border border-line px-3 py-2 text-sm text-text">复制原答案</button> : null}
      <Link href={`/opening/courses/${courseId}#course-learning-records`} className="text-sm text-accent underline underline-offset-4">查看课程历史</Link>
    </div>
    {copyNotice ? <p className="text-xs text-text-2" role="status">{copyNotice}</p> : null}
  </div>;
}

/** Switching keeps the old answer/request intact; server records are re-read after resuming. */
export function PracticeDraftShelf({ continuity, allowAnother = true, onRestore }: {
  continuity: PracticeContinuity; allowAnother?: boolean; onRestore?: (draft: PracticeDraft) => void;
}) {
  const { draft, drafts, ready, loadError, switchError, reload, restore, startAnother } = continuity;
  const archived = drafts.filter(value => value.id !== draft.id);
  const submitted = archived.filter(value => value.observationId).length;
  const heading = submitted === 0 ? "未完成的练习" : submitted === archived.length ? "已交原稿" : "草稿和已交原稿";
  const hasCurrentWork = Boolean(draft.start || draft.submission || draft.fields.answer || draft.fields.stem || draft.fields.sourceId || draft.fields.skillLabel);
  return <div className="space-y-3">
    {loadError ? <div className="space-y-2" role="alert"><p className="text-sm text-danger">{loadError}</p><button type="button" onClick={reload} className="rounded border border-line px-3 py-2 text-sm">重新读取练习</button></div> : null}
    {switchError ? <p className="text-sm text-danger" role="alert">{switchError}</p> : null}
    {ready && allowAnother && hasCurrentWork ? <button type="button" onClick={() => startAnother()} className="rounded border border-line px-3 py-2 text-sm text-text">保留答案，开始其他练习</button> : null}
    {ready && archived.length ? <details className="rounded border border-line px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-text">{heading}（{archived.length}）</summary>
      <p className="mt-2 text-xs leading-6 text-text-3">切换练习时会保留当前答案。</p>
      <ul className="mt-3 space-y-4">{archived.map((saved, index) => <li key={saved.id} className="space-y-2 border-t border-line pt-3">
        <p className="text-sm font-medium text-text">
          {saved.observationId ? "已提交" : "草稿"} {index + 1} · {saved.fields.skillLabel || "矩阵练习"}{saved.fields.skillLabel ? "" : ` · 第 ${saved.fields.matrixVariant + 1} 组`}</p>
        {saved.fields.stem ? <p className="whitespace-pre-wrap break-words text-xs text-text-2">{saved.fields.stem}</p> : null}
        {saved.fields.answer ? <label className="block text-xs text-text-2">保留的原答案（可选中复制）<textarea readOnly value={saved.fields.answer} rows={3} className="mt-1 w-full rounded border border-text-3 bg-bg px-3 py-2 text-sm" /></label> : <p className="text-xs text-text-3">尚未填写答案，已保留原练习和保存请求。</p>}
        <button type="button" onClick={() => onRestore ? onRestore(saved) : restore(saved.id)} className="rounded border border-line px-3 py-2 text-sm text-text">
          {saved.observationId ? "查看这次作答" : "继续这次练习"}
        </button>
      </li>)}</ul>
    </details> : null}
  </div>;
}
