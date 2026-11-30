import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import {
  buildSourceDownloadView,
  citationCapsuleIconClass,
  citationCapsuleLabel,
  citationCapsuleToneClass,
  citationChipLabel,
  citationKind,
  collapseCitationsBySource,
  parseSourceViewerSearchParams,
  sourceDownloadHref,
  sourcePreviewHref,
  sourceViewerCopy,
  sourceViewerHref,
  SourceViewer,
} from "./source-viewer";

const record = {
  id: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  name: "notes.pdf",
  mime: "application/pdf",
  bytes: 8,
  sha256: "ab".repeat(32),
  version: 2,
  uploadState: "uploaded",
  parseState: "failed",
  error: { code: "PARSE", message: "parser failed" },
  createdAt: "2026-09-21T00:00:00.000Z",
} satisfies SourceRecord;

describe("source viewer download link", () => {
  it("shows the latest processing state while preserving the pinned download version", () => {
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record: { ...record, parseState: "running" },
      latestRecord: { ...record, parseState: "ready", version: 2 },
      requestedVersion: 2,
      download: buildSourceDownloadView(record.id, 2, 2),
    }));
    expect(html).toContain("可以用于提问");
    expect(html).not.toContain("正在解析");
    expect(html).toContain("打开原件");
    expect(html).toContain(`href="${sourceDownloadHref(record.id, 2)}"`);
    expect(html).not.toContain("127.0.0.1:9000");
  });
  it("does not apply a newer version's ready status to a pinned old original", () => {
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record: { ...record, parseState: "failed" },
      latestRecord: { ...record, parseState: "ready", version: 3 },
      requestedVersion: 2,
      download: buildSourceDownloadView(record.id, 2, 2),
    }));
    expect(html).not.toContain("可以用于提问");
    expect(html).toContain("这份材料之后已有更新");
  });
  it("respects a newer current version returned by the download endpoint", () => {
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record: { ...record, parseState: "ready" }, requestedVersion: 2,
      download: { ...buildSourceDownloadView(record.id, 2, 3), versionMismatch: true },
    }));
    expect(html).toContain("这份材料之后已有更新");
    expect(html).not.toContain("可以用于提问");
  });
  it("pins the requested source version and never opens MinIO hosts", () => {
    expect(sourceDownloadHref(record.id, 0)).toBe(
      `/api/opening/sources/${record.id}/download?version=0`,
    );
    expect(sourceViewerCopy({ requestedVersion: 0, currentVersion: 2, versionMismatch: true })).toContain(
      "这份材料之后已有更新",
    );
    const html = renderToStaticMarkup(
      createElement(SourceViewer, {
        record,
        requestedVersion: 0,
        download: {
          // Even if a caller mistakenly passes a MinIO URL, the anchor must stay same-origin.
          url: "https://minio.local/signed",
          expiresAt: "2026-09-21T00:15:00.000Z",
          version: 0,
          currentVersion: 2,
          versionMismatch: true,
        },
      }),
    );
    expect(html).toContain("这里保留引用时的内容");
    expect(html).not.toContain("可以用于提问");
    expect(html).toContain(`href="${sourceDownloadHref(record.id, 0)}"`);
    expect(html).not.toContain("https://minio.local/signed");
    expect(html).not.toContain("127.0.0.1:9000");
    expect(html).not.toContain("引用版本");
    expect(html).toContain("这份材料之后已有更新");
  });
});

