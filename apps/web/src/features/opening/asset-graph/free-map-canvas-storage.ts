import type { MapPoint } from "./free-map-canvas-geometry";

export function freeMapStorageKey(persistKey: string | undefined): string | null {
  return persistKey ? `aistudy/free-map/geometry/${encodeURIComponent(persistKey)}` : null;
}

/** localStorage is an untrusted boundary. Retain coordinates, never captions or study evidence. */
export function decodeFreeMapPositions(raw: string | null): Record<string, MapPoint> {
  if (!raw || raw.length > 2_000_000) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([id, point]) => {
      if (!point || typeof point !== "object") return [];
      const { x, y } = point as Record<string, unknown>;
      return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 10_000_000 && Math.abs(y) <= 10_000_000
        ? [[id, { x, y }]] : [];
    }));
  } catch { return {}; }
}
