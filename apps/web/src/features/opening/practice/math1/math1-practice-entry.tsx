"use client";

/**
 * Math1 Discipline Cartridge Adapter — Plugs Math1 Deep Atelier & Exam Sprint
 * into the course-agnostic <StudyTemplateShell> microkernel as standard surfaces.
 */

import { useMemo, type ComponentType } from "react";
import type { StudyBoundary } from "@aistudy/domain";
import type { Math1CurriculumPayload } from "../math1-exam-types";
import { PracticeWorkbenchHost } from "../practice-workbench-host";
import {
  StudyTemplateShell,
  type SealedPublicInputContext,
  type SealedSubmitOutcome,
  type StudySurfaceSlot,
} from "../study-template-shell";
import type { ProblemEnvelope } from "../workbench-contract";
import { Math1SprintWorkspace } from "./math1-sprint-workspace";

export type Math1PracticeEntryProps = {
  initialView: "math1" | "studio";
  curriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  studioInitialProblem: ProblemEnvelope;
  initialMastery?: Readonly<{ e2: number; e1: number }>;
  boundary?: StudyBoundary;
  blindSubmitEndpoint?: string;
};

const DEFAULT_MASTERY = { e2: 0, e1: 0 } as const;
const DEFAULT_OPEN_BOUNDARY: StudyBoundary = {
  kind: "open",
  scope: "practice:math1",
  epoch: 1,
};

function BasicTextSealedInput({
  bus,
  prompt,
  pending,
  lockedDone,
  feedbackZh,
  submit,
}: SealedPublicInputContext) {
  const id = "sealed-math1-ans";
  const textVal = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-3"
    >
      <p className="text-sm">{typeof prompt === "string" ? prompt : JSON.stringify(prompt)}</p>
      <label htmlFor={id} className="block text-xs font-medium">
        闭卷独立答案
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
        {pending ? "核验回执中…" : lockedDone ? "已提交闭卷答案" : "提交闭卷独立答案"}
      </button>
      <p role="status" className="text-xs">
        {feedbackZh}
      </p>
    </form>
  );
}

export function Math1PracticeEntry({
  initialView,
  curriculum,
  liveModelReady,
  studioInitialProblem,
  initialMastery = DEFAULT_MASTERY,
  boundary = DEFAULT_OPEN_BOUNDARY,
  blindSubmitEndpoint,
}: Math1PracticeEntryProps) {
  const surfaces = useMemo<readonly StudySurfaceSlot[]>(
    () => [
      {
        id: "deep_atelier",
        labelZh: "深学活书台",
        View: () => (
          <PracticeWorkbenchHost
            entryMode="capture_blind"
            initialProblem={studioInitialProblem}
          />
        ),
      },
      {
        id: "sprint_exam",
        labelZh: "考前冲刺台",
        View: () => (
          <Math1SprintWorkspace
            initialCurriculum={curriculum}
            liveModelReady={liveModelReady}
          />
        ),
      },
    ],
    [curriculum, liveModelReady, studioInitialProblem],
  );

  const publicInputs = useMemo(() => {
    const map = new Map<string, ComponentType<SealedPublicInputContext>>();
    map.set("text.v1", BasicTextSealedInput);
    return map;
  }, []);

  const effectiveBoundary: StudyBoundary =
    boundary.kind === "sealed" && !blindSubmitEndpoint
      ? { kind: "locked", scope: boundary.scope, epoch: boundary.epoch, reasonZh: "闭卷提交通道未绑定，保持安全封锁。" }
      : boundary;

  return (
    <StudyTemplateShell
      boundary={effectiveBoundary}
      initialDraft={{ schema: "math1.draft.v1", value: "" }}
      preferredSurfaceId={initialView === "studio" ? "deep_atelier" : "sprint_exam"}
      surfaces={surfaces}
      publicInputs={publicInputs}
      mastery={initialMastery}
      onSubmitSealed={
        blindSubmitEndpoint
          ? async (cmd): Promise<SealedSubmitOutcome> => {
              const resp = await fetch(blindSubmitEndpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(cmd),
              });
              if (!resp.ok) return { kind: "retry_same", messageZh: "服务端未确认回执，可按原锁定答案重试。" };
              const data = (await resp.json()) as Partial<SealedSubmitOutcome>;
              if (data.kind === "committed" || data.kind === "retry_same" || data.kind === "rejected") {
                return { kind: data.kind, messageZh: String(data.messageZh || "已收到交卷回执。") };
              }
              return { kind: "retry_same", messageZh: "回执格式异常，请重试。" };
            }
          : undefined
      }
    />
  );
}
