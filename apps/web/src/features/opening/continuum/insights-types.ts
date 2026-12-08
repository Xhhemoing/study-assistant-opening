import { z } from "zod";

const widgetStatusSchema = z.enum(["ready", "insufficient_data"]);
export type WidgetStatus = z.infer<typeof widgetStatusSchema>;

export const causeBuckets = ["concept_boundary", "premise_omission", "algebraic_slip", "representation_gap"] as const;
export type RootCauseBucket = typeof causeBuckets[number];
export const circadianBuckets = ["morning", "afternoon", "evening", "late_night"] as const;
export type CircadianBucket = typeof circadianBuckets[number];

const count = z.number().int().nonnegative();
const percent = z.number().int().min(0).max(100);
const probability = z.number().min(0).max(1);
const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });
const group = { groupKey: z.string(), label: z.string() };
const rootCauseSampleSchema = z.object({
  observationId: uuid,
  problemId: uuid.nullable(),
  stemPreview: z.string().nullable(),
  occurredAt: instant,
}).strict();

export const openingAnalyticsInsightsResponseSchema = z.object({
  generatedAt: instant,
  scope: z.object({ workspaceId: uuid, courseId: uuid.nullable(), timeZone: z.string() }).strict(),
  dualLedger: z.object({
    status: widgetStatusSchema,
    minRequiredObservations: z.literal(5),
    totalHeadObservations: count,
    rows: z.array(z.object({
      ...group,
      totalCount: count,
      independentEstablishedCount: count,
      assistedPassCount: count,
      unestablishedOrFailCount: count,
      independentPct: percent,
      assistedWaterPct: percent,
      weakPct: percent,
    }).strict()),
  }).strict(),
  decayHorizon48h: z.object({
    status: widgetStatusSchema,
    minRequiredCards: z.literal(3),
    activeSrsCards: count,
    breachWithin48hCount: count,
    curvePoints: z.array(z.object({
      offsetHours: z.number().int().min(0).max(48),
      meanRetrievability: probability,
      p25Retrievability: probability,
    }).strict()).max(9),
    atRiskCards: z.array(z.object({
      cardId: uuid,
      courseId: uuid.nullable(),
      skillLabel: z.string().nullable(),
      frontPreview: z.string(),
      stabilityDays: z.number().finite().positive(),
      elapsedDaysNow: z.number().finite().nonnegative(),
      rNow: probability,
      r48h: probability,
      hoursUntil85Pct: z.number().min(0).max(48),
      dueAt: instant,
    }).strict()).max(12),
  }).strict(),
  rootCauseMatrix: z.object({
    status: widgetStatusSchema,
    minRequiredFailures: z.literal(4),
    classifiedFailures: count,
    unclassifiedFailures: count,
    rows: z.array(z.object({
      ...group,
      counts: z.object({ concept_boundary: count, premise_omission: count, algebraic_slip: count, representation_gap: count }).strict(),
      topSamples: z.object({
        concept_boundary: rootCauseSampleSchema.optional(),
        premise_omission: rootCauseSampleSchema.optional(),
        algebraic_slip: rootCauseSampleSchema.optional(),
        representation_gap: rootCauseSampleSchema.optional(),
      }).strict(),
    }).strict()),
  }).strict(),
  effectiveFlow: z.object({
    status: widgetStatusSchema,
    minRequiredAttempts: z.literal(5),
    minRequiredMinutes: z.literal(15),
    validAttempts: count,
    totalEffectiveMinutes: count,
    calendar28d: z.array(z.object({
      localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      effectiveMinutes: count,
      attemptCount: count,
      level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    }).strict()).max(28),
    goldenWindow: z.object({
      status: widgetStatusSchema,
      peakBucket: z.enum(circadianBuckets).nullable(),
      buckets: z.array(z.object({
        bucket: z.enum(circadianBuckets),
        effectiveMinutes: count,
        attemptCount: count,
        independentYieldPct: percent,
      }).strict()).max(4),
    }).strict(),
  }).strict(),
  digestionFunnel: z.object({
    status: widgetStatusSchema,
    minRequiredSources: z.literal(1),
    totalSources: count,
    tracks: z.array(z.object({
      mediaTrack: z.enum(["document", "video", "audio"]),
      uploadedCount: count,
      parsedCount: count,
      linkedCount: count,
      independentPassCount: count,
      bottleneckStage: z.enum(["parse", "link", "mastery"]).nullable(),
    }).strict()).max(3),
  }).strict(),
}).strict();
export type OpeningAnalyticsInsightsResponse = z.infer<typeof openingAnalyticsInsightsResponseSchema>;

const position = z.number().finite();
const nodeSchema = z.object({
  x: position.min(0).max(2400),
  y: position.min(0).max(1600),
  archetype: z.enum(["axiom", "theorem", "pitfall", "evidence"]),
  pinned: z.boolean(),
  collapsed: z.boolean().optional(),
}).strict();

export const courseGraphLayoutSchema = z.object({
  schemaVersion: z.literal(1),
  layoutRevision: count.safe(),
  viewMode: z.enum(["architecture", "mindmap"]),
  heatmapEnabled: z.boolean(),
  viewport: z.object({ panX: position, panY: position, zoom: position.min(0.35).max(2) }).strict(),
  nodes: z.record(z.string().min(1), nodeSchema)
    .refine(nodes => Object.keys(nodes).length <= 400, "At most 400 graph nodes are allowed"),
  zones: z.array(z.object({
    id: z.string().min(1),
    label: z.string(),
    x: position,
    y: position,
    width: position.nonnegative(),
    height: position.nonnegative(),
  }).strict()).max(32),
  edgeWaypoints: z.record(z.string().min(1), z.object({
    labelOverride: z.string().optional(),
    bendOffset: position.optional(),
  }).strict()).optional(),
}).strict();
export type CourseGraphLayoutV1 = z.infer<typeof courseGraphLayoutSchema>;
