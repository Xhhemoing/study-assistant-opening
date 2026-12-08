import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../../../features/auth/service";
import { setOpeningFrameStorageForTests } from "../../../../../../../features/opening/continuum/server/media-service";
import { GET } from "./route";

const requireScope = vi.hoisted(() => vi.fn());
vi.mock("../../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: requireScope,
}));

const sourceId = "11111111-1111-4111-8111-111111111111";
const chunkId = "22222222-2222-4222-8222-222222222222";
const scope = {
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let dbRow: {
  source_id: string;
  source_version: number;
  processing_policy: string;
  chunk_id: string;
  image_object_key: string | null;
} | null = null;
const getObjectStream = vi.fn();

beforeEach(() => {
  dbRow = {
    source_id: sourceId,
    source_version: 3,
    processing_policy: "regional_cloud",
    chunk_id: chunkId,
    image_object_key: `opening/sources/${sourceId}/v3/frames/15000.png`,
  };
  getObjectStream.mockReset().mockImplementation(async () => ({
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(pngBytes);
        controller.close();
      },
    }),
    contentType: "image/png",
    contentLength: pngBytes.byteLength,
  }));
  setOpeningFrameStorageForTests({ getObjectStream });

  const sql = vi.fn(async () => (dbRow ? [dbRow] : []));
  requireScope.mockReset().mockResolvedValue({ scope, sql });
});

afterEach(() => {
  setOpeningFrameStorageForTests(null);
});

function callFrame(
  params: { id?: string; chunkId?: string } = {},
  headers: Record<string, string> = {},
) {
  const id = params.id ?? sourceId;
  const cid = params.chunkId ?? chunkId;
  return GET(
    new Request(`http://localhost/api/opening/sources/${id}/frames/${cid}`, { headers }),
    { params: Promise.resolve({ id, chunkId: cid }) },
  );
}

describe("GET /api/opening/sources/[id]/frames/[chunkId]", () => {
  it("streams PNG bytes with strict private caching and security headers", async () => {
    const res = await callFrame();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(res.headers.get("Vary")).toBe("Cookie, Authorization");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(res.headers.get("ETag")).toBe(`W/"frame-${sourceId}-v3-${chunkId}"`);
    expect(res.headers.get("Content-Length")).toBe(String(pngBytes.byteLength));
    expect(getObjectStream).toHaveBeenCalledWith(`opening/sources/${sourceId}/v3/frames/15000.png`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pngBytes);
  });

  it("returns 304 Not Modified on matching If-None-Match without hitting object storage", async () => {
    const etag = `W/"frame-${sourceId}-v3-${chunkId}"`;
    const res = await callFrame({}, { "If-None-Match": etag });
    expect(res.status).toBe(304);
    expect(res.headers.get("ETag")).toBe(etag);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(res.headers.get("Vary")).toBe("Cookie, Authorization");
    expect(getObjectStream).not.toHaveBeenCalled();
  });

  it("requires authentication before honoring If-None-Match", async () => {
    requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "请先登录", 401));
    const res = await callFrame({}, { "If-None-Match": `W/"frame-${sourceId}-v3-${chunkId}"` });
    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(getObjectStream).not.toHaveBeenCalled();
  });

  it("returns 400 on invalid UUID syntax for id or chunkId", async () => {
    const badSource = await callFrame({ id: "not-a-uuid" });
    const badChunk = await callFrame({ chunkId: "../../etc/passwd" });
    expect(badSource.status).toBe(400);
    expect(badChunk.status).toBe(400);
    expect(badSource.headers.get("Cache-Control")).toBe("no-store");
    expect(getObjectStream).not.toHaveBeenCalled();
  });

  it("returns 404 on foreign or privacy-excluded source", async () => {
    dbRow = null;
    const res = await callFrame();
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(getObjectStream).not.toHaveBeenCalled();
  });

  it.each([
    `opening/sources/${sourceId}/v3/frames/../../secret.png`,
    `opening/sources/99999999-9999-4999-8999-999999999999/v3/frames/15000.png`,
    `opening/sources/${sourceId}/v2/frames/15000.png`,
    `opening/sources/${sourceId}/v3/frames/15000.svg`,
    `opening/sources/${sourceId}/v3/frames/%2e%2e/15000.png`,
  ])("blocks unsafe or cross-source image_object_key (%s) without touching storage", async (badKey) => {
    dbRow = {
      source_id: sourceId,
      source_version: 3,
      processing_policy: "regional_cloud",
      chunk_id: chunkId,
      image_object_key: badKey,
    };
    const res = await callFrame();
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(getObjectStream).not.toHaveBeenCalled();
  });
});
