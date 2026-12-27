import { z } from "zod";

export const sheet = z.object({
  version: z.literal(1),
  topic: z.string().optional(),
  note: z.string(),
  strokes: z.array(z.string().regex(/^M-?\d+ -?\d+l0\.1 0(?:L-?\d+ -?\d+)+$/)),
  count: z.number().int().nonnegative(),
}).strict().refine(value => value.count <= value.strokes.length);
export type CanvasSheet = z.infer<typeof sheet>;
export const revision = z.number().int().min(0).max(2147483647);
export const remoteSheet = z.union([
  z.object({ revision: z.literal(0), sheet: z.null() }),
  z.object({ revision: revision.positive(), sheet }),
]);
export type RemoteSheet = z.infer<typeof remoteSheet>;
export const canvasLimit = 2 * 1024 * 1024;
