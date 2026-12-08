import type { StageSubMode, VellumAnchorV1 } from "./stage-types";

export type { StageSubMode };

export type AnchorMatchKind = "eqHash" | "segId" | "page";

export type AnchorJumpResult = {
  matchedBy: AnchorMatchKind | null;
  driftPx: number;
};

/**
 * Escapes CSS attribute selector values using native `CSS.escape` when available,
 * with a deterministic fallback for jsdom or non-browser environments.
 */
export function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&").replace(/[\0-\x1f\x7f]/g, (ch) => {
    return `\\${ch.codePointAt(0)!.toString(16)} `;
  });
}

function resolveAnchorMatch(
  container: ParentNode,
  anchor: VellumAnchorV1,
): { node: HTMLElement | null; matchedBy: AnchorMatchKind | null } {
  if (anchor.eqHash) {
    const escaped = escapeCssAttrValue(anchor.eqHash);
    const eqNode = container.querySelector<HTMLElement>(`[data-eq-hash="${escaped}"]`);
    if (eqNode) {
      return { node: eqNode, matchedBy: "eqHash" };
    }
  }

  if (anchor.segId) {
    const escaped = escapeCssAttrValue(anchor.segId);
    const segNode = container.querySelector<HTMLElement>(`[data-seg-id="${escaped}"]`);
    if (segNode) {
      return { node: segNode, matchedBy: "segId" };
    }
  }

  const escapedPage = escapeCssAttrValue(String(anchor.page));
  const pageNode = container.querySelector<HTMLElement>(
    `[data-source-page="${escapedPage}"], [data-page="${escapedPage}"]`,
  );
  if (pageNode) {
    return { node: pageNode, matchedBy: "page" };
  }

  return { node: null, matchedBy: null };
}

/**
 * Strictly ordered synchronous DOM resolution:
 * `data-eq-hash` -> `data-seg-id` -> `data-source-page` / `data-page`.
 */
export function resolveAnchorDomNode(
  container: ParentNode,
  anchor: VellumAnchorV1,
): HTMLElement | null {
  return resolveAnchorMatch(container, anchor).node;
}

/**
 * Captures the anchor element's pixel offset from the top of the scroll container
 * right before a cross-mode switch (`original <-> reading <-> bilingual`).
 */
export function captureViewportAnchorOffset(
  scrollContainer: HTMLElement,
  anchor: VellumAnchorV1,
): number {
  const node = resolveAnchorDomNode(scrollContainer, anchor);
  if (!node) return 0;
  return node.getBoundingClientRect().top - scrollContainer.getBoundingClientRect().top;
}

/**
 * Synchronous (<15ms) DOM jump with cross-mode scroll offset compensation.
 * Never uses `behavior: "smooth"` so visual drift stays deterministically `<= 12px`.
 */
export function jumpToSourceAnchorSync(
  scrollContainer: HTMLElement,
  anchor: VellumAnchorV1,
  previousAnchorTopOffsetPx = 0,
): AnchorJumpResult {
  const { node, matchedBy } = resolveAnchorMatch(scrollContainer, anchor);
  if (!node || !matchedBy) {
    return { matchedBy: null, driftPx: 0 };
  }

  const containerTop = scrollContainer.getBoundingClientRect().top;
  const currentOffset = node.getBoundingClientRect().top - containerTop;
  const delta = currentOffset - previousAnchorTopOffsetPx;
  const nextScrollTop = Math.max(0, scrollContainer.scrollTop + delta);

  scrollContainer.scrollTop = nextScrollTop;

  const afterTop = node.getBoundingClientRect().top;
  const afterContainerTop = scrollContainer.getBoundingClientRect().top;
  const afterOffset = afterTop - afterContainerTop;
  const driftPx = afterOffset - previousAnchorTopOffsetPx;

  return { matchedBy, driftPx };
}
