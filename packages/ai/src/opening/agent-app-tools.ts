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
