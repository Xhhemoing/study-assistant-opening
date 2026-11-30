import { createContext } from "react";
import type { ClientInitBlock } from "./component-catalog";
import { normalizeToCatalogId } from "./component-catalog";
import { explanationActionPrompt, type ExplanationAction } from "./explanation-actions";
import type { CurrentStudyContext } from "../assistant/current-study-context";
import type { StudyConversationContext } from "../assistant/study-conversation-context";

export const SELECTION_ASK_MAX_EXCERPT_LENGTH = 4000;

/**
 * DOM selector fragments that must never become selection-ask excerpts,
 * preventing unrevealed answer keys, rubrics, or grading evidence from leaking.
 */
export const SPOILER_DOM_EXCLUDE_SELECTOR = [
  '[data-catalog="answer_key"]',
  '[data-catalog="evidence"]',
  '[data-catalog="solution"]',
  "[data-answer-key]",
  "[data-reference-answer]",
  "[data-rubric]",
  "[data-spoiler]",
].join(",");

export type SelectionAskBlockAnchor = {
  blockId?: string;
  catalog?: string;
};

export type SelectionAskPayload = {
  action: ExplanationAction;
  excerpt: string;
  prompt: string;
  context: StudyConversationContext;
  isQuestion: boolean;
  blockAnchor?: SelectionAskBlockAnchor;
};

export type SelectionAskRequest = {
  id: string;
  text: string;
  selectionPayload?: SelectionAskPayload;
};

export const LessonSelectionAskPayloadContext = createContext<((payload: SelectionAskPayload) => void) | null>(null);

const SPOILER_KEYS = new Set([
  "answer",
  "answers",
  "answerkey",
  "answer_key",
  "answerref",
  "answer_ref",
  "answerblockid",
  "answer_block_id",
  "referenceanswer",
  "reference_answer",
  "expectedanswer",
  "expected_answer",
  "correctanswer",
  "correct_answer",
  "correctoptionid",
  "correct_option_id",
  "correctchoiceid",
  "correct_choice_id",
  "solution",
  "solutions",
  "standardexplanation",
  "standard_explanation",
  "answerexplanation",
  "answer_explanation",
  "workedsolution",
  "worked_solution",
  "rubric",
  "gradingrubric",
  "grading_rubric",
  "scoringcriteria",
  "scoring_criteria",
  "criteria",
  "hints",
  "hintsteps",
  "hint_steps",
  "keyjson",
  "key_json",
  "privatekey",
  "private_key",
  "keyrefid",
  "key_ref_id",
  "sealedanswer",
  "sealed_answer",
  "reservedanswer",
  "reserved_answer",
  "evaluationspec",
  "evaluation_spec",
  "serverevaluation",
  "server_evaluation",
  "aievaluation",
  "ai_evaluation",
  "referencecheck",
  "reference_check",
]);

const ALLOWED_STUDY_PURPOSES = new Set<NonNullable<StudyConversationContext["purpose"]>>([
  "learning_help",
  "language_support",
  "material_read",
  "note_read",
  "card_answer",
  "history_solution",
  "exam_help",
  "task_start",
]);

export function isSpoilerFieldName(field: string): boolean {
  const normalized = field.trim().toLowerCase();
  return SPOILER_KEYS.has(normalized);
}

function stripSpoilerValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSpoilerValue);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.hidden === true || record.revealState === "hidden") {
      return null;
    }
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      if (isSpoilerFieldName(key)) continue;
      cleaned[key] = stripSpoilerValue(entry);
    }
    return cleaned;
  }
  return value;
}

/**
 * Projects only safe navigation/anchor fields onto StudyConversationContext,
 * dropping any injected answer keys, rubrics, evaluation specs, or sealed keys.
 */
