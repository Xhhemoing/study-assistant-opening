"use client";

/**
 * Math1 Discipline Cartridge Adapter
 *
 * Uses module-level stable Surface component identities + React Context (zero inline View remounts!)
 * and binds BOTH surfaces to the shared `OpenSurfaceContext.bus` controlled derivation pad.
 */

import { createContext, useContext, useId, type ComponentType } from "react";
import type { StudyBoundary } from "@aistudy/domain";
import type { Math1CurriculumPayload } from "../math1-exam-types";
import { PracticeWorkbenchHost } from "../practice-workbench-host";
import {
  StudyTemplateShell,
  type OpenSurfaceContext,
  type SealedPublicInputContext,
  type SealedSubmitOutcome,
  type StudySurfaceSlot,
} from "../study-template-shell";
import type { ProblemEnvelope } from "../workbench-contract";
import { useSealedBlindRetest } from "../use-sealed-blind-retest";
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

type Math1RuntimeConfig = Readonly<{
  curriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  studioInitialProblem: ProblemEnvelope;
}>;

const Math1ConfigContext = createContext<Math1RuntimeConfig | null>(null);

function SharedMathDerivationBar({ bus }: { bus: OpenSurfaceContext["bus"] }) {
  const padId = useId();
  const text = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
  return (
    <section
      aria-label="跨视图共享推导草稿栏"
      className="flex flex-wrap items-center gap-2 border-b border-line-hair bg-studio-well px-4 py-2 text-xs text-text"
    >
      <label htmlFor={padId} className="font-medium">
        跨模态共享演算草稿
      </label>
      <input
        id={padId}
        data-testid="math1-shared-bus-input"
        value={text}
        placeholder="在此记录关键换元/前提推导，切深学或冲刺台均实时同步保留…"
        onChange={(e) => {
          bus.edit({ schema: "math1.draft.v1", value: e.target.value });
          bus.focus({ blockId: "math1-pad", offset: e.target.value.length });
        }}
        className="min-h-11 min-w-[240px] flex-1 rounded-md border border-line bg-studio-float px-3 font-mono text-xs text-text"
      />
    </section>
  );
}

function MathDeepAtelierSurface({ bus }: OpenSurfaceContext) {
  const cfg = useContext(Math1ConfigContext);
  if (!cfg) return null;
  return (
    <div>
      <SharedMathDerivationBar bus={bus} />
      <PracticeWorkbenchHost
        entryMode="capture_blind"
        initialProblem={cfg.studioInitialProblem}
      />
    </div>
  );
}

function MathSprintExamSurface({ bus }: OpenSurfaceContext) {
  const cfg = useContext(Math1ConfigContext);
  if (!cfg) return null;
  return (
    <div>
      <SharedMathDerivationBar bus={bus} />
      <Math1SprintWorkspace
        initialCurriculum={cfg.curriculum}
        liveModelReady={cfg.liveModelReady}
      />
    </div>
  );
}

const MATH1_SURFACES: readonly StudySurfaceSlot[] = [
  { id: "deep_atelier", labelZh: "深学活书台", View: MathDeepAtelierSurface },
  { id: "sprint_exam", labelZh: "考前冲刺台", View: MathSprintExamSurface },
];

function Math1SealedTextInput({
  bus,
  prompt,
  pending,
  lockedDone,
  feedbackZh,
  submit,
}: SealedPublicInputContext) {
  const id = useId();
  const textVal = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-3"
    >
      <p className="text-sm">{typeof prompt === "string" ? prompt : "请完成已签发闭卷结构变式"}</p>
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
        {pending ? "提交确认中…" : lockedDone ? "已提交闭卷答案" : "提交闭卷独立答案"}
      </button>
      <p role="status" className="text-xs">
        {feedbackZh}
      </p>
    </form>
  );
}

const MATH1_PUBLIC_INPUTS: ReadonlyMap<string, ComponentType<SealedPublicInputContext>> = new Map([
  ["text.v1", Math1SealedTextInput],
]);

const DEFAULT_MASTERY = { e2: 0, e1: 0 } as const;
const DEFAULT_OPEN_BOUNDARY: StudyBoundary = {
  kind: "open",
  scope: "practice:math1",
  epoch: 1,
};

export function Math1PracticeEntry({
  initialView,
  curriculum,
  liveModelReady,
  studioInitialProblem,
  initialMastery = DEFAULT_MASTERY,
  boundary = DEFAULT_OPEN_BOUNDARY,
  blindSubmitEndpoint,
}: Math1PracticeEntryProps) {
  const blind = useSealedBlindRetest({
    discipline: "math1",
    scope: boundary.scope,
    externalBoundary: boundary,
    initialE2: initialMastery.e2,
  });

  const effectiveBoundary: StudyBoundary =
    blind.activeBoundary.kind === "sealed" && !blind.isInternalSealed && !blindSubmitEndpoint
      ? {
          kind: "locked",
          scope: blind.activeBoundary.scope,
          epoch: blind.activeBoundary.epoch,
          reasonZh: "闭卷提交通道未绑定，保持安全封锁。",
        }
      : blind.activeBoundary;

  const firstDue = blind.dueSlots[0];

  return (
    <Math1ConfigContext.Provider value={{ curriculum, liveModelReady, studioInitialProblem }}>
      {effectiveBoundary.kind === "open" && firstDue ? (
        <div
          role="status"
          data-testid="math1-due-blind-retest-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-well px-4 py-2 text-xs text-text"
        >
          <span>已有 {blind.dueSlots.length} 项满 48 小时结构变式复测到期，独立通过即点亮实心掌握章。</span>
          <button
            type="button"
            onClick={() => void blind.startBlindRetest(firstDue)}
            className="min-h-9 rounded-md bg-studio-pine px-3 text-xs font-semibold text-studio-on-pine hover:opacity-90"
          >
            开启闭卷复测
          </button>
        </div>
      ) : null}
      <StudyTemplateShell
        boundary={effectiveBoundary}
        initialDraft={{ schema: "math1.draft.v1", value: "" }}
        preferredSurfaceId={initialView === "studio" ? "deep_atelier" : "sprint_exam"}
        surfaces={MATH1_SURFACES}
        publicInputs={MATH1_PUBLIC_INPUTS}
        mastery={{ e2: blind.e2Total, e1: initialMastery.e1 }}
        settledBannerZh={blind.settledBannerZh}
        agentHandoffHref={(draft, scope) => {
          const text = typeof draft.value === "string" ? draft.value.trim().slice(0, 240) : "";
          const prompt = text
            ? `请基于我的高数演算草稿帮我梳理薄弱点（先别直接给答案）：${text}`
            : `请帮我整理当前高数冲刺学习计划（${scope}）`;
          return `/opening/agent?prompt=${encodeURIComponent(prompt)}`;
        }}
        onSubmitSealed={
          blind.isInternalSealed
            ? blind.submitSealed
            : blindSubmitEndpoint
              ? async (cmd): Promise<SealedSubmitOutcome> => {
                  const resp = await fetch(blindSubmitEndpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(cmd),
                  });
                  if (!resp.ok) return { kind: "retry_same", messageZh: "网络未确认提交结果，可按原锁定答案重试。" };
                  const data = (await resp.json()) as Partial<SealedSubmitOutcome>;
                  if (data.kind === "committed" || data.kind === "retry_same" || data.kind === "rejected") {
                    return { kind: data.kind, messageZh: String(data.messageZh || "已收到交卷确认。") };
                  }
                  return { kind: "retry_same", messageZh: "返回结果异常，请重试。" };
                }
              : undefined
        }
      />
    </Math1ConfigContext.Provider>
  );
}
