import { mkdtemp, readdir, rmdir, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Sql } from "postgres";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import type { OpeningJobRecord } from "@aistudy/database";
import {
  CONTINUUM_MEDIA_DENSITY_CURVE_KEY,
  MEDIA_DENSITY_HIGH_THRESHOLD,
  computeMediaDensityCurve,
  createParseMediaHandler,
} from "./parse-media";
import { createMediaProcess } from "../parsers/media-process";

const sourceId = "11111111-1111-4111-8111-111111111111";
const scope = {
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "33333333-3333-4333-8333-333333333333",
};
const job = {
  id: "job-density-1",
  ...scope,
  key: "key-density-1",
  kind: "parse-media",
  payload: { sourceId },
  result: null,
  state: "queued",
  privacyEpoch: 0,
} as OpeningJobRecord;

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    expect(await readdir(dir)).toEqual([]);
    await rmdir(dir);
  }
});

function buildSource(overrides: Partial<SourceRecord> = {}): SourceRecord {
  return {
    id: sourceId,
    workspaceId: scope.workspaceId,
    name: "calculus-lecture.mp4",
    mime: "video/mp4",
    bytes: 64,
    sha256: "a".repeat(64),
    version: 2,
    uploadState: "uploaded",
    parseState: "queued",
    error: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("computeMediaDensityCurve", () => {
  it("emits empty bins when durationMs <= 0 or when both segments and frames are empty", () => {
    expect(
      computeMediaDensityCurve({
        segments: [{ startMs: 0, endMs: 1000, text: "定理证明" }],
        frameTimestampsMs: [500],
        durationMs: 0,
        sourceVersion: 1,
      }),
    ).toEqual({
      sourceVersion: 1,
      durationMs: 0,
      binWidthMs: 0,
      highThreshold: MEDIA_DENSITY_HIGH_THRESHOLD,
      bins: [],
    });

    expect(
      computeMediaDensityCurve({
        segments: [],
        frameTimestampsMs: [],
        durationMs: 120_000,
        sourceVersion: 3,
      }),
    ).toEqual({
      sourceVersion: 3,
      durationMs: 120_000,
      binWidthMs: 7500,
      highThreshold: MEDIA_DENSITY_HIGH_THRESHOLD,
      bins: [],
    });
  });

  it("clamps bin count between 16 and 64 based on 15s nominal bin width", () => {
    const shortCurve = computeMediaDensityCurve({
      segments: [{ startMs: 0, endMs: 4000, text: "简短介绍" }],
      frameTimestampsMs: [],
      durationMs: 32_000,
      sourceVersion: 1,
    });
    expect(shortCurve.bins).toHaveLength(16);
    expect(shortCurve.binWidthMs).toBe(2000);

    const longCurve = computeMediaDensityCurve({
      segments: [{ startMs: 0, endMs: 30_000, text: "长课程导论" }],
      frameTimestampsMs: [],
      durationMs: 3_600_000,
      sourceVersion: 1,
    });
    expect(longCurve.bins).toHaveLength(64);
    expect(longCurve.binWidthMs).toBe(56250);
  });

  it("elevates symbolic math derivation + keyframe peaks above highThreshold while keeping filler speech low", () => {
    // 160s -> ceil(160000 / 15000) = 11 -> clamped to 16 bins, each bin = 10_000ms
    const curve = computeMediaDensityCurve({
      durationMs: 160_000,
      sourceVersion: 2,
      segments: [
        // Bin 1 [10s..20s): casual low-rate filler
        { startMs: 10_000, endMs: 20_000, text: "大家早上好今天看看屏幕" },
        // Bin 8 [80s..90s): dense math derivation with Chinese + LaTeX + symbolic operators
        {
          startMs: 80_000,
          endMs: 90_000,
          text: "定理证明：设 \\nabla f(x) = 0 ⇒ ∫ g(x)dx ≥ 0，因此推导得矛盾，故 theorem 成立！",
        },
      ],
      frameTimestampsMs: [85_000],
    });

    expect(curve.bins).toHaveLength(16);
    const introBin = curve.bins[1]!;
    const derivationPeakBin = curve.bins[8]!;
    const leftNeighborBin = curve.bins[7]!;
    const rightNeighborBin = curve.bins[9]!;
    const farSilentBin = curve.bins[14]!;

    expect(derivationPeakBin).toBeGreaterThanOrEqual(MEDIA_DENSITY_HIGH_THRESHOLD);
    expect(derivationPeakBin).toBe(1);
    expect(introBin).toBeGreaterThan(0);
    expect(introBin).toBeLessThan(MEDIA_DENSITY_HIGH_THRESHOLD);
    // 3-tap Hann smoothing spreads energy into immediate neighbors [7] and [9], while far bin [14] stays 0
    expect(leftNeighborBin).toBeGreaterThan(0);
    expect(rightNeighborBin).toBeGreaterThan(0);
    expect(leftNeighborBin).toBeLessThan(derivationPeakBin);
    expect(farSilentBin).toBe(0);
  });

  it("smooths isolated board keyframe impulses with the 3-tap Hann kernel [0.25, 0.5, 0.25]", () => {
    // 160s -> 16 bins of 10_000ms; single frame impulse in bin 4 ([40_000, 50_000))
    const curve = computeMediaDensityCurve({
      durationMs: 160_000,
      sourceVersion: 1,
      segments: [],
      frameTimestampsMs: [42_000],
    });

    expect(curve.bins).toHaveLength(16);
    // Raw bin 4 = 0.20; Hann smoothed: bin 3 = 0.05, bin 4 = 0.10, bin 5 = 0.05 (3 non-zero bins)
    // p95 across [0.05, 0.05, 0.10] at pos = 0.95 * 2 = 1.9 => 0.05 + 0.05 * 0.9 = 0.095
    expect(curve.bins[4]).toBe(1);
    expect(curve.bins[3]).toBeGreaterThan(0.5);
    expect(curve.bins[3]).toBe(curve.bins[5]);
    expect(curve.bins[2]).toBe(0);
    expect(curve.bins[6]).toBe(0);
  });
});

describe("parse-media densityCurve persistence", () => {
  it("upserts library_properties with subject_type = 'document' and key = 'continuum.media_density_curve.v1' when sql is provided", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "opening-parse-density-"));
    dirs.push(tempDir);
    const fileBytes = Buffer.alloc(48, 7);
    const queries: Array<{ sql: string; values: unknown[] }> = [];

    const sqlMock = Object.assign(
      vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        queries.push({ sql: strings.join("?"), values });
        return [];
      }),
      {
        json: (val: unknown) => val,
      },
    ) as unknown as Sql;

    const handler = createParseMediaHandler({
      sources: {
        get: async () => buildSource({ bytes: fileBytes.byteLength, version: 2 }),
        markParseState: async () => buildSource({ version: 2 }),
      },
      chunks: {
        replaceChunks: async () => undefined,
      },
      storage: {
        finalKey: () => "k",
        presignGet: async () => `data:video/mp4;base64,${fileBytes.toString("base64")}`,
      },
      tempDir,
      sql: sqlMock,
      media: createMediaProcess({
        run: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            format: { duration: "30", size: String(fileBytes.byteLength), format_name: "mp4" },
            streams: [{ codec_type: "video", width: 16, height: 16 }, { codec_type: "audio" }],
          }),
          stderr: "",
        }),
      }),
      transcribe: async () => [
        {
          sourceId,
          sourceVersion: 2,
          startMs: 0,
          endMs: 10_000,
          text: "证明：设 f(x) = x^2，因此导数 ∂f/∂x = 2x",
          frameChunkIds: [],
          quality: "checked",
        },
      ],
      extractFrames: async ({ outputDir }) => {
        await mkdir(outputDir, { recursive: true });
        const framePath = path.join(outputDir, "frame-0001.png");
        await writeFile(framePath, Buffer.from("pngdata"));
        return {
          frames: [{ path: framePath, timestampMs: 4000 }],
          visualCoverageLimited: false,
        };
      },
      putObject: async () => undefined,
    });

    const result = await handler(job, { sourceId, sourceVersion: 2 });
    expect(result).toMatchObject({ ok: true, segmentCount: 1, frameCount: 1 });

    expect(queries).toHaveLength(1);
    const persisted = queries[0]!;
    expect(persisted.sql).toContain("INSERT INTO library_properties");
    expect(persisted.sql).toContain("'document'");
    expect(persisted.sql).not.toContain("'opening_source'");
    expect(persisted.values[0]).toBe(CONTINUUM_MEDIA_DENSITY_CURVE_KEY);
    expect(persisted.values[1]).toMatchObject({
      sourceVersion: 2,
      durationMs: 30_000,
      highThreshold: MEDIA_DENSITY_HIGH_THRESHOLD,
    });
    expect((persisted.values[1] as { bins: number[] }).bins).toHaveLength(16);
  });

  it("does not persist densityCurve for read_only sources", async () => {
    const persistDensityCurve = vi.fn();
    const record = buildSource({
      processingPolicy: "read_only",
      processingRegion: null,
      policyRevision: 1,
    });
    const handler = createParseMediaHandler({
      sources: { get: async () => record, markParseState: async () => record },
      chunks: { replaceChunks: async () => undefined },
      storage: { finalKey: () => "k", presignGet: vi.fn() },
      tempDir: os.tmpdir(),
      persistDensityCurve,
    });

    await expect(handler(job, { sourceId, policyRevision: 1 })).resolves.toMatchObject({
      transcription: "skipped_read_only",
    });
    expect(persistDensityCurve).not.toHaveBeenCalled();
  });
});
