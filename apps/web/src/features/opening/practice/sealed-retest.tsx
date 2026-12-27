"use client";

import { createContext, useContext, useId, type ComponentType } from "react";
import type { StudyBoundary, VariantFamily } from "@aistudy/domain";
import { useStudyAssistantContext, type CurrentStudyContext } from "../assistant/current-study-context";
import { StudyTemplateShell, type SealedPublicInputContext, type SealedSubmitCommand, type SealedSubmitOutcome } from "./study-template-shell";

const RetestFamily = createContext<VariantFamily | undefined>(undefined);
const independent: CurrentStudyContext = {
  isQuestion: true, context: { label: "闭卷复测" }, blockedReason: "请先独立提交复测，再打开助手。",
};

function RetestTextInput({
  bus,
  prompt,
  pending,
  lockedDone,
  feedbackZh,
  submit,
}: SealedPublicInputContext) {
  const id = useId();
  const family = useContext(RetestFamily);
  const textVal = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-3"
    >
      <p className="whitespace-pre-wrap text-sm">{typeof prompt === "string" ? prompt : "请完成已签发闭卷结构变式"}</p>
      <label htmlFor={id} className="block text-xs font-medium">
        闭卷独立答案{family === "page_bits" ? "（十六进制地址或 PAGE_FAULT）"
          : family === "list_unlink" ? "（用分号分隔操作）"
          : family === "pv" ? "（填写信号量、阻塞队列与已完成队列的 JSON）" : ""}
      </label>
      <input
        id={id}
        disabled={pending || lockedDone}
        value={textVal}
        onChange={(e) => bus.edit({ schema: bus.state.draft.schema, value: e.target.value })}
        className="min-h-11 w-full rounded-md border border-line bg-studio-float px-3 font-mono text-xs text-text"
      />
      <button
        type="submit"
        disabled={pending || lockedDone || textVal.trim() === ""}
        className="min-h-11 rounded-md border border-line bg-studio-float px-3 text-xs text-text disabled:opacity-50"
      >
        {pending ? "提交确认中…" : lockedDone ? "已提交闭卷答案" : "提交闭卷独立答案"}
      </button>
      <p role="status" className="text-xs">
        {feedbackZh}
      </p>
    </form>
  );
}

const PUBLIC_INPUTS: ReadonlyMap<string, ComponentType<SealedPublicInputContext>> = new Map([
  ["text.v1", RetestTextInput],
]);

/** The open workbench and its tools unmount for both subjects during an independent retest. */
export function SealedRetest({ boundary, family, onSubmit, onLeave, e1, e2 }: {
  boundary: StudyBoundary; family: VariantFamily; e1: number; e2: number;
  onSubmit: (command: SealedSubmitCommand) => Promise<SealedSubmitOutcome>;
  onLeave: () => void;
}) {
  useStudyAssistantContext(independent);
  return <RetestFamily.Provider value={family}>
    <StudyTemplateShell boundary={boundary} preferredSurfaceId="" surfaces={[]}
      initialDraft={{ schema: "text.v1", value: "" }} publicInputs={PUBLIC_INPUTS}
      mastery={{ e1, e2 }} onSubmitSealed={onSubmit} onLeaveSealed={onLeave} />
  </RetestFamily.Provider>;
}
