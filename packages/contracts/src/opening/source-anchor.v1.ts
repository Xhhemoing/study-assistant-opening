import { z } from "zod";

/**
 * V1.0 4-field minimal SourceAnchor subset (Master Bible v3.0 Ch. 3.1 & Ch. 7.1).
 * Optional V1.1 fields (such as `v`, `bbox`, `t`, `sheet`, `TextQuoteSelector`)
 * are safely stripped at parse time without breaking V1.0 consumers.
 */
export const sourceAnchorV1Schema = z
  .object({
    srcId: z.string().trim().min(1).max(256),
    page: z.number().int().min(1),
    segId: z.string().trim().min(1).max(256).optional(),
    eqHash: z.string().trim().min(1).max(256).optional(),
  })
  .strip();

export type SourceAnchorV1 = z.infer<typeof sourceAnchorV1Schema>;

export const LONG_PAPER_RENDER_CONTRACT = {
  semanticTextDomUnload: false,
  mathHydrationRootMarginPx: 1200,
  activePdfCanvasWindowPages: 3,
  lowResPlaceholderScale: 0.25,
  contentVisibilityScope: "offscreen_pdf_canvas_wrapper_only",
  disablePyodideBelowViewportPx: 768,
} as const;

export type LongPaperRenderContract = typeof LONG_PAPER_RENDER_CONTRACT;

export const SOURCE_ANCHOR_ATTRIBUTE_PRIORITY = [
  "data-eq-hash",
  "data-seg-id",
  "data-page",
] as const;

export type SourceAnchorSelectorAttribute = (typeof SOURCE_ANCHOR_ATTRIBUTE_PRIORITY)[number];

function escapeCssAttributeValue(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\a ")
    .replace(/\r/g, "\\d ");
}

/**
 * Returns deterministic CSS attribute selectors in strict priority order:
 * `data-eq-hash` -> `data-seg-id` -> `data-page`.
 */
export function resolveSourceAnchorSelectorOrder(anchor: SourceAnchorV1): string[] {
  const parsed = sourceAnchorV1Schema.parse(anchor);
  const selectors: string[] = [];
  if (parsed.eqHash) {
    selectors.push(`[data-eq-hash="${escapeCssAttributeValue(parsed.eqHash)}"]`);
  }
  if (parsed.segId) {
    selectors.push(`[data-seg-id="${escapeCssAttributeValue(parsed.segId)}"]`);
  }
  selectors.push(`[data-page="${parsed.page}"]`);
  return selectors;
}