export function sanitizeSelectionAskContext(
  raw: StudyConversationContext | Record<string, unknown> | null | undefined,
): StudyConversationContext {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const safeString = (key: keyof StudyConversationContext, maxLen?: number): string | undefined => {
    const val = source[key];
    if (typeof val !== "string") return undefined;
    return maxLen !== undefined ? val.slice(0, maxLen) : val;
  };
  const safeInt = (key: keyof StudyConversationContext): number | undefined => {
    const val = source[key];
    return typeof val === "number" && Number.isSafeInteger(val) && val >= 0 ? val : undefined;
  };

  const out: StudyConversationContext = {};
  const stringFields: Array<[keyof StudyConversationContext, number | undefined]> = [
    ["courseId", undefined],
    ["activityId", undefined],
    ["attemptId", undefined],
    ["itemVersionId", undefined],
    ["blockId", undefined],
    ["sourceId", undefined],
    ["chunkId", undefined],
    ["fragment", SELECTION_ASK_MAX_EXCERPT_LENGTH],
    ["label", 160],
    ["returnTo", 2000],
  ];
  for (const [key, maxLen] of stringFields) {
    const val = safeString(key, maxLen);
    if (val !== undefined) {
      (out as Record<string, unknown>)[key] = val;
    }
  }
  for (const key of ["kcMappingVersion", "contentVersion", "sourceVersion", "page"] as const) {
    const val = safeInt(key);
    if (val !== undefined) {
      out[key] = val;
    }
  }
  if (typeof source.purpose === "string" && ALLOWED_STUDY_PURPOSES.has(source.purpose as NonNullable<StudyConversationContext["purpose"]>)) {
    out.purpose = source.purpose as NonNullable<StudyConversationContext["purpose"]>;
  }
  return out;
}

/**
 * Strips answer_key/solution/rubric/evidence/draft blocks and any nested unrevealed
 * answer or rubric fields from teaching blocks before building prompt context.
 */
export function sanitizeTeachingBlocksForSelectionAsk(
  blocks: readonly ClientInitBlock[] | null | undefined,
): Array<Omit<ClientInitBlock, "answerRef">> {
  if (!blocks?.length) return [];
  const safeBlocks: Array<Omit<ClientInitBlock, "answerRef">> = [];
  for (const block of blocks) {
    const role = String(block.role ?? "").toLowerCase();
    const blockType = String(block.blockType ?? "").toLowerCase();
    const catalog = normalizeToCatalogId(block.blockType, block.role);
    if (
      role === "answer_key"
      || blockType === "answer_key"
      || role === "solution"
      || blockType === "solution"
      || role === "rubric"
      || blockType === "rubric"
      || catalog === "draft"
      || catalog === "evidence"
    ) {
      continue;
    }
    if (block.answerRef && block.answerRef.revealState !== "revealed") {
      continue;
    }
    if (block.content && typeof block.content === "object" && !Array.isArray(block.content)) {
      const contentObj = block.content as Record<string, unknown>;
      if (contentObj.hidden === true || contentObj.revealState === "hidden") {
        continue;
      }
    }
    const { answerRef: _omittedAnswerRef, ...rest } = block;
    void _omittedAnswerRef;
    safeBlocks.push({
      ...rest,
      content: stripSpoilerValue(block.content) as ClientInitBlock["content"],
    });
  }
  return safeBlocks;
}

export function extractSelectionBlockAnchor(
  node: Element | null | undefined,
  root: HTMLElement | null | undefined,
): SelectionAskBlockAnchor | undefined {
  if (!node || !root || typeof node.closest !== "function" || typeof root.contains !== "function") {
    return undefined;
  }
  const blockElement = node.closest("[data-block-id]");
  const blockIdRaw = blockElement && root.contains(blockElement) && typeof blockElement.getAttribute === "function"
    ? blockElement.getAttribute("data-block-id")?.trim()
    : undefined;
  const catalogElement = node.closest("[data-catalog]");
  const catalogRaw = catalogElement && root.contains(catalogElement) && typeof catalogElement.getAttribute === "function"
    ? catalogElement.getAttribute("data-catalog")?.trim()
    : undefined;
  const blockId = blockIdRaw || undefined;
  const catalog = catalogRaw || undefined;
  if (!blockId && !catalog) return undefined;
  return {
    ...(blockId ? { blockId } : {}),
    ...(catalog ? { catalog } : {}),
  };
}