describe("source viewer deep-link (cite Package D)", () => {
  it("builds an in-app viewer href with version and page", () => {
    expect(sourceViewerHref(record.id, 2, { page: 3 })).toBe(
      `/opening/library?tab=materials&source=${record.id}&version=2&page=3`,
    );
    expect(sourceViewerHref(record.id, 1, { slideLabel: "A-1", startMs: 65000 })).toContain("slide=A-1");
    expect(sourceViewerHref(record.id, 1, { startMs: 65000 })).toContain("startMs=65000");
    const mediaHref = sourceViewerHref(record.id, 1, { startMs: 65000, endMs: 90000, keyframeChunkId: "kf-65" });
    expect(mediaHref).toContain("startMs=65000");
    expect(mediaHref).toContain("endMs=90000");
    expect(mediaHref).toContain("keyframeChunkId=kf-65");
  });

  it("parses viewer search params and rejects invalid source ids", () => {
    expect(parseSourceViewerSearchParams({
      source: record.id,
      version: "2",
      page: "3",
    })).toEqual({ sourceId: record.id, version: 2, page: 3 });
    expect(parseSourceViewerSearchParams({
      source: record.id,
      version: "2",
      startMs: "65000",
      endMs: "90000",
      keyframeChunkId: " kf-65 ",
      slide: " A-1 ",
      conversation: record.workspaceId,
    })).toEqual({
      sourceId: record.id,
      version: 2,
      startMs: 65000,
      endMs: 90000,
      keyframeChunkId: "kf-65",
      slideLabel: "A-1",
      conversationId: record.workspaceId,
    });
    expect(parseSourceViewerSearchParams({ source: "not-a-uuid", version: "1" })).toBeNull();
  });

  it.each([
    { field: "source", value: record.id },
    { field: "version", value: "2" },
    { field: "page", value: "3" },
    { field: "startMs", value: "65000" },
    { field: "endMs", value: "90000" },
    { field: "keyframeChunkId", value: "kf-65" },
    { field: "slide", value: "A-1" },
    { field: "conversation", value: record.workspaceId },
  ])("rejects array-valued $field search params", ({ field, value }) => {
    expect(parseSourceViewerSearchParams({ source: record.id, [field]: [value, value] })).toBeNull();
    expect(parseSourceViewerSearchParams({ source: record.id, [field]: [value] })).toBeNull();
  });

  it("builds a readable chip label from source name and page", () => {
    expect(citationChipLabel({
      label: "source uuid v1 page 3",
      page: 3,
      sourceName: "notes.pdf",
    })).toBe("notes.pdf · 第 3 页");
    expect(citationChipLabel({
      label: "fallback label",
      slideLabel: "A-1",
    })).toBe("幻灯片 A-1");
    expect(citationChipLabel({ label: "only label" })).toBe("only label");
  });

  it("honors page on open-original download href and viewer copy", () => {
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record,
      requestedVersion: 2,
      download: buildSourceDownloadView(record.id, 2, 2, 4),
      page: 4,
    }));
    expect(html).toContain(`href="${sourceDownloadHref(record.id, 2, 4)}"`);
    expect(html).toContain("#page=4");
    expect(html).toContain("第 4 页");
    expect(sourceViewerCopy({
      requestedVersion: 2,
      currentVersion: 2,
      versionMismatch: false,
      page: 4,
    })).toContain("第 4 页");
  });
});

