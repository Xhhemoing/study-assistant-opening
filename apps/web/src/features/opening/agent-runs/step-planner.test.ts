import type { AgentStepKind } from "@aistudy/contracts";
import { describe, expect, it } from "vitest";
import { getSuperAgentIntentChips } from "../super-agent/intent-chips";
import {
  clipAgentGoalSummary,
  defaultAgentParentInteractionId,
  deriveAgentConversationTitle,
  normalizeExplicitAgentSteps,
  parseLlmPlannedKinds,
  planAgentSteps,
  planAgentStepsWithLlm,
  requiresAiProcessingSources,
} from "./step-planner";

const CONV_ID = "11111111-1111-4111-8111-111111111111";
const FORGED_CONV_ID = "99999999-9999-4999-8999-999999999999";
const TURN_ID = "22222222-2222-4222-8222-222222222222";
const COURSE_ID = "33333333-3333-4333-8333-333333333333";
const SOURCE_A = "44444444-4444-4444-8444-444444444444";

describe("step-planner", () => {
  it("plans system-query for status, progress, due-review, and schedule prompts", () => {
    for (const goalText of [
      "查看我今天的学习进度和待复习内容",
      "Check my study progress and due reviews",
    ]) {
      const steps = planAgentSteps({
        goalText,
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      });
      expect(steps.map((s) => s.stepKind)).toEqual(["system_query"]);
      expect(steps[0]?.stepKey).toBe("system-query");
      expect(steps[0]?.stepInput).toMatchObject({
        goalText,
        steerInstruction: null,
        sourceIds: [],
        courseId: null,
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
        parentInteractionId: defaultAgentParentInteractionId(TURN_ID),
      });
    }
  });

  it("suppresses system_query when purpose is teach or querySystem is false and forces it when querySystem is true", () => {
    const teachSteps = planAgentSteps({
      goalText: "今天任务带我开始学习进程调度",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      purpose: "teach",
      systemQueryEnabled: false,
    });
    expect(teachSteps.map((s) => s.stepKind)).toEqual(["cited_answer"]);

    const queryDisabledByCaller = planAgentSteps({
      goalText: "查看今天安排并帮我梳理重点",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      querySystem: false,
    });
    expect(queryDisabledByCaller.map((s) => s.stepKind)).toEqual([
      "cited_answer",
    ]);

    const explicitQuery = planAgentSteps({
      goalText: "操作系统",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      querySystem: true,
    });
    expect(explicitQuery.map((s) => s.stepKind)).toEqual(["system_query"]);
  });

  it("plans sprint-draft, blind-quiz, candidate-cards, and cited-answer for matching keywords", () => {
    expect(
      planAgentSteps({
        goalText: "帮我制定一份期末备考计划 sprint",
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      }).map((s) => s.stepKind),
    ).toEqual(["sprint_draft"]);

    expect(
      planAgentSteps({
        goalText: "针对第三章给我出题盲测一下",
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      }).map((s) => s.stepKind),
    ).toEqual(["blind_quiz"]);

    expect(
      planAgentSteps({
        goalText: "把这节重点做成记忆闪卡 flashcards",
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      }).map((s) => s.stepKind),
    ).toEqual(["candidate_cards"]);

    expect(
      planAgentSteps({
        goalText: "什么是虚拟内存缺页中断？",
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      }).map((s) => s.stepKind),
    ).toEqual(["cited_answer"]);
  });

  it("falls back to cited-answer when no specialized step keyword matches", () => {
    const steps = planAgentSteps({
      goalText: "TCP 三次握手与四次挥手",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      sourceIds: [SOURCE_A],
      courseId: COURSE_ID,
      mode: "explain",
      contextAnchor: {
        purpose: "material_read",
        sourceId: SOURCE_A,
        page: 3,
      },
    });
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      stepKey: "cited-answer",
      stepKind: "cited_answer",
      stepInput: {
        goalText: "TCP 三次握手与四次挥手",
        steerInstruction: null,
        sourceIds: [SOURCE_A],
        courseId: COURSE_ID,
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
        parentInteractionId: `agent-run:${TURN_ID}`,
        mode: "explain",
        contextAnchor: {
          purpose: "material_read",
          sourceId: SOURCE_A,
          page: 3,
        },
      },
    });
  });

  it("decomposes composite goals deterministically and honors steer refinements and exclusions", () => {
    const initial = planAgentSteps({
      goalText: "帮我结合资料梳理重点，制定冲刺计划并出盲测题",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      sourceIds: [SOURCE_A],
    });
    expect(initial.map((s) => s.stepKind)).toEqual([
      "sprint_draft",
      "blind_quiz",
      "cited_answer",
    ]);

    const refinedTopic = planAgentSteps({
      goalText: "帮我制定冲刺计划并出盲测题",
      steerInstruction: "重点聚焦操作系统死锁章节",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      sourceIds: [SOURCE_A],
    });
    expect(refinedTopic.map((s) => s.stepKind)).toEqual([
      "sprint_draft",
      "blind_quiz",
    ]);
    expect(refinedTopic[0]?.stepInput).toMatchObject({
      goalText: "帮我制定冲刺计划并出盲测题",
      steerInstruction: "重点聚焦操作系统死锁章节",
    });

    const redirected = planAgentSteps({
      goalText: "帮我制定冲刺计划并出盲测题",
      steerInstruction: "不要盲测了，改成提炼复习闪卡",
      conversationId: CONV_ID,
      sourceTurnId: TURN_ID,
      sourceIds: [SOURCE_A],
    });
    expect(redirected.map((s) => s.stepKind)).toEqual(["candidate_cards"]);
  });

  it("preserves benign caller step options while preventing untrusted stepInput from overriding server-owned fields", () => {
    const normalized = normalizeExplicitAgentSteps(
      [
        {
          stepKey: "custom-quiz",
          stepKind: "blind_quiz",
          title: "Custom quiz",
          stepInput: {
            questionCount: 5,
            parentInteractionId: "forged-parent-budget",
            conversationId: FORGED_CONV_ID,
            sourceTurnId: FORGED_CONV_ID,
            workspaceId: FORGED_CONV_ID,
            userId: FORGED_CONV_ID,
            ownerUserId: FORGED_CONV_ID,
            runId: FORGED_CONV_ID,
            runRevision: 99,
            sourceIds: [FORGED_CONV_ID],
            courseId: FORGED_CONV_ID,
          },
        },
      ],
      {
        goalText: "Practice OS",
        steerInstruction: "Harder questions",
        sourceIds: [SOURCE_A],
        courseId: COURSE_ID,
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      },
    );
    expect(normalized).toEqual([
      {
        stepKey: "custom-quiz",
        stepKind: "blind_quiz",
        title: "Custom quiz",
        stepInput: {
          questionCount: 5,
          goalText: "Practice OS",
          steerInstruction: "Harder questions",
          sourceIds: [SOURCE_A],
          courseId: COURSE_ID,
          conversationId: CONV_ID,
          sourceTurnId: TURN_ID,
          parentInteractionId: `agent-run:${TURN_ID}`,
        },
      },
    ]);
  });

  it("clips goal summaries and derives compact conversation titles", () => {
    expect(clipAgentGoalSummary("a".repeat(2500))).toHaveLength(2000);
    expect(deriveAgentConversationTitle("   第一行\n\n第二行   ")).toBe(
      "第一行 第二行",
    );
    expect(deriveAgentConversationTitle("测".repeat(120))).toHaveLength(80);
  });

  it("keeps pure system_query runs free of LLM-injected cited_answer steps when read-only sources are attached", async () => {
    let plannerCalled = false;
    const pureQuerySteps = await planAgentStepsWithLlm(
      {
        goalText: "查看当前学习进度",
        querySystem: true,
        sourceIds: [SOURCE_A],
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      },
      async () => {
        plannerCalled = true;
        return ["cited_answer"];
      },
      ["cited_answer"],
    );
    expect(plannerCalled).toBe(false);
    expect(pureQuerySteps.map((s) => s.stepKind)).toEqual(["system_query"]);
    expect(requiresAiProcessingSources(pureQuerySteps)).toBe(false);

    const negatedLlmSteps = await planAgentStepsWithLlm(
      {
        goalText: "帮我梳理重点，不要出盲测题",
        sourceIds: [SOURCE_A],
        conversationId: CONV_ID,
        sourceTurnId: TURN_ID,
      },
      async () => ["blind_quiz", "cited_answer"],
    );
    expect(negatedLlmSteps.map((s) => s.stepKind)).toEqual(["cited_answer"]);
  });

  it("keeps hint-free chips blind through preplanning and respects an explicit change of goal", async () => {
    const baseCtx = { conversationId: CONV_ID, sourceTurnId: TURN_ID };
    for (const locale of ["zh", "en"] as const) {
      const chip = getSuperAgentIntentChips("agent", locale)[0];
      if (chip?.kind !== "prefill") throw new Error("Missing blind-check chip");
      for (const goalText of [chip.prompt, `${chip.prompt}主题是去心邻域。`]) {
        const ctx = { ...baseCtx, goalText };
        const steps = await planAgentStepsWithLlm(ctx, async () => null);
        const final = await planAgentStepsWithLlm(ctx, undefined, steps.map(s => s.stepKind));
        expect(final.map(s => s.stepKind)).toEqual(["blind_quiz"]);
      }
    }
    const ctx = { ...baseCtx, goalText: "请用两道无提示题考考我" };
    const plan = (steerInstruction: string) => planAgentSteps({ ...ctx, steerInstruction }).map(s => s.stepKind);
    expect(plan("另外讲解去心邻域")).toEqual(["blind_quiz", "cited_answer"]);
    expect(plan("请先别出题，直接讲解去心邻域")).toEqual(["cited_answer"]);
    expect(plan("改成提炼复习闪卡")).toEqual(["candidate_cards"]);
    for (const goalText of ["根据资料出无提示自测", "给一道闭卷辨析，不要解答"]) {
      const steps = await planAgentStepsWithLlm({ ...ctx, goalText }, async () => ["cited_answer"]);
      expect(steps.map(s => s.stepKind)).toEqual(["blind_quiz"]);
    }
  });

  it("discards an entire mixed-validity plan before choosing a deterministic fallback", async () => {
    expect(parseLlmPlannedKinds('{"steps":["cited_answer","invalid_step"]}')).toBeNull();
    const ctx = { conversationId: CONV_ID, sourceTurnId: TURN_ID, goalText: "请出两道盲测题" };
    const mixedPlan = await planAgentStepsWithLlm(ctx, async () => ["cited_answer", "invalid_step" as AgentStepKind]);
    expect(mixedPlan.map((s) => s.stepKind)).toEqual(["blind_quiz"]);
  });

  it("plans the full material analysis trio when sources are attached unless negated or exclusive", () => {
    const base = { conversationId: CONV_ID, sourceTurnId: TURN_ID, sourceIds: [SOURCE_A] };
    for (const goalText of ["请结合上传的题目或材料进行解析与讲解", "一键深度分析", "请分析这份讲义"]) {
      expect(planAgentSteps({ ...base, goalText }).map((s) => s.stepKind)).toEqual([
        "blind_quiz",
        "candidate_cards",
        "cited_answer",
      ]);
    }
    expect(planAgentSteps({ ...base, goalText: "分析这份材料，不要出盲测题" }).map((s) => s.stepKind)).toEqual([
      "candidate_cards",
      "cited_answer",
    ]);
    expect(planAgentSteps({ ...base, goalText: "分析这份材料，只要讲解" }).map((s) => s.stepKind)).toEqual(["cited_answer"]);
  });
});
