import { describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import {
  citationReaderTarget,
  loadCitationReaderRecord,
  resolveCitationReaderState,
} from "./citation-reader-host";
import { sourceViewerHref } from "./source-viewer";

const sourceId = "11111111-1111-4111-8111-111111111111";
const click = { href: sourceViewerHref(sourceId, 0, { page: 3, slideLabel: "A-1", startMs: 65000 }), origin: "https://study.example", button: 0 };
const record = { id: sourceId, version: 1, uploadState: "uploaded" } as SourceRecord;

describe("in-place citation reading", () => {
  it("preserves the exact source/version and all supported citation locators", () => {
    expect(citationReaderTarget(click)).toEqual({ sourceId, version: 0, page: 3, slideLabel: "A-1", startMs: 65000 });
    const mediaClick = {
      ...click,
      href: sourceViewerHref(sourceId, 1, { startMs: 65000, endMs: 90000, keyframeChunkId: "kf-65" }),
    };
    expect(citationReaderTarget(mediaClick)).toEqual({
      sourceId,
      version: 1,
      startMs: 65000,
      endMs: 90000,
      keyframeChunkId: "kf-65",
    });
  });
  it("carries only an explicitly valid original conversation without changing material locators", () => {
    const conversation = "22222222-2222-4222-8222-222222222222";
    expect(citationReaderTarget({ ...click, href: `${click.href}&conversation=${conversation}` })).toEqual({ sourceId, version: 0, page: 3, slideLabel: "A-1", startMs: 65000, conversationId: conversation });
    expect(citationReaderTarget({ ...click, href: `${click.href}&conversation=invalid` })).toEqual(citationReaderTarget(click));
    expect(citationReaderTarget({ ...click, href: `${click.href}&conversation=` })).toEqual(citationReaderTarget(click));
  });
  it.each(["version=2", "page=4", "slide=A-2", "keyframeChunkId=a&keyframeChunkId=b"])(
    "does not intercept a citation with repeated %s",
    suffix => {
      expect(citationReaderTarget({ ...click, href: click.href + "&" + suffix })).toBeNull();
    },
  );
  it.each([
    { button: 1 }, { modified: true }, { defaultPrevented: true }, { download: true }, { target: "_blank" },
    { inLibrary: true }, { withinReader: true }, { href: `https://external.example${click.href}` },
    { href: `/opening/library/${sourceId}` }, { href: "/opening/library?tab=materials&source=bad&version=2" },
    { href: `/opening/library?source=${sourceId}&version=2` },
  ])("preserves native navigation when interception is inappropriate: %j", change => {
    expect(citationReaderTarget({ ...click, ...change })).toBeNull();
  });
  it("reports inaccessible or incomplete materials without substituting another source", async () => {
    const api = { listSources: vi.fn(async () => [record]) };
    const target = { sourceId, version: 0, page: 3 };
    expect(await loadCitationReaderRecord(api, target)).toBe(record);
    await expect(loadCitationReaderRecord(api, { ...target, sourceId: "missing" })).rejects.toThrow("已移除");
    await expect(loadCitationReaderRecord(api, { ...target, version: 2 })).rejects.toThrow("引用时的材料内容暂时无法读取");
    api.listSources.mockResolvedValueOnce([{ ...record, uploadState: "pending" }]);
    await expect(loadCitationReaderRecord(api, target)).rejects.toThrow("尚未上传完成");
    api.listSources.mockRejectedValueOnce(new Error("network failed"));
    await expect(loadCitationReaderRecord(api, target)).rejects.toThrow("network failed");
  });

  it("distinguishes workspace-confirmed deletion tombstones from unavailable, incomplete, version lag, and network errors", async () => {
    const target = { sourceId, version: 2, page: 3 };
    const missingApi = { listSources: vi.fn(async () => [] as SourceRecord[]) };

    const deletedFetch = vi.fn(async () =>
      new Response(JSON.stringify({ status: "deleted", sourceId, deletedAt: "2026-11-28T09:00:00.000Z" }), { status: 200 }),
    ) as unknown as typeof fetch;
    const deletedState = await resolveCitationReaderState(missingApi, target, { fetchStatus: deletedFetch });
    expect(deletedState).toMatchObject({ kind: "deleted", sourceId, message: "来源已删除，原学习内容已保留。" });

    const unavailableFetch = vi.fn(async () =>
      new Response(JSON.stringify({ status: "unavailable", sourceId }), { status: 200 }),
    ) as unknown as typeof fetch;
    const unavailableState = await resolveCitationReaderState(missingApi, target, { fetchStatus: unavailableFetch });
    expect(unavailableState.kind).toBe("unavailable");
    expect(unavailableState.kind === "unavailable" && unavailableState.message).not.toContain("来源已删除");

    const networkFailFetch = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const networkState = await resolveCitationReaderState(missingApi, target, { fetchStatus: networkFailFetch });
    expect(networkState.kind).toBe("unavailable");
    expect(networkState.kind === "unavailable" && networkState.message).not.toContain("来源已删除");

    const pendingApi = { listSources: vi.fn(async () => [{ ...record, uploadState: "pending" as const }]) };
    const pendingState = await resolveCitationReaderState(pendingApi, target, { fetchStatus: deletedFetch });
    expect(pendingState.kind).toBe("upload_incomplete");
    expect(pendingState.kind === "upload_incomplete" && pendingState.message).not.toContain("来源已删除");

    const lagApi = { listSources: vi.fn(async () => [{ ...record, version: 1 }]) };
    const lagState = await resolveCitationReaderState(lagApi, target, { fetchStatus: deletedFetch });
    expect(lagState.kind).toBe("version_unavailable");
    expect(lagState.kind === "version_unavailable" && lagState.message).not.toContain("来源已删除");

    const failedListApi = { listSources: vi.fn(async () => { throw new Error("503"); }) };
    const listErrState = await resolveCitationReaderState(failedListApi, target, { fetchStatus: deletedFetch });
    expect(listErrState.kind).toBe("unavailable");
    expect(listErrState.kind === "unavailable" && listErrState.message).not.toContain("来源已删除");
  });
});