describe("source preview panes", () => {
  function escapedPreviewHref(sourceId: string, version: number, page?: number | null): string {
    return sourcePreviewHref(sourceId, version, page).replaceAll("&", "&amp;");
  }

  it("renders a selectable PDF canvas with its fixed revision and an inline original fallback", () => {
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record,
      latestRecord: { ...record, parseState: "ready", version: 2 },
      requestedVersion: 2,
      download: buildSourceDownloadView(record.id, 2, 2),
    }));
    expect(html).toContain("预览");
    expect(html).toContain(`href="${escapedPreviewHref(record.id, 2)}"`);
    expect(html).toContain("disposition=inline");
    expect(html).toContain("<canvas");
    expect(html).toContain('data-source-version="2"');
    expect(html).toContain("打开原件");
    expect(html).toContain(`href="${sourceDownloadHref(record.id, 2)}"`);
    expect(html).not.toContain("页面标签随原件查看");
    expect(html).not.toContain("127.0.0.1:9000");
  });

  it("renders an img preview for image MIME", () => {
    const image = { ...record, name: "photo.png", mime: "image/png" };
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record: image,
      latestRecord: image,
      requestedVersion: 2,
      download: buildSourceDownloadView(image.id, 2, 2),
    }));
    expect(html).toContain("<img");
    expect(html).toContain(escapedPreviewHref(image.id, 2));
    expect(html).toContain("预览");
  });

  it("renders a text preview pane for plain text MIME", () => {
    const plain = { ...record, name: "notes.txt", mime: "text/plain" };
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record: plain,
      latestRecord: plain,
      requestedVersion: 2,
      download: buildSourceDownloadView(plain.id, 2, 2),
    }));
    expect(html).toContain("正在加载预览");
    expect(html).toContain("预览");
    expect(html).toContain(escapedPreviewHref(plain.id, 2));
  });

  it("skips inline preview for non-previewable MIME and keeps attachment download", () => {
    const pptx = {
      ...record,
      name: "deck.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
    const html = renderToStaticMarkup(createElement(SourceViewer, {
      record: pptx,
      latestRecord: pptx,
      requestedVersion: 2,
      download: buildSourceDownloadView(pptx.id, 2, 2),
    }));
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("正在加载预览");
    expect(html).toContain("打开原件");
    expect(html).toContain(sourceDownloadHref(pptx.id, 2));
    expect(html).not.toContain("disposition=inline");
  });

  it("builds preview href with inline disposition and optional page hash", () => {
    expect(sourcePreviewHref(record.id, 1)).toBe(
      `/api/opening/sources/${record.id}/download?version=1&disposition=inline`,
    );
    expect(sourcePreviewHref(record.id, 1, 3)).toContain("#page=3");
    expect(sourcePreviewHref(record.id, 1, 3)).toContain("disposition=inline");
  });
});

describe("citation capsule semantics and same-source grouping", () => {
  it("formats concise readable capsule labels for document, slide, and media anchors", () => {
    expect(citationCapsuleLabel({ label: "fallback", sourceName: "讲义.pdf", page: 11 })).toBe("讲义 p.11");
    expect(citationCapsuleLabel({ label: "fallback", sourceName: "课堂.mp3", startMs: 2_300_000 })).toBe("课堂 38:20");
    expect(citationCapsuleLabel({ label: "fallback", sourceName: "课件.pptx", slideLabel: "3" })).toBe("课件 #3");
    expect(citationCapsuleLabel({ label: "fallback", sourceName: "微积分网课.mp4", startMs: 65_000, endMs: 90_000 })).toBe("微积分网课 1:05–1:30");
    expect(citationCapsuleLabel({ label: "fallback", page: 7 })).toBe("p.7");
    expect(citationCapsuleLabel({ label: "fallback", slideLabel: "A-1" })).toBe("课件 #A-1");
    expect(citationCapsuleLabel({ label: "only label" })).toBe("only label");
  });

  it("classifies citation kinds and maps them to semantic Tailwind tokens without hardcoded hex colors", () => {
    expect(citationKind({ page: 11 })).toBe("document");
    expect(citationKind({ slideLabel: "3" })).toBe("slide");
    expect(citationKind({ startMs: 0 })).toBe("media");
    expect(citationKind({ mime: "audio/mpeg" })).toBe("media");
    expect(citationKind({ mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" })).toBe("slide");

    for (const kind of ["document", "slide", "media"] as const) {
      const tone = citationCapsuleToneClass(kind);
      const icon = citationCapsuleIconClass(kind);
      expect(tone).not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i);
      expect(icon).not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i);
    }
    expect(citationCapsuleToneClass("document")).not.toBe(citationCapsuleToneClass("slide"));
    expect(citationCapsuleToneClass("media")).not.toBe(citationCapsuleToneClass("document"));
  });

  it("groups same-source citations while preserving first-seen source order", () => {
    const groups = collapseCitationsBySource([
      { sourceId: "src-a", page: 1 },
      { sourceId: "src-b", page: 4 },
      { sourceId: "src-a", page: 2 },
      { sourceId: "src-a", page: 5 },
    ]);
    expect(groups).toEqual([
      { sourceId: "src-a", primary: { sourceId: "src-a", page: 1 }, rest: [{ sourceId: "src-a", page: 2 }, { sourceId: "src-a", page: 5 }] },
      { sourceId: "src-b", primary: { sourceId: "src-b", page: 4 }, rest: [] },
    ]);
  });
});
