import { z } from "zod";

/**
 * Single Source of Truth Zod schemas for ` ```jingwei-scene ` visual animation blocks.
 * Shared by backend compliance-verifier (`@aistudy/domain`) and frontend `<JingweiScenePlayer />` (`apps/web`).
 */
export const SAFE_SCENE_FN_IDS = [
  "sin(x)",
  "cos(x)",
  "tan(x)",
  "x",
  "x^2",
  "x^3",
  "1/x",
  "sqrt(x)",
  "e^x",
  "ln(x)",
  "abs(x)",
  "sinc(x)",
  "1/(1+x^2)",
] as const;

export type SafeSceneFnId = (typeof SAFE_SCENE_FN_IDS)[number];

const SCENE_EMOJI_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)?(?:\u200D(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\p{Emoji_Modifier}|\uFE0F)?)*|\uFE0F)/gu;

const SCENE_PROTECTED_SYMBOLS = new Set([
  "→", "←", "↑", "↓", "↔", "↕", "↖", "↗", "↘", "↙", "⤴", "⤵",
  "⇒", "⇐", "⇑", "⇓", "⇔", "⟶", "↦", "≠", "≤", "≥", "≈", "≡", "∈", "∉",
  "⊂", "⊆", "⊃", "⊇", "∪", "∩", "∅", "∞", "∑", "∏", "∫", "∮", "∂", "∇",
  "√", "±", "×", "÷", "·", "⊥", "∥", "∠", "∀", "∃", "¬", "∧", "∨",
  "○", "●", "△", "▲", "□", "■", "◇", "◆", "©", "®", "™",
]);

function cleanSceneText(raw: string, maxLen: number): string {
  const noHtml = raw.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  const noEmoji = noHtml.replace(SCENE_EMOJI_RE, (m) => {
    const norm = m.replace(/\uFE0F/g, "");
    return SCENE_PROTECTED_SYMBOLS.has(norm) ? norm : "";
  });
  const trimmed = noEmoji.replace(/\s+/g, " ").trim();
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

const safeSceneText = (maxLen: number) =>
  z.string().trim().min(1).transform((v) => cleanSceneText(v, maxLen)).refine((v) => v.length > 0);

export const gridCancelSceneSchema = z.object({
  kind: z.literal("grid_cancel"),
  title: safeSceneText(28),
  mode: z.literal("green_circulation").default("green_circulation"),
  grid_n: z.number().int().min(2).max(5).default(3),
  steps: z.array(z.object({
    phase: z.enum(["subdivide", "pair_highlight", "cancel_inner", "boundary_only"]),
    caption: safeSceneText(48),
  })).min(2).max(5),
});

export const sceneCurveSpecSchema = z.discriminatedUnion("fn", [
  z.object({
    id: z.string().min(1).max(20),
    fn: z.enum(SAFE_SCENE_FN_IDS),
    a: z.number().finite().optional(),
    k: z.number().finite().optional(),
    c: z.number().finite().optional(),
    label: safeSceneText(18).optional(),
    role: z.enum(["primary", "overlay_dashed", "overlay_accent"]).default("primary"),
  }),
  z.object({
    id: z.string().min(1).max(20),
    fn: z.literal("poly"),
    coeffs: z.array(z.number().finite()).min(1).max(6),
    label: safeSceneText(18).optional(),
    role: z.enum(["primary", "overlay_dashed", "overlay_accent"]).default("overlay_accent"),
  }),
  z.object({
    id: z.string().min(1).max(20),
    fn: z.literal("points"),
    points: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2).max(36),
    label: safeSceneText(18).optional(),
    role: z.enum(["primary", "overlay_dashed", "overlay_accent"]).default("primary"),
  }),
]);

