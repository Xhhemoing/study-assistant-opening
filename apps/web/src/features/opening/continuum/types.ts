import { z } from "zod";

/** Five-level continuous zoom scale for the V10.8 Kyoto Vellum Continuum workspace. */
export const continuumScaleSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
export type ContinuumScale = z.infer<typeof continuumScaleSchema>;

/** Layer 1 authoritative 4-state learner mastery words (aligned with UX_AND_AI_POLICY). */
export const continuumMasteryStateSchema = z.enum(["solid", "usable", "weak", "untested"]);
export type ContinuumMasteryState = z.infer<typeof continuumMasteryStateSchema>;

export const CONTINUUM_MASTERY_LABELS: Record<ContinuumMasteryState, string> = {
  solid: "稳固",
  usable: "可用",
  weak: "薄弱",
  untested: "未测",
};

export const CONTINUUM_NODE_KIND_LABELS: Record<string, string> = {
  chapter: "章节主干",
  concept: "核心概念",
  procedure: "解题方法",
  problem_type: "高频题型",
};

export type ContinuumNodeEvidenceSnippet = {
  chunkId: string;
  sourceId: string;
  sourceName: string;
  page: number | null;
  slideLabel: string | null;
  text: string;
};

export const continuumHighlightSchema = z.object({
  id: z.string().min(1).max(120),
  nodeId: z.string().min(1).max(120),
  text: z.string().trim().min(1).max(2000),
  color: z.enum(["yellow", "mint"]),
  createdAt: z.string().datetime(),
}).strict();
export type ContinuumHighlight = z.infer<typeof continuumHighlightSchema>;

export const continuumDogEarSchema = z.object({
  id: z.string().min(1).max(120),
  label: z.string().trim().min(1).max(120),
  scale: continuumScaleSchema,
  nodeId: z.string().min(1).max(120).nullable().optional(),
  sourceId: z.string().uuid().nullable().optional(),
  excerpt: z.string().trim().max(400).optional(),
  createdAt: z.string().datetime(),
}).strict();
export type ContinuumDogEar = z.infer<typeof continuumDogEarSchema>;

export const continuumOpenQuestionSchema = z.object({
  id: z.string().min(1).max(120),
  nodeId: z.string().min(1).max(120).nullable(),
  text: z.string().trim().min(1).max(2000),
  quote: z.string().trim().max(1000).optional(),
  resolved: z.boolean().default(false),
  createdAt: z.string().datetime(),
}).strict();
export type ContinuumOpenQuestion = z.infer<typeof continuumOpenQuestionSchema>;

export const continuumWorkspaceStateSchema = z.object({
  notesByNode: z.record(z.string().min(1).max(120), z.string().max(20000)).default({}),
  highlights: z.array(continuumHighlightSchema).max(200).default([]),
  dogEars: z.array(continuumDogEarSchema).max(40).default([]),
  openQuestions: z.array(continuumOpenQuestionSchema).max(100).default([]),
  readHorizonBySource: z.record(z.string().uuid(), z.number().int().nonnegative()).default({}),
  lastNodeId: z.string().min(1).max(120).nullable().optional(),
  lastScale: continuumScaleSchema.optional(),
  updatedAt: z.string().datetime().optional(),
}).strict();
export type ContinuumWorkspaceState = z.infer<typeof continuumWorkspaceStateSchema>;

export const continuumWorkspaceStatePatchSchema = z.object({
  notesByNode: z.record(z.string().min(1).max(120), z.string().max(20000)).optional(),
  highlights: z.array(continuumHighlightSchema).max(200).optional(),
  dogEars: z.array(continuumDogEarSchema).max(40).optional(),
  openQuestions: z.array(continuumOpenQuestionSchema).max(100).optional(),
  readHorizonBySource: z.record(z.string().uuid(), z.number().int().nonnegative()).optional(),
  lastNodeId: z.string().min(1).max(120).nullable().optional(),
  lastScale: continuumScaleSchema.optional(),
}).strict();
export type ContinuumWorkspaceStatePatch = z.infer<typeof continuumWorkspaceStatePatchSchema>;

