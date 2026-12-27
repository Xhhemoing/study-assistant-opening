import { z } from "zod";
import { agentRunStatusSchema } from "./agent-runs";
import { isoDateTimeSchema, uuidSchema } from "./foundation";
import { citationSchema } from "./sources";

/** Discoverable conversation row — no client-seeded id required (RU-02). */
export const conversationSummarySchema = z
  .object({
    id: uuidSchema,
    title: z.string().min(1).max(200),
    courseId: uuidSchema.nullable(),
    updatedAt: isoDateTimeSchema,
    lastTurnPreview: z.string().max(280).nullable(),
    agentRun: z.strictObject({ id: uuidSchema, status: agentRunStatusSchema }).optional(),
  })
  .strict();

export const providerHistoryMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    text: z.string().max(20_000),
  })
  .strict();

/** Resume/UI history: additive citations, never sent as provider history. */
export const resumeHistoryMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    text: z.string().max(20_000),
    citations: z.array(citationSchema).max(64).optional(),
  })
  .strict();

/**
 * Server-assembled resume for provider continuity (RU-02).
 * Clients list/discover then request resume; they do not invent history.
 */
export const conversationResumeSchema = z
  .object({
    conversationId: uuidSchema,
    courseId: uuidSchema.nullable(),
    currentPage: z.number().int().positive().nullable().optional(),
    chunkId: uuidSchema.nullable().optional(),
    sourceIds: z.array(uuidSchema).max(32),
    boundedHistory: z.array(resumeHistoryMessageSchema).max(40),
    /** True when older turns exist but were omitted (AC07). */
    historyTruncated: z.boolean(),
  })
  .strict();

export type ConversationSummary = z.infer<typeof conversationSummarySchema>;
export type ConversationResume = z.infer<typeof conversationResumeSchema>;
