import { z } from "zod";

/**
 * 5 Zero-Coordinate Deterministic Visual & Lightweight Stepped-Animation Primitives
 * (` ```jingwei-scene `). Zero raw HTML, zero eval(), zero LLM pixel-coordinate hallucinations.
 */

const SAFE_FN_IDS = [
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

export type SafeFnId = (typeof SAFE_FN_IDS)[number];

const EMOJI_STRIP_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)?(?:\u200D(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\p{Emoji_Modifier}|\uFE0F)?)*|\uFE0F)/gu;

const PROTECTED_SYMBOLS = new Set([
  "→", "←", "↔", "↕", "⇒", "⇔", "⟶", "↦", "≠", "≤", "≥", "≈", "≡", "∈", "∉",
  "⊂", "⊆", "⊃", "⊇", "∪", "∩", "∅", "∞", "∑", "∏", "∫", "∮", "∂", "∇",
  "√", "±", "×", "÷", "·", "⊥", "∥", "∠", "∀", "∃", "¬", "∧", "∨",
  "○", "●", "△", "▲", "□", "■", "◇", "◆", "©", "®", "™",
]);

function cleanSceneText(raw: string, maxLen: number): string {
  const noHtml = raw.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  const noEmoji = noHtml.replace(EMOJI_STRIP_RE, (m) => {
    const norm = m.replace(/\uFE0F/g, "");
    return PROTECTED_SYMBOLS.has(norm) ? norm : "";
  });
  const trimmed = noEmoji.replace(/\s+/g, " ").trim();
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

const safeText = (maxLen: number) =>
  z.string().trim().min(1).transform((v) => cleanSceneText(v, maxLen)).refine((v) => v.length > 0);

// 1. grid_cancel: Green's theorem circulation cancellation / divergence flux / 2x2 eigen transform
export const gridCancelSceneSchema = z.object({
  kind: z.literal("grid_cancel"),
  title: safeText(28),
  mode: z.literal("green_circulation").default("green_circulation"),
  grid_n: z.number().int().min(2).max(5).default(3),
  steps: z.array(z.object({
    phase: z.enum(["subdivide", "pair_highlight", "cancel_inner", "boundary_only"]),
    caption: safeText(48),
  })).min(2).max(5),
});

// 2. curve_probe: closed-set SAFE_FN_REGISTRY + Horner polynomial + discrete points
const curveSpecSchema = z.discriminatedUnion("fn", [
  z.object({
    id: z.string().min(1).max(20),
    fn: z.enum(SAFE_FN_IDS),
    a: z.number().finite().optional(),
    k: z.number().finite().optional(),
    c: z.number().finite().optional(),
    label: safeText(18).optional(),
    role: z.enum(["primary", "overlay_dashed", "overlay_accent"]).default("primary"),
  }),
  z.object({
    id: z.string().min(1).max(20),
    fn: z.literal("poly"),
    coeffs: z.array(z.number().finite()).min(1).max(6),
    label: safeText(18).optional(),
    role: z.enum(["primary", "overlay_dashed", "overlay_accent"]).default("overlay_accent"),
  }),
  z.object({
    id: z.string().min(1).max(20),
    fn: z.literal("points"),
    points: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2).max(36),
    label: safeText(18).optional(),
    role: z.enum(["primary", "overlay_dashed", "overlay_accent"]).default("primary"),
  }),
]);

export const curveProbeSceneSchema = z.object({
  kind: z.literal("curve_probe"),
  title: safeText(28),
  domain: z.tuple([z.number().finite(), z.number().finite()]).refine(([a, b]) => b > a),
  y_range: z.tuple([z.number().finite(), z.number().finite()]).refine(([a, b]) => b > a),
  curves: z.array(curveSpecSchema).min(1).max(4),
  probes: z.array(z.object({
    id: z.string().min(1).max(20),
    type: z.enum(["point", "hole", "vertical_gap"]),
    curve_id: z.string().min(1).max(20),
    compare_id: z.string().min(1).max(20).optional(),
    at_x: z.number().finite(),
    label: safeText(16).optional(),
  })).max(4).default([]),
  steps: z.array(z.object({
    active_ids: z.array(z.string()).min(1).max(8),
    context_ids: z.array(z.string()).max(8).default([]),
    caption: safeText(48),
  })).min(2).max(5),
});

