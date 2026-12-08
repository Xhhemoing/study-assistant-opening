import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../../../features/auth/service";
import {
  CONTINUUM_MEDIA_DENSITY_CURVE_KEY,
  CONTINUUM_MEDIA_SKIP_CUTS_KEY,
  CONTINUUM_PDF_READ_HORIZON_KEY,
} from "../../../../../../../features/opening/continuum/media-types";
import { GET, PATCH } from "./route";

const requireScope = vi.hoisted(() => vi.fn());
vi.mock("../../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: requireScope,
}));

const sourceId = "11111111-1111-4111-8111-111111111111";
const chunkId = "22222222-2222-4222-8222-222222222222";
const url = `http://localhost/api/opening/continuum/source/${sourceId}/media-state`;
const context = { params: Promise.resolve({ sourceId }) };

let owned = true;
let sourceVersion = 2;
let properties: Map<string, unknown>;

beforeEach(() => {
  owned = true;
  sourceVersion = 2;
  properties = new Map<string, unknown>();

  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?");
      if (query.includes("FROM opening_sources s") && query.includes("JOIN workspaces w")) {
        if (!owned || values[0] !== sourceId) return [];
        return [
          {
            id: sourceId,
            workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            name: "Linear-Algebra.mp4",
            mime: "video/mp4",
            bytes: 2048,
            version: sourceVersion,
            upload_state: "uploaded",
            parse_state: "ready",
            processing_policy: "regional_cloud",
            updated_at: "2026-12-07T04:00:00.000Z",
          },
        ];
      }
      if (query.includes("FROM opening_source_chunks")) {
        return [
          {
            id: chunkId,
            page: 1,
            slide_label: null,
            start_ms: 0,
            end_ms: 45_000,
            text: "特征值与特征向量的几何意义",
            image_object_key: `opening/sources/${sourceId}/v${sourceVersion}/frames/6000.png`,
          },
        ];
      }
      if (query.includes("SELECT key, value") && query.includes("FROM library_properties")) {
        expect(query).toContain("subject_type = 'document'");
        const out: Array<{ key: string; value: unknown }> = [];
        for (const key of [
          CONTINUUM_MEDIA_DENSITY_CURVE_KEY,
          CONTINUUM_MEDIA_SKIP_CUTS_KEY,
          CONTINUUM_PDF_READ_HORIZON_KEY,
        ]) {
          const val = properties.get(key);
          if (val !== undefined) out.push({ key, value: val });
        }
        return out;
      }
      if (query.includes("INSERT INTO library_properties")) {
        expect(query).toContain("'document'");
        expect(query).not.toContain("'opening_source'");
        const key = String(values[2]);
        properties.set(key, values[3]);
        return [];
      }
      if (query.includes("FROM library_documents d")) {
        return [];
      }
      return [];
    },
    {
      begin: (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (val: unknown) => val,
    },
  );

  requireScope.mockReset().mockResolvedValue({
    scope: {
      workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    },
    sql,
  });
});

function patch(body: string) {
  return PATCH(new Request(url, { method: "PATCH", body }), context);
}

describe("/api/opening/continuum/source/[sourceId]/media-state", () => {
  it("serves GET and PATCH with no-store headers, persists under subject_type = 'document', and filters stale densityCurve versions", async () => {
    properties.set(CONTINUUM_MEDIA_DENSITY_CURVE_KEY, {
      sourceVersion: 1,
      durationMs: 45_000,
      binWidthMs: 2813,
      highThreshold: 0.68,
      bins: new Array(16).fill(0.4),
    });

    const staleRead = await GET(new Request(url), context);
    expect(staleRead.status).toBe(200);
    expect(staleRead.headers.get("Cache-Control")).toBe("no-store");
    const staleJson = await staleRead.json();
    expect(staleJson.densityCurve).toBeNull();
    expect(staleJson.chunks[0]).toMatchObject({
      id: chunkId,
      hasFrame: true,
      frameUrl: `/api/opening/sources/${sourceId}/frames/${chunkId}`,
    });

    // Matching version curve is exposed
    properties.set(CONTINUUM_MEDIA_DENSITY_CURVE_KEY, {
      sourceVersion: 2,
      durationMs: 45_000,
      binWidthMs: 2813,
      highThreshold: 0.68,
      bins: new Array(16).fill(0.75),
    });

    const patched = await patch(
      JSON.stringify({
        skipCuts: {
          enabled: true,
          ranges: [
            { id: "r1", startMs: 1_000, endMs: 4_000, reason: "silence" },
            { id: "r2", startMs: 4_200, endMs: 8_000, reason: "filler" },
          ],
        },
        pdfReadHorizon: {
          readHorizonPage: 5,
          enforceSpoilerFence: true,
          highlights: [
            {
              id: "h1",
              page: 2,
              rects: [{ x: 50, y: 120, w: 300, h: 24 }],
            },
          ],
        },
      }),
    );

    expect(patched.status).toBe(200);
    expect(patched.headers.get("Cache-Control")).toBe("no-store");
    const body = await patched.json();
    expect(body.densityCurve.sourceVersion).toBe(2);
    expect(body.skipCuts).toEqual({
      schemaVersion: 1,
      sourceVersion: 2,
      enabled: true,
      ranges: [{ id: "r1", startMs: 1_000, endMs: 8_000, reason: "silence" }],
    });
    expect(body.pdfReadHorizon).toMatchObject({
      readHorizonPage: 5,
      highWaterPage: 5,
      enforceSpoilerFence: true,
    });
  });

  it("rejects full-file skip-cut trap or malformed JSON with 400 and no-store", async () => {
    const trap = await patch(
      JSON.stringify({
        skipCuts: {
          enabled: true,
          ranges: [{ id: "trap", startMs: 0, endMs: 44_000, reason: "manual" }],
        },
      }),
    );
    expect(trap.status).toBe(400);
    expect(trap.headers.get("Cache-Control")).toBe("no-store");

    const badJson = await patch("{broken");
    expect(badJson.status).toBe(400);
    expect(badJson.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 404 for foreign source and 401 when unauthenticated", async () => {
    owned = false;
    expect((await GET(new Request(url), context)).status).toBe(404);
    expect(
      (
        await patch(
          JSON.stringify({
            pdfReadHorizon: { readHorizonPage: 2, enforceSpoilerFence: true },
          }),
        )
      ).status,
    ).toBe(404);

    requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "请先登录", 401));
    const unauth = await GET(new Request(url), context);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("Cache-Control")).toBe("no-store");
  });
});