export function buildSelectionAskPayload(input: {
  action: ExplanationAction;
  excerpt: string;
  binding: CurrentStudyContext;
  blockAnchor?: SelectionAskBlockAnchor;
}): SelectionAskPayload {
  const excerpt = input.excerpt.trim().slice(0, SELECTION_ASK_MAX_EXCERPT_LENGTH);
  const prompt = explanationActionPrompt(input.action, excerpt);
  const context = sanitizeSelectionAskContext(input.binding.context);
  const hasBlockAnchor = Boolean(input.blockAnchor && (input.blockAnchor.blockId || input.blockAnchor.catalog));
  return {
    action: input.action,
    excerpt,
    prompt,
    context,
    isQuestion: Boolean(input.binding.isQuestion),
    ...(hasBlockAnchor ? { blockAnchor: input.blockAnchor } : {}),
  };
}

/**
 * Returns a spoiler-free session-level StudyConversationContext whose identity fields
 * (`fragment`, `blockId`, `courseId`, `activityId`, etc.) remain stable across
 * consecutive selection-ask requests within the same study unit, preventing
 * AssistantWorkspace React `key` remounts that would clear ephemeral chat history.
 */
export function resolveCompanionSessionContext(
  baseContext: StudyConversationContext | Record<string, unknown> | null | undefined,
): StudyConversationContext {
  return sanitizeSelectionAskContext(baseContext);
}

/**
 * Converts a SelectionAskRequest into AssistantView's per-turn `promptRequest`
 * carrying the sanitized selected excerpt without mutating session identity.
 */
export function toCompanionPromptRequest(
  askRequest?: SelectionAskRequest | null,
): { id: string; text: string } | undefined {
  if (!askRequest) return undefined;
  const text = askRequest.selectionPayload
    ? formatCompanionSelectionAskText(
        explanationActionPrompt(
          askRequest.selectionPayload.action,
          askRequest.selectionPayload.excerpt.trim().slice(0, SELECTION_ASK_MAX_EXCERPT_LENGTH),
        ),
      )
    : askRequest.text;
  return { id: askRequest.id, text };
}

/**
 * Applies a structured SelectionAskPayload to build a standalone per-turn context:
 * - Sanitizes any spoiler keys out of the context
 * - Replaces whole-unit fragment text with the exact selected excerpt
 * - Narrows blockId to the selected instructional block when not locked to a question attempt
 *
 * Note: Persistent companion hosts (`StudyContextTools`) must pass
 * `resolveCompanionSessionContext` as `AssistantView.studyContext` so changing
 * text selections never changes `AssistantWorkspace`'s React `key`.
 */
export function applySelectionAskPayloadToContext(
  baseContext: StudyConversationContext,
  payload?: SelectionAskPayload | null,
  isQuestion = false,
): StudyConversationContext {
  const sanitizedBase = sanitizeSelectionAskContext(baseContext);
  if (!payload) return sanitizedBase;
  const sanitizedPayloadContext = sanitizeSelectionAskContext(payload.context);
  const merged: StudyConversationContext = {
    ...sanitizedBase,
    ...sanitizedPayloadContext,
    fragment: payload.excerpt,
  };
  const attemptLocked = isQuestion || Boolean(sanitizedBase.attemptId || sanitizedPayloadContext.attemptId);
  if (!attemptLocked && payload.blockAnchor?.blockId && merged.activityId) {
    merged.blockId = payload.blockAnchor.blockId;
  } else if (sanitizedBase.blockId) {
    merged.blockId = sanitizedBase.blockId;
  }
  return merged;
}

export function formatCompanionSelectionAskText(promptText: string): string {
  return `请补充解释这段内容：\n${promptText}`;
}