// 3. memory_frames: deterministic LRU/FIFO/OPT/CLOCK page replacement simulator
export const memoryFramesSceneSchema = z.object({
  kind: z.literal("memory_frames"),
  title: safeText(28),
  capacity: z.number().int().min(2).max(6),
  policy: z.enum(["LRU", "FIFO", "OPT", "CLOCK"]),
  sequence: z.array(z.union([z.number(), z.string()]).transform((v) => cleanSceneText(String(v), 6))).min(2).max(12),
  captions: z.record(z.string(), safeText(48)).optional(),
  steps: z.array(z.object({
    cursor: z.number().int().min(0).max(11),
    caption: safeText(48),
  })).min(2).max(12).optional(),
});

// 4. wave_trace: TCP Reno/NewReno congestion window / complexity / digital pulse
export const waveTraceSceneSchema = z.object({
  kind: z.literal("wave_trace"),
  title: safeText(28),
  mode: z.enum(["line_plot", "digital_pulse"]).default("line_plot"),
  axes: z.object({
    x_label: safeText(12),
    y_label: safeText(12),
    x_max: z.number().positive(),
    y_max: z.number().positive(),
  }),
  series: z.array(z.object({
    id: z.string().min(1).max(20),
    label: safeText(16),
    points: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2).max(24),
  })).min(1).max(2),
  thresholds: z.array(z.object({
    y: z.number().finite(),
    label: safeText(14),
  })).max(2).default([]),
  steps: z.array(z.object({
    reveal_to_x: z.number().finite(),
    caption: safeText(48),
  })).min(2).max(5),
});

// 5. concept_stage: universal zero-coordinate mechanism board (auto 2-row snake wrap for 4..6 items)
export const conceptStageSceneSchema = z.object({
  kind: z.literal("concept_stage"),
  title: safeText(28),
  skeleton: z.enum(["pipeline_chain", "layered_stack", "dual_compare"]).default("pipeline_chain"),
  items: z.array(z.object({
    id: z.string().min(1).max(20),
    label: safeText(14),
    sub: safeText(14).optional(),
    side: z.enum(["left", "right"]).optional(),
  })).min(2).max(6),
  links: z.array(z.object({
    id: z.string().min(1).max(20),
    from: z.string().min(1).max(20),
    to: z.string().min(1).max(20),
    label: safeText(12).optional(),
  })).max(10).default([]),
  steps: z.array(z.object({
    focus_ids: z.array(z.string()).min(1).max(12),
    cancel_ids: z.array(z.string()).max(8).default([]),
    caption: safeText(48),
  })).min(2).max(5),
});

export const jingweiSceneSchema = z.discriminatedUnion("kind", [
  gridCancelSceneSchema,
  curveProbeSceneSchema,
  memoryFramesSceneSchema,
  waveTraceSceneSchema,
  conceptStageSceneSchema,
]);

export type JingweiScene = z.infer<typeof jingweiSceneSchema>;
export type CurveSpec = z.infer<typeof curveSpecSchema>;