export const curveProbeSceneSchema = z.object({
  kind: z.literal("curve_probe"),
  title: safeSceneText(28),
  domain: z.tuple([z.number().finite(), z.number().finite()]).refine(([a, b]) => b > a),
  y_range: z.tuple([z.number().finite(), z.number().finite()]).refine(([a, b]) => b > a),
  curves: z.array(sceneCurveSpecSchema).min(1).max(4),
  probes: z.array(z.object({
    id: z.string().min(1).max(20),
    type: z.enum(["point", "hole", "vertical_gap"]),
    curve_id: z.string().min(1).max(20),
    compare_id: z.string().min(1).max(20).optional(),
    at_x: z.number().finite(),
    label: safeSceneText(16).optional(),
  })).max(4).default([]),
  steps: z.array(z.object({
    active_ids: z.array(z.string()).min(1).max(8),
    context_ids: z.array(z.string()).max(8).default([]),
    caption: safeSceneText(48),
  })).min(2).max(5),
});

export const memoryFramesSceneSchema = z.object({
  kind: z.literal("memory_frames"),
  title: safeSceneText(28),
  capacity: z.number().int().min(2).max(6),
  policy: z.enum(["LRU", "FIFO", "OPT", "CLOCK"]),
  sequence: z.array(z.union([z.number(), z.string()]).transform((v) => cleanSceneText(String(v), 6))).min(2).max(12),
  captions: z.record(z.string(), safeSceneText(48)).optional(),
  steps: z.array(z.object({
    cursor: z.number().int().min(0).max(11),
    caption: safeSceneText(48),
  })).min(2).max(12).optional(),
});

export const waveTraceSceneSchema = z.object({
  kind: z.literal("wave_trace"),
  title: safeSceneText(28),
  mode: z.enum(["line_plot", "digital_pulse"]).default("line_plot"),
  axes: z.object({
    x_label: safeSceneText(12),
    y_label: safeSceneText(12),
    x_max: z.number().positive(),
    y_max: z.number().positive(),
  }),
  series: z.array(z.object({
    id: z.string().min(1).max(20),
    label: safeSceneText(16),
    points: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2).max(24),
  })).min(1).max(2),
  thresholds: z.array(z.object({
    y: z.number().finite(),
    label: safeSceneText(14),
  })).max(2).default([]),
  steps: z.array(z.object({
    reveal_to_x: z.number().finite(),
    caption: safeSceneText(48),
  })).min(2).max(5),
});

export const conceptStageSceneSchema = z.object({
  kind: z.literal("concept_stage"),
  title: safeSceneText(28),
  skeleton: z.enum(["pipeline_chain", "layered_stack", "dual_compare"]).default("pipeline_chain"),
  items: z.array(z.object({
    id: z.string().min(1).max(20),
    label: safeSceneText(14),
    sub: safeSceneText(14).optional(),
    side: z.enum(["left", "right"]).optional(),
  })).min(2).max(6),
  links: z.array(z.object({
    id: z.string().min(1).max(20),
    from: z.string().min(1).max(20),
    to: z.string().min(1).max(20),
    label: safeSceneText(12).optional(),
  })).max(10).default([]),
  steps: z.array(z.object({
    focus_ids: z.array(z.string()).min(1).max(12),
    cancel_ids: z.array(z.string()).max(8).default([]),
    caption: safeSceneText(48),
  })).min(2).max(5),
});

export const jingweiSceneSchema = z.discriminatedUnion("kind", [
  gridCancelSceneSchema,
  curveProbeSceneSchema,
  memoryFramesSceneSchema,
  waveTraceSceneSchema,
  conceptStageSceneSchema,
]);

export type JingweiSceneContract = z.infer<typeof jingweiSceneSchema>;

/** Shared strict parser for both backend compliance verification and frontend rendering. */
export function parseJingweiSceneContract(raw: string): JingweiSceneContract | null {
  try {
    const obj = JSON.parse(raw.trim());
    const parsed = jingweiSceneSchema.safeParse(obj);
    if (!parsed.success) return null;
    if (parsed.data.kind === "concept_stage") {
      const validIds = new Set(parsed.data.items.map((item) => item.id));
      return {
        ...parsed.data,
        links: parsed.data.links.filter((link) => validIds.has(link.from) && validIds.has(link.to)),
      };
    }
    return parsed.data;
  } catch {
    return null;
  }
}
