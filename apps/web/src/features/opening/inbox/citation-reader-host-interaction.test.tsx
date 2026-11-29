// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { CitationReaderHost } from "./citation-reader-host";
import { sourceViewerHref } from "./source-viewer";

const reader = vi.hoisted(() => ({ render: vi.fn() }));
const nav = vi.hoisted(() => ({ pathname: "/opening/today" }));

vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("./source-reader", () => ({
  SourceReader: (props: unknown) => {
    reader.render(props);
    return createElement("div", { "data-opened-reader": true });
  },
  SourceReaderFrame: ({ title, children }: { title?: string; children: ReactNode }) =>
    createElement("div", { "data-reader-frame": title ?? "" }, children),
}));

beforeEach(() => {
  nav.pathname = "/opening/today";
  reader.render.mockClear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

it("passes the clicked conversation to the reader while preserving the exact source record and locator", async () => {
  const sourceId = "11111111-1111-4111-8111-111111111111", conversationId = "22222222-2222-4222-8222-222222222222";
  const record = { id: sourceId, version: 3, uploadState: "uploaded", bytes: 9427, sha256: "ab".repeat(32) } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([record]) } as unknown as OpeningApi;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    const href = `${sourceViewerHref(sourceId, 2, { page: 7 })}&conversation=${conversationId}`;
    await act(async () => root.render(createElement("div", null, createElement("a", { href }, "打开材料"), createElement(CitationReaderHost, { api }))));
    await act(async () => host.querySelector("a")!.click());
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record, requestedVersion: 2, page: 7, originalConversationId: conversationId });
    expect(reader.render.mock.lastCall?.[0].record).toBe(record);
    expect(reader.render.mock.lastCall?.[0].courseId).toBeUndefined();
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("forwards media range startMs, endMs, and keyframeChunkId from clicked citations to SourceReader", async () => {
  const sourceId = "11111111-1111-4111-8111-111111111111";
  const record = { id: sourceId, name: "微积分网课.mp4", mime: "video/mp4", version: 2, uploadState: "uploaded", bytes: 9427, sha256: "ab".repeat(32) } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([record]) } as unknown as OpeningApi;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    const href = sourceViewerHref(sourceId, 2, { startMs: 65_000, endMs: 90_000, keyframeChunkId: "kf-65" });
    await act(async () => root.render(createElement("div", null, createElement("a", { href }, "打开媒体引用"), createElement(CitationReaderHost, { api }))));
    await act(async () => host.querySelector("a")!.click());
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({
      record,
      requestedVersion: 2,
      startMs: 65_000,
      endMs: 90_000,
      keyframeChunkId: "kf-65",
    });
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("supports Space-hold peek on focused citation capsules, renders real page content preview, ignores repeat/IME, closes on keyup/Escape/blur/route, and pins on click", async () => {
  const sourceId = "11111111-1111-4111-8111-111111111111";
  const record = { id: sourceId, name: "讲义.pdf", mime: "application/pdf", version: 2, uploadState: "uploaded", bytes: 1024, sha256: "ab".repeat(32) } as SourceRecord;
  const listSources = vi.fn().mockResolvedValue([record]);
  const api = { listSources } as unknown as OpeningApi;
  const fetchStatus = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes(`/api/opening/sources/${sourceId}/content`)) {
      return new Response(JSON.stringify({
        sourceId,
        version: 2,
        currentVersion: 2,
        page: 11,
        pages: [11],
        pageKind: "physical",
        readablePages: 1,
        characters: 24,
        text: "第 11 页原文：能量守恒定律推导核心步骤。",
        truncated: false,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: "unavailable", sourceId }), { status: 200 });
  }) as unknown as typeof fetch;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const href = sourceViewerHref(sourceId, 2, { page: 11 });
  const renderTree = () => createElement("div", null,
    createElement("a", { href, "data-citation-capsule": "true" }, "讲义 p.11"),
    createElement("button", {
      type: "button",
      id: "touch-peek",
      "data-citation-peek-trigger": "true",
      "data-citation-target": href,
      "data-citation-label": "讲义 · 第 11 页",
    }, "暂看"),
    createElement("button", { type: "button", id: "other" }, "其他按钮"),
    createElement(CitationReaderHost, { api, fetchStatus }),
  );
  try {
    await act(async () => root.render(renderTree()));
    const anchor = host.querySelector<HTMLAnchorElement>("a")!;
    anchor.focus();

    // Repeat and IME composing Space events must NOT open peek.
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", repeat: true, bubbles: true, cancelable: true }));
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", isComposing: true, bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Fresh Space hold opens lightweight peek and directly renders the version-pinned page excerpt without pinning.
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-citation-peek-panel="true"]')?.textContent).toContain("讲义.pdf");
    expect(document.querySelector('[data-citation-peek-panel="true"]')?.textContent).toContain("第 11 页");
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 11 页原文：能量守恒定律推导核心步骤。");
    expect(reader.render).not.toHaveBeenCalled();

    // While Space-hold peek is open, repeated Space keydowns must be preventDefault()'d to stop page scrolling.
    const heldRepeat = new KeyboardEvent("keydown", { key: " ", code: "Space", repeat: true, bubbles: true, cancelable: true });
    await act(async () => {
      anchor.dispatchEvent(heldRepeat);
    });
    expect(heldRepeat.defaultPrevented).toBe(true);
    expect(document.querySelector('[data-citation-peek-panel="true"]')).not.toBeNull();

    // If focus moved into the peek panel (e.g. onto the pin button), closing via Escape restores focus to the opener.
    const peekPin = document.querySelector<HTMLButtonElement>('[data-citation-peek-pin="true"]')!;
    peekPin.focus();
    expect(document.activeElement).toBe(peekPin);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();
    expect(document.activeElement).toBe(anchor);

    // Touch-accessible peek button also directly renders the page excerpt without clicking 「固定查看」.
    const touchPeek = host.querySelector<HTMLButtonElement>("#touch-peek")!;
    await act(async () => touchPeek.click());
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 11 页原文：能量守恒定律推导核心步骤。");
    expect(reader.render).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('[data-citation-peek-close="true"]')!.click());
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Releasing Space closes peek immediately.
    anchor.focus();
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Escape closes peek cleanly.
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Losing focus outside the peek panel closes Space peek cleanly.
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).not.toBeNull();
    await act(async () => {
      anchor.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: host.querySelector("#other") }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Route change closes Space peek cleanly.
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).not.toBeNull();
    nav.pathname = "/opening/courses";
    await act(async () => root.render(renderTree()));
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Explicit click on 「固定查看」 inside peek promotes directly to pinned SourceReader without refetching.
    nav.pathname = "/opening/today";
    await act(async () => root.render(renderTree()));
    anchor.focus();
    await act(async () => {
      anchor.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    const listCallsBeforePin = listSources.mock.calls.length;
    const pinButton = document.querySelector<HTMLButtonElement>('[data-citation-peek-pin="true"]')!;
    await act(async () => pinButton.click());
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record, requestedVersion: 2, page: 11 });
    expect(listSources).toHaveBeenCalledTimes(listCallsBeforePin);
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("provides a touch-accessible peek/autoplay trigger that plays audio from startMs and pauses cleanly on close", async () => {
  const sourceId = "11111111-1111-4111-8111-111111111111";
  const audioRecord = { id: sourceId, name: "课堂录音.mp3", mime: "audio/mpeg", version: 1, uploadState: "uploaded", bytes: 4096, sha256: "cd".repeat(32) } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([audioRecord]) } as unknown as OpeningApi;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const href = sourceViewerHref(sourceId, 1, { startMs: 65_000, endMs: 80_000 });
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("button", {
        type: "button",
        "data-citation-peek-trigger": "true",
        "data-citation-autoplay": "true",
        "data-citation-target": href,
        "data-citation-label": "课堂录音 · 1:05",
      }, "点播"),
      createElement(CitationReaderHost, { api }),
    )));
    const trigger = host.querySelector<HTMLButtonElement>("[data-citation-peek-trigger]")!;
    trigger.focus();
    await act(async () => trigger.click());

    const panel = document.querySelector<HTMLElement>('[data-citation-peek-panel="true"]')!;
    expect(panel).not.toBeNull();
    const audio = panel.querySelector<HTMLAudioElement>("audio")!;
    expect(audio).not.toBeNull();

    let paused = true;
    vi.spyOn(audio, "paused", "get").mockImplementation(() => paused);
    vi.spyOn(audio, "seekable", "get").mockReturnValue({ length: 1, start: () => 0, end: () => 120 });
    const pauseSpy = vi.spyOn(audio, "pause").mockImplementation(() => { paused = true; });
    const playSpy = vi.spyOn(audio, "play").mockImplementation(() => { paused = false; return Promise.resolve(); });
    Object.defineProperty(audio, "readyState", { configurable: true, value: 1 });

    await act(async () => { audio.dispatchEvent(new Event("loadedmetadata")); });
    expect(audio.currentTime).toBe(65);
    await act(async () => { audio.dispatchEvent(new Event("seeked")); });
    expect(playSpy).toHaveBeenCalledOnce();

    // Reaching endMs auto-pauses; clicking the same capsule's play trigger again must immediately replay from startMs.
    audio.currentTime = 80;
    await act(async () => { audio.dispatchEvent(new Event("timeupdate")); });
    expect(pauseSpy).toHaveBeenCalledOnce();
    expect(paused).toBe(true);

    await act(async () => trigger.click());
    expect(audio.currentTime).toBe(65);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(paused).toBe(false);

    // Closing the peek panel must pause playback and return focus to the touch trigger.
    await act(async () => panel.querySelector<HTMLButtonElement>('[data-citation-peek-close="true"]')!.click());
    expect(pauseSpy).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("shows 来源已删除 only for workspace-confirmed deletion tombstones and discards stale out-of-order async responses", async () => {
  const deletedId = "11111111-1111-4111-8111-111111111111";
  const missingId = "22222222-2222-4222-8222-222222222222";
  const liveId = "33333333-3333-4333-8333-333333333333";
  const liveRecord = { id: liveId, name: "讲义二.pdf", mime: "application/pdf", version: 1, uploadState: "uploaded", bytes: 500, sha256: "ef".repeat(32) } as SourceRecord;

  let resolveFirstList!: (value: SourceRecord[]) => void;
  const api = {
    listSources: vi.fn()
      .mockImplementationOnce(() => new Promise<SourceRecord[]>(resolve => { resolveFirstList = resolve; }))
      .mockResolvedValueOnce([liveRecord])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]),
  } as unknown as OpeningApi;

  const fetchStatus = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes(deletedId)) {
      return new Response(JSON.stringify({ status: "deleted", sourceId: deletedId, deletedAt: "2026-11-28T08:00:00.000Z" }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: "unavailable", sourceId: missingId }), { status: 200 });
  }) as unknown as typeof fetch;

  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("p", { id: "prose" }, "原学习正文保持可读"),
      createElement("a", { id: "first", href: sourceViewerHref(missingId, 1, { page: 1 }) }, "慢请求"),
      createElement("a", { id: "second", href: sourceViewerHref(liveId, 1, { page: 2 }) }, "快请求"),
      createElement("a", { id: "deleted", href: sourceViewerHref(deletedId, 1, { page: 3 }) }, "已删除"),
      createElement("a", { id: "unavail", href: sourceViewerHref(missingId, 1, { page: 4 }) }, "暂不可用"),
      createElement(CitationReaderHost, { api, fetchStatus }),
    )));

    // Fire slow request #1, then immediately click fast request #2 -> #2 wins; late #1 response is discarded.
    await act(async () => host.querySelector<HTMLAnchorElement>("#first")!.click());
    await act(async () => host.querySelector<HTMLAnchorElement>("#second")!.click());
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record: liveRecord, page: 2 });
    await act(async () => resolveFirstList([]));
    expect(document.querySelector("[data-citation-tombstone]")).toBeNull();
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record: liveRecord, page: 2 });

    // Confirmed deletion tombstone renders 「来源已删除」 while preserving prose.
    await act(async () => host.querySelector<HTMLAnchorElement>("#deleted")!.click());
    expect(document.querySelector('[data-citation-tombstone="deleted"]')?.textContent).toContain("来源已删除");
    expect(host.querySelector("#prose")?.textContent).toBe("原学习正文保持可读");

    // Non-deleted unavailable source must NOT misreport 「来源已删除」.
    await act(async () => host.querySelector<HTMLAnchorElement>("#unavail")!.click());
    expect(document.querySelector('[data-citation-tombstone="deleted"]')).toBeNull();
    expect(document.body.textContent).not.toContain("来源已删除");
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});