/** Safely parses raw `jingwei-scene` JSON, stripping emojis and pruning dangling concept_stage links. */
export function parseJingweiSceneJson(raw: string): JingweiScene | null {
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

/** Zero-eval deterministic evaluator for closed-set SafeFnId + Horner poly. */
export function evalSafeCurve(curve: CurveSpec, x: number): number {
  if (curve.fn === "points") return Number.NaN;
  if (curve.fn === "poly") {
    let acc = 0;
    for (let i = curve.coeffs.length - 1; i >= 0; i -= 1) {
      acc = acc * x + curve.coeffs[i]!;
    }
    return acc;
  }
  const a = curve.a ?? 1;
  const k = curve.k ?? 1;
  const c = curve.c ?? 0;
  const u = k * x;
  let base: number;
  switch (curve.fn) {
    case "sin(x)": base = Math.sin(u); break;
    case "cos(x)": base = Math.cos(u); break;
    case "tan(x)":
      if (Math.abs(Math.cos(u)) < 1e-4) return Number.NaN;
      base = Math.tan(u);
      break;
    case "x": base = u; break;
    case "x^2": base = u * u; break;
    case "x^3": base = u * u * u; break;
    case "1/x":
      if (Math.abs(u) < 1e-6) return Number.NaN;
      base = 1 / u;
      break;
    case "sqrt(x)":
      if (u < 0) return Number.NaN;
      base = Math.sqrt(u);
      break;
    case "e^x": base = Math.exp(u); break;
    case "ln(x)":
      if (u <= 1e-6) return Number.NaN;
      base = Math.log(u);
      break;
    case "abs(x)": base = Math.abs(u); break;
    case "sinc(x)": base = Math.abs(u) < 1e-6 ? 1 : Math.sin(u) / u; break;
    case "1/(1+x^2)": base = 1 / (1 + u * u); break;
  }
  const y = a * base + c;
  return Number.isFinite(y) ? y : Number.NaN;
}

/**
 * 5-step deterministic SVG path sampler with singularity split + viewport boundary intersection:
 * 1) Domain filter, 2) Opposite-side asymptote split, 3) Slope explosion split,
 * 4) Linear viewport-edge intersection (so ln(x) meets yMin cleanly), 5) Skip double-out segments.
 */
export function buildSafeCurveSvgPath(
  curve: CurveSpec,
  domain: [number, number],
  yRange: [number, number],
  plot: { x: number; y: number; w: number; h: number },
  samples = 240,
): string {
  const [xMin, xMax] = domain;
  const [yMin, yMax] = yRange;
  const spanY = yMax - yMin;
  const spanX = xMax - xMin;

  const toSvg = (x: number, y: number): [number, number] => [
    plot.x + ((x - xMin) / spanX) * plot.w,
    plot.y + ((yMax - y) / spanY) * plot.h,
  ];

  const rawPts: Array<[number, number]> =
    curve.fn === "points"
      ? curve.points.filter(([px, py]) => Number.isFinite(px) && Number.isFinite(py))
      : Array.from({ length: samples + 1 }, (_, i) => {
          const x = xMin + (spanX * i) / samples;
          return [x, evalSafeCurve(curve, x)] as [number, number];
        });

  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  const flush = () => {
    if (current.length >= 2) segments.push(current);
    current = [];
  };

  const inY = (y: number) => y >= yMin && y <= yMax;
  const intersectEdge = (x1: number, y1: number, x2: number, y2: number, edgeY: number): [number, number] => {
    const t = (edgeY - y1) / (y2 - y1);
    return [x1 + t * (x2 - x1), edgeY];
  };

  for (let i = 0; i < rawPts.length - 1; i += 1) {
    const [x1, y1] = rawPts[i]!;
    const [x2, y2] = rawPts[i + 1]!;
    if (!Number.isFinite(y1) || !Number.isFinite(y2)) {
      flush();
      continue;
    }
    // Cross-asymptote opposite-side jump (e.g. 1/x across 0, tan(x) across pi/2)
    if ((y1 > yMax && y2 < yMin) || (y1 < yMin && y2 > yMax)) {
      flush();
      continue;
    }
    // Both outside on the same side
    if ((y1 > yMax && y2 > yMax) || (y1 < yMin && y2 < yMin)) {
      flush();
      continue;
    }
    // Extreme jump with one endpoint outside
    if (Math.abs(y2 - y1) > 1.8 * spanY && (!inY(y1) || !inY(y2))) {
      flush();
      continue;
    }
    let p1: [number, number] = [x1, y1];
    let p2: [number, number] = [x2, y2];
    if (!inY(y1) && inY(y2)) {
      p1 = intersectEdge(x1, y1, x2, y2, y1 > yMax ? yMax : yMin);
    } else if (inY(y1) && !inY(y2)) {
      p2 = intersectEdge(x1, y1, x2, y2, y2 > yMax ? yMax : yMin);
    }
    if (current.length === 0) current.push(p1);
    current.push(p2);
    if (!inY(y2)) flush();
  }
  flush();

  return segments
    .map((seg) =>
      seg
        .map(([px, py], idx) => {
          const [sx, sy] = toSvg(px, py);
          return `${idx === 0 ? "M" : "L"}${sx.toFixed(2)},${sy.toFixed(2)}`;
        })
        .join(" "),
    )
    .join(" ");
}

export type SimulatedMemoryStep = {
  stepIndex: number;
  page: string;
  slots: Array<string | null>;
  focusSlot: number;
  evicted: string | null;
  status: "MISS" | "HIT" | "EVICT";
  caption: string;
};

/**
 * Pure deterministic 408 page replacement simulator (LRU / FIFO / OPT / CLOCK).
 * Eliminates LLM arithmetic errors AND validates optional captions so visuals and text never disagree.
 */
export function simulatePageReplacement(input: {
  capacity: number;
  policy: "LRU" | "FIFO" | "OPT" | "CLOCK";
  sequence: readonly string[];
  captions?: Readonly<Record<string, string>>;
}): SimulatedMemoryStep[] {
  const { capacity, policy, sequence, captions } = input;
  const slots: Array<string | null> = Array.from({ length: capacity }, () => null);
  const lastUsed = new Array<number>(capacity).fill(-1);
  const loadedAt = new Array<number>(capacity).fill(-1);
  const refBits = new Array<number>(capacity).fill(0);
  let clockHand = 0;

  const results: SimulatedMemoryStep[] = [];
  for (let t = 0; t < sequence.length; t += 1) {
    const page = sequence[t]!;
    const hitIdx = slots.indexOf(page);
    let status: "MISS" | "HIT" | "EVICT";
    let focusSlot: number;
    let evicted: string | null = null;

    if (hitIdx >= 0) {
      status = "HIT";
      focusSlot = hitIdx;
      lastUsed[hitIdx] = t;
      refBits[hitIdx] = 1;
    } else {
      const emptyIdx = slots.indexOf(null);
      if (emptyIdx >= 0) {
        status = "MISS";
        focusSlot = emptyIdx;
        slots[emptyIdx] = page;
        lastUsed[emptyIdx] = t;
        loadedAt[emptyIdx] = t;
        refBits[emptyIdx] = 1;
      } else {
        status = "EVICT";
        let victim = 0;
        if (policy === "LRU") {
          for (let i = 1; i < capacity; i += 1) {
            if (lastUsed[i]! < lastUsed[victim]!) victim = i;
          }
        } else if (policy === "FIFO") {
          for (let i = 1; i < capacity; i += 1) {
            if (loadedAt[i]! < loadedAt[victim]!) victim = i;
          }
        } else if (policy === "OPT") {
          let farthest = -1;
          for (let i = 0; i < capacity; i += 1) {
            const nextUse = sequence.indexOf(slots[i]!, t + 1);
            const dist = nextUse === -1 ? Number.POSITIVE_INFINITY : nextUse;
            if (dist > farthest) {
              farthest = dist;
              victim = i;
            }
          }
        } else {
          while (refBits[clockHand] === 1) {
            refBits[clockHand] = 0;
            clockHand = (clockHand + 1) % capacity;
          }
          victim = clockHand;
          clockHand = (clockHand + 1) % capacity;
        }
        evicted = slots[victim]!;
        slots[victim] = page;
        lastUsed[victim] = t;
        loadedAt[victim] = t;
        refBits[victim] = 1;
        focusSlot = victim;
      }
    }

    const fallbackCaption =
      status === "HIT"
        ? policy === "LRU"
          ? `访问页面 ${page} 直接命中，把 ${page} 刷新到最新位置。`
          : `访问页面 ${page} 直接命中，队列顺序保持不变。`
        : status === "MISS"
          ? `页面 ${page} 住进空闲页框，目前共占用了 ${slots.filter(Boolean).length} 个框。`
          : policy === "LRU"
            ? `内存已满，最久没碰过的页面 ${evicted} 被换成 ${page}。`
            : policy === "FIFO"
              ? `内存已满，最早进来的页面 ${evicted} 先出队，换入 ${page}。`
              : `内存已满，按 ${policy} 策略把页面 ${evicted} 换成 ${page}。`;

    const rawCustom = captions?.[String(t)]?.trim();
    const captionConsistent =
      Boolean(rawCustom) &&
      !(status === "HIT" && /(?:淘汰|置换|缺页|换出)/.test(rawCustom!)) &&
      !(status === "EVICT" && /(?:直接命中|未缺页)/.test(rawCustom!));

    results.push({
      stepIndex: t,
      page,
      slots: [...slots],
      focusSlot,
      evicted,
      status,
      caption: captionConsistent ? rawCustom! : fallbackCaption,
    });
  }
  return results;
}
