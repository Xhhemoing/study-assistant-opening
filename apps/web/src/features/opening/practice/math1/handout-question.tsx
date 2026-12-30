"use client";

import { lazy, Suspense, useRef, useState } from "react";
import { getVerifiedSessionNamespace } from "../../../auth/session-identity";
import { safeStorage } from "../../v3/storage/safe-storage";
import { FormProbe } from "./form-probe";
import { TransitionLink } from "../../v3/motion/view-transition";

const Assistant = lazy(() => import("../../assistant/assistant-view").then(module => ({ default: module.AssistantView })));

type Question = {
  packId: string; itemId: string; label: string; prompt: string; instructions?: string;
  answer: string; reasoning: string; en: boolean; form?: boolean;
};

export function handoutQuestion(q: Question, full: boolean) {
  const request = full
    ? q.en ? "Show the full derivation, including the key condition." : "请解释关键判断，再完整推导。英文题请附卷面英文步骤。"
    : q.en ? "Check just my current step. Give one hint without revealing the answer." : "只检查我写的这一步，给一个提示，不透露答案。";
  return [request, q.prompt, q.instructions && (q.en ? "Exam instructions · " : "考场要求 · ") + q.instructions,
    q.answer.trim() && (q.en ? "My answer · " : "我的作答 · ") + q.answer.trim(),
    q.reasoning.trim() && (q.en ? "My reasoning · " : "我的思路 · ") + q.reasoning.trim()].filter(Boolean).join("\n\n");
}

export function HandoutQuestion({ disabled, onHelp, ...question }: Question & { disabled: boolean; onHelp: () => void }) {
  const { packId, itemId, en, label } = question;
  const namespace = getVerifiedSessionNamespace();
  const scope = JSON.stringify([namespace, packId, itemId]);
  const key = "opening:handout-chat:" + scope;
  const [session, setSession] = useState<{ mode: "hint" | "explain"; text: string; scope: string }>();
  const [open, setOpen] = useState(false);
  const [conversation, setConversation] = useState(() => namespace ? safeStorage.getItem(key, "session") : null);
  const panel = useRef<HTMLDivElement>(null);
  function ask(full: boolean) {
    if (!namespace || namespace !== getVerifiedSessionNamespace()) return;
    onHelp();
    const field = panel.current?.closest("article")?.querySelector<HTMLTextAreaElement>("[data-handout-reasoning]");
    const selected = field && field.value === question.reasoning ? field.value.slice(field.selectionStart, field.selectionEnd).trim() : "";
    const text = handoutQuestion({ ...question, reasoning: selected || question.reasoning }, full);
    setSession({ mode: full ? "explain" : "hint", text, scope });
    setOpen(true);
    requestAnimationFrame(() => panel.current?.scrollIntoView?.({ block: "nearest" }));
  }
  const action = "min-h-11 rounded-ctl px-3 text-sm font-medium text-studio-pine hover:bg-studio-well disabled:opacity-50";
  return <div ref={panel} className="min-w-0">
    <div className="flex flex-wrap items-center gap-1">
      {session && session.scope === scope
        ? <button type="button" className={action} aria-expanded={open} onClick={() => {
          setOpen(!open);
          if (open) panel.current?.closest("article")?.querySelector<HTMLElement>('input[type="text"],textarea,[role="radio"][tabindex="0"],select')?.focus();
        }}>{open ? en ? "Back to my work" : "收起助手，继续写" : en ? "Continue asking" : "继续问这道题"}</button>
        : <>
          <button type="button" className={action + " bg-studio-pine-soft"} disabled={disabled} onClick={() => ask(false)}>{en ? "Ask AI about this step" : "问 AI · 只看这一步"}</button>
          <button type="button" className={action} disabled={disabled} onClick={() => ask(true)}>{en ? "Full derivation" : "完整推导"}</button>
          <span className="text-xs text-text-2">{en ? "Opens a draft and marks this attempt as assisted" : "打开提问草稿，本题记为受助"}</span>
        </>}
      {conversation && <TransitionLink className={action + " inline-flex items-center"} href={"/opening/agent?conversation=" + encodeURIComponent(conversation)}>{en ? "Open discussion" : "回看本题对话"}</TransitionLink>}
    </div>
    {session && session.scope === scope && open && question.form && <FormProbe prompt={question.prompt} en={en} />}
    {session && session.scope === scope && <div hidden={!open} className="h-[min(72dvh,640px)] overflow-hidden rounded-panel border border-line">
      <Suspense fallback={<p role="status">{en ? "Opening…" : "正在打开助手…"}</p>}>
        <Assistant startFresh embedded initialTitle={label} handoutScope={scope} initialDraft={session.text} initialMode={session.mode}
          onConversationChange={id => {
            if (id && namespace === getVerifiedSessionNamespace()) {
              safeStorage.setItem(key, id, "session");
              setConversation(id);
            }
          }} />
      </Suspense>
    </div>}
  </div>;
}
