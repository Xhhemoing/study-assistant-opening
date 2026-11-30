import { describe, expect, it } from "vitest";
import type { ClientInitBlock } from "./component-catalog";
import { explanationActionPrompt } from "./explanation-actions";
import {
  SPOILER_DOM_EXCLUDE_SELECTOR,
  applySelectionAskPayloadToContext,
  buildSelectionAskPayload,
  extractSelectionBlockAnchor,
  formatCompanionSelectionAskText,
  isSpoilerFieldName,
  sanitizeSelectionAskContext,
  sanitizeTeachingBlocksForSelectionAsk,
} from "./selection-ask-payload";
import { selectedLessonExcerpt } from "./selection-ask";
import { questionWithStudyContext } from "../assistant/study-conversation-context";
import { teachingStudyUnitText } from "./study-unit-focus";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const ACTIVITY_ID = "22222222-2222-4222-8222-222222222222";
const UNIT_BLOCK_ID = "33333333-3333-4333-8333-333333333333";
const SELECTED_BLOCK_ID = "44444444-4444-4444-8444-444444444444";
const ATTEMPT_ID = "55555555-5555-4555-8555-555555555555";
const ITEM_VERSION_ID = "66666666-6666-4666-8666-666666666666";
const SOURCE_ID = "77777777-7777-4777-8777-777777777777";

const CANARY_REFERENCE_ANSWER = "SPOILER_REF_ANS_987654";
const CANARY_STANDARD_SOLUTION = "SPOILER_STD_SOLUTION_DERIVATION";
const CANARY_RUBRIC = "SPOILER_SCORING_RUBRIC_2PTS";
const CANARY_SEALED_RETEST_KEY = "SPOILER_SEALED_RESERVED_1022117";

