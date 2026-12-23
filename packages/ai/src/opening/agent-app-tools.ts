import { providerToolSchema } from "@aistudy/contracts";

const objectParameters = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  additionalProperties: false,
  required,
});

export const agentAppReadTools = [
  providerToolSchema.parse({
    name: "list_courses",
    description: "List the learner's active courses and their visible material counts.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_materials",
    description: "List uploaded materials visible to this workspace, excluding privacy-fenced or mock-exam sources.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "search_material_content",
    description: "Search visible cloud-eligible ready material chunks for a short phrase and return bounded public excerpts.",
    parameters: objectParameters({ query: { type: "string", minLength: 1, maxLength: 200 }, sourceId: { type: "string" } }, ["query"]),
  }),
  providerToolSchema.parse({
    name: "list_notes",
    description: "List the learner's active library notes without hidden answer keys.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_review_cards",
    description: "List a bounded sample of the learner's readable review cards (prompts and due state without answer keys).",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "get_today_plan",
    description: "Read today's scoped study tasks and completion state.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_memories",
    description: "List active non-expired learner memories that are eligible for assistant context.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "get_course_detail",
    description: "Inspect one course's metadata, attached visible materials and notes, active learning goals, and active requirements.",
    parameters: objectParameters({ courseId: { type: "string" } }, ["courseId"]),
  }),
  providerToolSchema.parse({
    name: "list_learning_goals",
    description: "List course learning goals (target dates, weekly minutes, learning mode, lifecycle, and success criteria).",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "get_material_detail",
    description: "Inspect metadata and a bounded preview of up to 6 chunks for a visible non-excluded, non-mock-exam material.",
    parameters: objectParameters({ sourceId: { type: "string" } }, ["sourceId"]),
  }),
  providerToolSchema.parse({
    name: "read_note",
    description: "Read a learner library note's title, tags, and redacted body text while enforcing privacy provenance fences.",
    parameters: objectParameters({ noteId: { type: "string" } }, ["noteId"]),
  }),
  providerToolSchema.parse({
    name: "get_review_summary",
    description: "Summarize active review cards, due counts, and a bounded sample of due prompts without answer keys.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "get_error_ledger",
    description: "Inspect recent incorrect learning observations (head revisions only, without answer keys), active escalations, and pending retest activities.",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
  providerToolSchema.parse({
    name: "get_explanation_profile",
    description: "Read the learner's persisted explanation preferences and assessment/retest toggle settings.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "list_external_connections",
    description: "List configured external account connections and safe MCP/A2A connector metadata without any credentials or secrets.",
    parameters: objectParameters({}),
  }),
  providerToolSchema.parse({
    name: "get_learner_state_summary",
    description: "Read the scoped learner_state summary (and exam_sprint snapshot when no courseId is given).",
    parameters: objectParameters({ courseId: { type: "string" } }),
  }),
] as const;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type OptionalUuidResult =
  | { ok: true; value: string | null }
  | { ok: false };

export function parseRawToolArguments(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function parseOptionalUuidFilter(value: unknown): OptionalUuidResult {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  return uuidPattern.test(trimmed) ? { ok: true, value: trimmed.toLowerCase() } : { ok: false };
}

export function escapeSqlLikePattern(value: string): string {
  return value.replace(/[\\%_]/gu, match => `\\${match}`);
}