/** Node-level assembled payload for Continuum Scale 2/3/4. Never contains hidden answer keys. */
export type ContinuumNodeSummary = {
  id: string;
  label: string;
  kind: string;
  status: string;
  description: string | null;
  masteryState: ContinuumMasteryState;
  masteryLabel: string;
  independentPassCount: number;
  assistedPassCount: number;
  totalObservations: number;
  lastPracticedAt: string | null;
  whyReasons: string[];
  evidenceChunkCount: number;
  evidenceSnippets?: ContinuumNodeEvidenceSnippet[];
  prerequisiteIds: string[];
  dependentIds: string[];
};

export type ContinuumEdgeSummary = {
  from: string;
  to: string;
  kind: string;
  status: string;
};

export type ContinuumSourceSummary = {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  version: number;
  uploadState: string;
  parseState: string;
  purpose: "teaching" | "practice" | "mock_exam" | "reference" | null;
  chunkCount: number;
  mediaKind: "pdf" | "video" | "audio" | "image" | "text" | "other";
  updatedAt: string;
};

export type ContinuumActivitySummary = {
  id: string;
  title: string;
  status: string;
  skillLabel: string | null;
  problemId: string | null;
  itemVersionId: string | null;
  teachingBlockId?: string | null;
  contentVersion?: number | null;
  stemSnapshot: string | null;
  artifactKind: string | null;
  sourceId: string | null;
  physicalPage: number | null;
  updatedAt: string;
};

export type ContinuumCourseAssembly = {
  course: {
    id: string;
    title: string;
    slug: string;
    description: string;
    updatedAt: string;
  };
  knowledge: {
    version: number;
    confirmedCount: number;
    unconfirmedCount: number;
    hasUnconfirmedGraph: boolean;
    nodes: ContinuumNodeSummary[];
    edges: ContinuumEdgeSummary[];
  };
  sources: ContinuumSourceSummary[];
  activities: ContinuumActivitySummary[];
  state: ContinuumWorkspaceState;
  masteryCounts: Record<ContinuumMasteryState, number>;
  lastActivityAt: string | null;
};

export type ContinuumWorkspaceCourseCard = {
  id: string;
  title: string;
  slug: string;
  description: string;
  updatedAt: string;
  lastStudiedAt: string | null;
  sourceCount: number;
  nodeCount: number;
  masteryCounts: Record<ContinuumMasteryState, number>;
  resumeActivityId: string | null;
  resumeActivityTitle: string | null;
  resumeNodeId: string | null;
};

export type ContinuumWorkspaceBootstrap = {
  courses: ContinuumWorkspaceCourseCard[];
  dueReviewCount: number;
  lastStudiedAt: string | null;
  daysSinceLastStudy: number | null;
  reunionNeeded: boolean;
  recentResume: {
    courseId: string;
    courseTitle: string;
    activityId: string | null;
    activityTitle: string | null;
    nodeId: string | null;
    scale: ContinuumScale;
    updatedAt: string;
  } | null;
};

/** Honest resistance zipper stage mapped 1:1 to POST /api/opening/teaching/hint levels 1..4. */
export type ZipperHintStage = 1 | 2 | 3 | 4;

export type ZipperReleasedHint = {
  level: ZipperHintStage;
  layerKind?: string;
  text: string;
  referenceSourceId: string | null;
  releasedAt?: string;
};

export const CONTINUUM_WORKSPACE_STATE_KEY = "continuum.workspace_state.v1" as const;
export const CONTINUUM_GRAPH_LAYOUT_KEY = "continuum.graph_layout.v1" as const;
export const CONTINUUM_SOURCE_PLAYBACK_KEY = "continuum.source_playback.v1" as const;