describe("selection-ask-payload spoiler-free invariants", () => {
  it("strips unrevealed reference answers, standard solutions, rubrics, hints, and sealed reserved keys from context", () => {
    const pollutedContext = {
      courseId: COURSE_ID,
      activityId: ACTIVITY_ID,
      blockId: UNIT_BLOCK_ID,
      contentVersion: 2,
      attemptId: ATTEMPT_ID,
      itemVersionId: ITEM_VERSION_ID,
      sourceId: SOURCE_ID,
      sourceVersion: 1,
      page: 3,
      purpose: "learning_help",
      label: "矩阵的秩 · 练习 1",
      fragment: "设 A 为二阶方阵，求 rank(A)。",
      returnTo: `/opening/courses/${COURSE_ID}/study`,
      answer: CANARY_REFERENCE_ANSWER,
      answerKey: CANARY_REFERENCE_ANSWER,
      referenceAnswer: CANARY_REFERENCE_ANSWER,
      solution: CANARY_STANDARD_SOLUTION,
      standardExplanation: CANARY_STANDARD_SOLUTION,
      rubric: CANARY_RUBRIC,
      scoringCriteria: CANARY_RUBRIC,
      hints: { direction: CANARY_STANDARD_SOLUTION },
      keyJson: { answer: CANARY_SEALED_RETEST_KEY },
      sealedAnswer: CANARY_SEALED_RETEST_KEY,
      evaluationSpec: { answerBlockId: "secret-block" },
    };

    const sanitized = sanitizeSelectionAskContext(pollutedContext);
    const serialized = JSON.stringify(sanitized);

    expect(sanitized).toEqual({
      courseId: COURSE_ID,
      activityId: ACTIVITY_ID,
      blockId: UNIT_BLOCK_ID,
      contentVersion: 2,
      attemptId: ATTEMPT_ID,
      itemVersionId: ITEM_VERSION_ID,
      sourceId: SOURCE_ID,
      sourceVersion: 1,
      page: 3,
      purpose: "learning_help",
      label: "矩阵的秩 · 练习 1",
      fragment: "设 A 为二阶方阵，求 rank(A)。",
      returnTo: `/opening/courses/${COURSE_ID}/study`,
    });
    expect(serialized).not.toContain(CANARY_REFERENCE_ANSWER);
    expect(serialized).not.toContain(CANARY_STANDARD_SOLUTION);
    expect(serialized).not.toContain(CANARY_RUBRIC);
    expect(serialized).not.toContain(CANARY_SEALED_RETEST_KEY);
    expect(serialized).not.toContain("secret-block");
  });

  it("sanitizes teaching blocks so answer_key, solution, rubric, hidden blocks, and embedded spoiler fields never enter unit text", () => {
    const blocks: ClientInitBlock[] = [
      {
        blockId: UNIT_BLOCK_ID,
        position: 0,
        role: "teach",
        blockType: "text",
        content: {
          text: "行初等变换不改变矩阵的行空间。",
          solution: CANARY_STANDARD_SOLUTION,
          rubric: CANARY_RUBRIC,
        },
      },
      {
        blockId: SELECTED_BLOCK_ID,
        position: 1,
        role: "prompt",
        blockType: "prompt",
        content: {
          text: "求二阶单位矩阵 I_2 的秩。",
          answer: CANARY_REFERENCE_ANSWER,
          hints: { firstStep: CANARY_STANDARD_SOLUTION },
          key_json: { answer: CANARY_SEALED_RETEST_KEY },
        },
      },
      {
        blockId: "88888888-8888-4888-8888-888888888888",
        position: 2,
        role: "answer_key",
        blockType: "answer_key",
        content: { text: CANARY_REFERENCE_ANSWER },
        answerRef: { answerBlockId: "88888888-8888-4888-8888-888888888888", revealState: "hidden" },
      },
      {
        blockId: "99999999-9999-4999-8999-999999999999",
        position: 3,
        role: "teach",
        blockType: "solution",
        content: { text: CANARY_STANDARD_SOLUTION },
      },
      {
        blockId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        position: 4,
        role: "teach",
        blockType: "text",
        content: { text: CANARY_SEALED_RETEST_KEY, revealState: "hidden" },
      },
    ];

    const cleaned = sanitizeTeachingBlocksForSelectionAsk(blocks);
    expect(cleaned).toHaveLength(2);
    const serialized = JSON.stringify(cleaned);
    expect(serialized).toContain("行初等变换不改变矩阵的行空间。");
    expect(serialized).toContain("求二阶单位矩阵 I_2 的秩。");
    expect(serialized).not.toContain(CANARY_REFERENCE_ANSWER);
    expect(serialized).not.toContain(CANARY_STANDARD_SOLUTION);
    expect(serialized).not.toContain(CANARY_RUBRIC);
    expect(serialized).not.toContain(CANARY_SEALED_RETEST_KEY);

    const unitText = teachingStudyUnitText({
      id: UNIT_BLOCK_ID,
      title: "矩阵的秩",
      blocks: cleaned,
      questionBlockId: SELECTED_BLOCK_ID,
    });
    expect(unitText).not.toContain(CANARY_REFERENCE_ANSWER);
    expect(unitText).not.toContain(CANARY_STANDARD_SOLUTION);
    expect(unitText).not.toContain(CANARY_RUBRIC);
    expect(unitText).not.toContain(CANARY_SEALED_RETEST_KEY);
  });

  it("builds structured payload with exact excerpt and narrows block anchor only when not attempt-locked", () => {
    const explanationBinding = {
      isQuestion: false,
      learningAttempt: null,
      context: {
        courseId: COURSE_ID,
        activityId: ACTIVITY_ID,
        blockId: UNIT_BLOCK_ID,
        contentVersion: 1,
        purpose: "learning_help" as const,
        label: "线性组合与张成空间",
        fragment: "第一段概览。\n\n第二段关键定义：若 b 可写成列向量的线性组合，则 Ax = b 相容。",
      },
    };

    const payload = buildSelectionAskPayload({
      action: "deeper",
      excerpt: "  若 b 可写成列向量的线性组合，则 Ax = b 相容。  ",
      binding: explanationBinding,
      blockAnchor: { blockId: SELECTED_BLOCK_ID, catalog: "text" },
    });

    expect(payload).toEqual({
      action: "deeper",
      excerpt: "若 b 可写成列向量的线性组合，则 Ax = b 相容。",
      prompt: explanationActionPrompt("deeper", "若 b 可写成列向量的线性组合，则 Ax = b 相容。"),
      context: explanationBinding.context,
      isQuestion: false,
      blockAnchor: { blockId: SELECTED_BLOCK_ID, catalog: "text" },
    });

    const narrowed = applySelectionAskPayloadToContext(explanationBinding.context, payload, false);
    expect(narrowed.blockId).toBe(SELECTED_BLOCK_ID);
    expect(narrowed.fragment).toBe("若 b 可写成列向量的线性组合，则 Ax = b 相容。");

    const fullCarriedPrompt = questionWithStudyContext(
      formatCompanionSelectionAskText(payload.prompt),
      narrowed,
    );
    expect(fullCarriedPrompt).toContain("若 b 可写成列向量的线性组合，则 Ax = b 相容。");
    expect(fullCarriedPrompt).not.toContain("第一段概览。");

    // When bound to an active question attempt, blockId stays pinned to the attempt's question block.
    const questionContext = {
      ...explanationBinding.context,
      blockId: UNIT_BLOCK_ID,
      attemptId: ATTEMPT_ID,
      itemVersionId: ITEM_VERSION_ID,
    };
    const pinnedQuestion = applySelectionAskPayloadToContext(questionContext, payload, true);
    expect(pinnedQuestion.blockId).toBe(UNIT_BLOCK_ID);
    expect(pinnedQuestion.attemptId).toBe(ATTEMPT_ID);
    expect(pinnedQuestion.fragment).toBe("若 b 可写成列向量的线性组合，则 Ax = b 相容。");
  });

  it("extracts DOM block anchor safely and blocks selections inside spoiler/answer/rubric regions", () => {
    const blockEl = {
      getAttribute: (attr: string) => (attr === "data-block-id" ? SELECTED_BLOCK_ID : null),
    } as unknown as Element;
    const regionEl = {
      getAttribute: (attr: string) => (attr === "data-catalog" ? "math" : null),
    } as unknown as Element;
    const textHost = {
      nodeType: 1,
      closest: (selector: string) => {
        if (selector === "[data-block-id]") return blockEl;
        if (selector === "[data-catalog]") return regionEl;
        if (selector.includes('[data-catalog="math"]')) return regionEl;
        return null;
      },
    } as unknown as Element;
    const root = {
      contains: (node: unknown) => [blockEl, regionEl, textHost].includes(node as Element),
    } as unknown as HTMLElement;

    expect(extractSelectionBlockAnchor(textHost, root)).toEqual({
      blockId: SELECTED_BLOCK_ID,
      catalog: "math",
    });

    const spoilerNode = {
      nodeType: 1,
      closest: (selector: string) => {
        if (selector.includes(SPOILER_DOM_EXCLUDE_SELECTOR)) return {};
        return regionEl;
      },
    } as unknown as Element;
    const spoilerRoot = {
      contains: () => true,
    } as unknown as HTMLElement;
    expect(
      selectedLessonExcerpt(spoilerRoot, {
        anchorNode: spoilerNode,
        focusNode: spoilerNode,
        isCollapsed: false,
        toString: () => CANARY_REFERENCE_ANSWER,
      }),
    ).toBe("");
    expect(isSpoilerFieldName("key_json")).toBe(true);
    expect(isSpoilerFieldName("referenceAnswer")).toBe(true);
    expect(isSpoilerFieldName("courseId")).toBe(false);
  });
});
