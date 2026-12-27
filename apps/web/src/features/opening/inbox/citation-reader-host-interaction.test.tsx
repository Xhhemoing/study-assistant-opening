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
    const chunkId = "33333333-3333-4333-8333-333333333333";
    const href = `${sourceViewerHref(sourceId, 2, { page: 7, chunkId, paragraph: 2 })}&conversation=${conversationId}`;
    await act(async () => root.render(createElement("div", null, createElement("a", { href, "data-workshop-citation": true }, "打开材料"), createElement(CitationReaderHost, { api }))));
    const navigate = vi.fn();
    host.querySelector("a")!.addEventListener("click", event => {
      if (!event.defaultPrevented) { navigate(); event.preventDefault(); }
    });
    await act(async () => host.querySelector("a")!.click());
    expect(navigate).not.toHaveBeenCalled();
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record, requestedVersion: 2, page: 7, chunkId, paragraph: 2, originalConversationId: conversationId });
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

    // Reaching endMs auto-pauses; clicking the same capsule's play trigger again mounts a fresh audio node and replays from startMs.
    audio.currentTime = 80;
    await act(async () => { audio.dispatchEvent(new Event("timeupdate")); });
    expect(pauseSpy).toHaveBeenCalledOnce();
    expect(paused).toBe(true);

    await act(async () => trigger.click());
    const replayedAudio = panel.querySelector<HTMLAudioElement>("audio")!;
    expect(replayedAudio).not.toBe(audio);

    let replayedPaused = true;
    vi.spyOn(replayedAudio, "paused", "get").mockImplementation(() => replayedPaused);
    vi.spyOn(replayedAudio, "seekable", "get").mockReturnValue({ length: 1, start: () => 0, end: () => 120 });
    const replayedPauseSpy = vi.spyOn(replayedAudio, "pause").mockImplementation(() => { replayedPaused = true; });
    const replayedPlaySpy = vi.spyOn(replayedAudio, "play").mockImplementation(() => { replayedPaused = false; return Promise.resolve(); });
    Object.defineProperty(replayedAudio, "readyState", { configurable: true, value: 1 });

    await act(async () => { replayedAudio.dispatchEvent(new Event("loadedmetadata")); });
    expect(replayedAudio.currentTime).toBe(65);
    await act(async () => { replayedAudio.dispatchEvent(new Event("seeked")); });
    expect(replayedPlaySpy).toHaveBeenCalledOnce();
    expect(replayedPaused).toBe(false);

    // Closing the peek panel must pause playback and return focus to the touch trigger.
    await act(async () => panel.querySelector<HTMLButtonElement>('[data-citation-peek-close="true"]')!.click());
    expect(replayedPauseSpy).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("isolates media elements when switching segments on the same playing audio so a delayed pause event cannot stall the new segment", async () => {
  const sourceId = "66666666-6666-4666-8666-666666666666";
  const audioRecord = { id: sourceId, name: "课程录音.mp3", mime: "audio/mpeg", version: 1, uploadState: "uploaded", bytes: 8192, sha256: "ab".repeat(32) } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([audioRecord]) } as unknown as OpeningApi;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const segAHref = sourceViewerHref(sourceId, 1, { startMs: 10_000, endMs: 25_000 });
  const segBHref = sourceViewerHref(sourceId, 1, { startMs: 65_000, endMs: 80_000 });
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("button", {
        type: "button",
        id: "play-seg-a",
        "data-citation-peek-trigger": "true",
        "data-citation-autoplay": "true",
        "data-citation-target": segAHref,
        "data-citation-label": "课程录音 · 0:10–0:25",
      }, "点播 A"),
      createElement("button", {
        type: "button",
        id: "play-seg-b",
        "data-citation-peek-trigger": "true",
        "data-citation-autoplay": "true",
        "data-citation-target": segBHref,
        "data-citation-label": "课程录音 · 1:05–1:20",
      }, "点播 B"),
      createElement(CitationReaderHost, { api }),
    )));

    // Start playing segment A.
    await act(async () => host.querySelector<HTMLButtonElement>("#play-seg-a")!.click());
    const panel = document.querySelector<HTMLElement>('[data-citation-peek-panel="true"]')!;
    const audioA = panel.querySelector<HTMLAudioElement>("audio")!;
    let pausedA = true;
    vi.spyOn(audioA, "paused", "get").mockImplementation(() => pausedA);
    vi.spyOn(audioA, "seekable", "get").mockReturnValue({ length: 1, start: () => 0, end: () => 120 });
    const pauseSpyA = vi.spyOn(audioA, "pause").mockImplementation(() => { pausedA = true; });
    const playSpyA = vi.spyOn(audioA, "play").mockImplementation(() => { pausedA = false; return Promise.resolve(); });
    Object.defineProperty(audioA, "readyState", { configurable: true, value: 1 });

    await act(async () => { audioA.dispatchEvent(new Event("loadedmetadata")); });
    await act(async () => { audioA.dispatchEvent(new Event("seeked")); });
    expect(audioA.currentTime).toBe(10);
    expect(playSpyA).toHaveBeenCalledOnce();
    expect(pausedA).toBe(false);

    // While segment A is actively playing, switch to segment B on the SAME source.
    await act(async () => host.querySelector<HTMLButtonElement>("#play-seg-b")!.click());
    expect(pauseSpyA).toHaveBeenCalledOnce();
    expect(pausedA).toBe(true);

    const audioB = panel.querySelector<HTMLAudioElement>("audio")!;
    expect(audioB).not.toBe(audioA);
    let pausedB = true;
    vi.spyOn(audioB, "paused", "get").mockImplementation(() => pausedB);
    vi.spyOn(audioB, "seekable", "get").mockReturnValue({ length: 1, start: () => 0, end: () => 120 });
    vi.spyOn(audioB, "pause").mockImplementation(() => { pausedB = true; });
    const playSpyB = vi.spyOn(audioB, "play").mockImplementation(() => { pausedB = false; return Promise.resolve(); });
    Object.defineProperty(audioB, "readyState", { configurable: true, value: 1 });

    // Inject delayed browser `pause` event on the disposed old element before segment B finishes loading/seeking.
    await act(async () => { audioA.dispatchEvent(new Event("pause")); });

    await act(async () => { audioB.dispatchEvent(new Event("loadedmetadata")); });
    expect(audioB.currentTime).toBe(65);
    await act(async () => { audioB.dispatchEvent(new Event("seeked")); });
    expect(playSpyB).toHaveBeenCalledOnce();
    expect(pausedB).toBe(false);
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("replays from startMs when clicking the peek panel replay button right after pauseAtEnd() even if its pause event fires mid-seek, while native pause still cancels", async () => {
  const sourceId = "88888888-8888-4888-8888-888888888888";
  const audioRecord = { id: sourceId, name: "课堂录音二.mp3", mime: "audio/mpeg", version: 1, uploadState: "uploaded", bytes: 4096, sha256: "ef".repeat(32) } as SourceRecord;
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
        "data-citation-label": "课堂录音二 · 1:05–1:20",
      }, "点播"),
      createElement(CitationReaderHost, { api }),
    )));

    await act(async () => host.querySelector<HTMLButtonElement>("[data-citation-peek-trigger]")!.click());
    const panel = document.querySelector<HTMLElement>('[data-citation-peek-panel="true"]')!;
    const audio = panel.querySelector<HTMLAudioElement>("audio")!;
    let currentTime = 0;
    let seeking = false;
    let paused = true;
    Object.defineProperty(audio, "currentTime", {
      configurable: true,
      get: () => currentTime,
      set: (time: number) => {
        currentTime = time;
        seeking = true;
      },
    });
    vi.spyOn(audio, "seeking", "get").mockImplementation(() => seeking);
    vi.spyOn(audio, "paused", "get").mockImplementation(() => paused);
    vi.spyOn(audio, "seekable", "get").mockReturnValue({ length: 1, start: () => 0, end: () => 120 });
    const pauseSpy = vi.spyOn(audio, "pause").mockImplementation(() => { paused = true; });
    const playSpy = vi.spyOn(audio, "play").mockImplementation(() => { paused = false; return Promise.resolve(); });
    Object.defineProperty(audio, "readyState", { configurable: true, value: 1 });

    // Initial playback completes seek and starts playing.
    await act(async () => { audio.dispatchEvent(new Event("loadedmetadata")); });
    await act(async () => { audio.dispatchEvent(new Event("seeking")); });
    seeking = false;
    await act(async () => { audio.dispatchEvent(new Event("seeked")); });
    expect(currentTime).toBe(65);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(paused).toBe(false);

    // Reach endMs -> pauseAtEnd() calls audio.pause(), while browser `pause` event is delayed.
    currentTime = 80;
    await act(async () => { audio.dispatchEvent(new Event("timeupdate")); });
    expect(pauseSpy).toHaveBeenCalledOnce();
    expect(paused).toBe(true);

    // Click the internal「点播片段」button inside the peek panel on the same audio element.
    const replayButton = Array.from(panel.querySelectorAll<HTMLButtonElement>("button"))
      .find(button => button.textContent?.includes("点播片段"))!;
    expect(replayButton).toBeDefined();
    await act(async () => replayButton.click());
    expect(currentTime).toBe(65);
    expect(seeking).toBe(true);
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Delayed `pause` event from pauseAtEnd() fires during the async seek.
    await act(async () => { audio.dispatchEvent(new Event("pause")); });
    await act(async () => { audio.dispatchEvent(new Event("seeking")); });
    seeking = false;
    await act(async () => { audio.dispatchEvent(new Event("seeked")); });
    expect(currentTime).toBe(65);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(paused).toBe(false);

    // Control: with no pending programmatic pause, a genuine native pause during seek still cancels replay.
    currentTime = 72;
    await act(async () => replayButton.click());
    expect(currentTime).toBe(65);
    expect(seeking).toBe(true);
    paused = true;
    await act(async () => { audio.dispatchEvent(new Event("pause")); });
    await act(async () => { audio.dispatchEvent(new Event("seeking")); });
    seeking = false;
    await act(async () => { audio.dispatchEvent(new Event("seeked")); });
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(paused).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("restricts Space-hold peek to links explicitly marked with data-citation-capsule without hijacking ordinary material links", async () => {
  const sourceId = "77777777-7777-4777-8777-777777777777";
  const record = { id: sourceId, name: "课程讲义.pdf", mime: "application/pdf", version: 2, uploadState: "uploaded", bytes: 1024, sha256: "ef".repeat(32) } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([record]) } as unknown as OpeningApi;
  const fetchStatus = vi.fn(async () => new Response(JSON.stringify({
    sourceId,
    version: 2,
    currentVersion: 2,
    page: 11,
    pages: [11],
    pageKind: "physical",
    readablePages: 1,
    characters: 12,
    text: "第 11 页胶囊正文。",
    truncated: false,
  }), { status: 200 })) as unknown as typeof fetch;

  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const materialHref = sourceViewerHref(sourceId, 2, { page: 5 });
  const capsuleHref = sourceViewerHref(sourceId, 2, { page: 11 });
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("a", { id: "plain-material-link", href: materialHref }, "课程详情普通材料链接"),
      createElement("a", { id: "plain-sources-link", href: `/opening/sources/${sourceId}` }, "普通来源链接"),
      createElement("a", { id: "capsule-link", href: capsuleHref, "data-citation-capsule": "true" }, "讲义 p.11"),
      createElement(CitationReaderHost, { api, fetchStatus }),
    )));

    // Plain material link without data-citation-capsule: Space must NOT open peek and must NOT call preventDefault().
    const plainMaterial = host.querySelector<HTMLAnchorElement>("#plain-material-link")!;
    plainMaterial.focus();
    const plainMaterialSpace = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    await act(async () => { plainMaterial.dispatchEvent(plainMaterialSpace); });
    expect(plainMaterialSpace.defaultPrevented).toBe(false);
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Plain /opening/sources/... link without data-citation-capsule: Space must NOT open peek or preventDefault().
    const plainSources = host.querySelector<HTMLAnchorElement>("#plain-sources-link")!;
    plainSources.focus();
    const plainSourcesSpace = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    await act(async () => { plainSources.dispatchEvent(plainSourcesSpace); });
    expect(plainSourcesSpace.defaultPrevented).toBe(false);
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Capsule link WITH data-citation-capsule="true": Space still opens peek and prevents page scroll.
    const capsule = host.querySelector<HTMLAnchorElement>("#capsule-link")!;
    capsule.focus();
    const capsuleSpace = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    await act(async () => { capsule.dispatchEvent(capsuleSpace); });
    expect(capsuleSpace.defaultPrevented).toBe(true);
    expect(document.querySelector('[data-citation-peek-panel="true"]')?.textContent).toContain("第 11 页");
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 11 页胶囊正文。");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("[data-citation-peek-panel]")).toBeNull();

    // Ordinary click on the plain material link still opens the pinned reader unchanged.
    await act(async () => plainMaterial.click());
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record, requestedVersion: 2, page: 5 });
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

it("refuses to misdisplay page 1 for slideLabel-only citations without page, while still allowing page-backed slide previews and pinning", async () => {
  const sourceId = "44444444-4444-4444-8444-444444444444";
  const slideRecord = {
    id: sourceId,
    name: "课件.pptx",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    version: 2,
    uploadState: "uploaded",
    bytes: 2048,
    sha256: "12".repeat(32),
  } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([slideRecord]) } as unknown as OpeningApi;
  const fetchStatusMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/content")) {
      const parsed = new URL(url, "https://study.example");
      const page = parsed.searchParams.get("page");
      return new Response(JSON.stringify({
        sourceId,
        version: 2,
        currentVersion: 2,
        page: page ? Number(page) : 1,
        pages: [1, 4],
        pageKind: "physical",
        readablePages: 2,
        characters: 30,
        text: page === "4" ? "第 4 页（幻灯片 A-1）精确原文。" : "第 1 页封面：不应冒充幻灯片 A-1。",
        truncated: false,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: "unavailable", sourceId }), { status: 200 });
  });
  const fetchStatus = fetchStatusMock as unknown as typeof fetch;

  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const slideOnlyHref = sourceViewerHref(sourceId, 2, { slideLabel: "A-1" });
  const slideWithPageHref = sourceViewerHref(sourceId, 2, { page: 4, slideLabel: "A-1" });
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("a", { id: "slide-only-link", href: slideOnlyHref, "data-citation-capsule": "true" }, "课件 #A-1"),
      createElement("button", {
        type: "button",
        id: "slide-only-peek",
        "data-citation-peek-trigger": "true",
        "data-citation-target": slideOnlyHref,
        "data-citation-label": "课件 · 幻灯片 A-1",
      }, "暂看幻灯片"),
      createElement("button", {
        type: "button",
        id: "slide-paged-peek",
        "data-citation-peek-trigger": "true",
        "data-citation-target": slideWithPageHref,
        "data-citation-label": "课件 · 第 4 页 · 幻灯片 A-1",
      }, "暂看有页码幻灯片"),
      createElement(CitationReaderHost, { api, fetchStatus }),
    )));

    // Space-hold peek on slideLabel-only citation must NOT fetch /content (page 1) and must show honest unlocated notice.
    const slideLink = host.querySelector<HTMLAnchorElement>("#slide-only-link")!;
    slideLink.focus();
    await act(async () => {
      slideLink.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-citation-peek-panel="true"]')?.textContent).toContain("幻灯片 A-1");
    expect(document.querySelector('[data-citation-peek-unlocated="slide"]')?.textContent).toContain("幻灯片 A-1");
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')).toBeNull();
    expect(document.body.textContent).not.toContain("第 1 页封面");
    expect(fetchStatus).not.toHaveBeenCalled();

    // Release Space and verify touch peek button exhibits the exact same honest degradation without fetching page 1.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    await act(async () => host.querySelector<HTMLButtonElement>("#slide-only-peek")!.click());
    expect(document.querySelector('[data-citation-peek-unlocated="slide"]')).not.toBeNull();
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')).toBeNull();
    expect(fetchStatus).not.toHaveBeenCalled();

    // Pinning from the unlocated slide peek still opens SourceReader with slideLabel intact.
    await act(async () => document.querySelector<HTMLButtonElement>('[data-citation-peek-pin="true"]')!.click());
    expect(reader.render.mock.lastCall?.[0]).toMatchObject({ record: slideRecord, requestedVersion: 2, slideLabel: "A-1" });
    expect(reader.render.mock.lastCall?.[0].page).toBeUndefined();

    // When a physical page IS present alongside slideLabel, peek fetches that exact page and renders it.
    await act(async () => host.querySelector<HTMLButtonElement>("#slide-paged-peek")!.click());
    expect(fetchStatusMock).toHaveBeenCalledTimes(1);
    expect(String(fetchStatusMock.mock.calls[0]?.[0])).toContain("version=2&page=4");
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 4 页（幻灯片 A-1）精确原文。");
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});

it("isolates peek preview state across same-source page switches and acknowledges exposure receipts only when the request is still active", async () => {
  const sourceId = "55555555-5555-4555-8555-555555555555";
  const record = { id: sourceId, name: "讲义三.pdf", mime: "application/pdf", version: 2, uploadState: "uploaded", bytes: 1024, sha256: "34".repeat(32) } as SourceRecord;
  const api = { listSources: vi.fn().mockResolvedValue([record]) } as unknown as OpeningApi;

  let resolvePage12!: (response: Response) => void;
  const ackUrls: string[] = [];
  const fetchStatus = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/opening/study/exposures/") && init?.method === "POST") {
      ackUrls.push(url);
      return new Response(null, { status: 204 });
    }
    const parsed = new URL(url, "https://study.example");
    const page = parsed.searchParams.get("page");
    if (page === "11") {
      return new Response(JSON.stringify({
        sourceId,
        version: 2,
        currentVersion: 2,
        page: 11,
        pages: [11, 12, 13],
        pageKind: "physical",
        readablePages: 3,
        characters: 30,
        text: "第 11 页正文：不应闪现到第 12 页。",
        truncated: false,
      }), { status: 200, headers: { "X-Study-Exposure-Receipts": "exp-peek-p11" } });
    }
    if (page === "12") {
      return new Promise<Response>(resolve => { resolvePage12 = resolve; });
    }
    return new Response(JSON.stringify({
      sourceId,
      version: 2,
      currentVersion: 2,
      page: 13,
      pages: [11, 12, 13],
      pageKind: "physical",
      readablePages: 3,
      characters: 30,
      text: "第 13 页正文：最新切换目标。",
      truncated: false,
    }), { status: 200, headers: { "X-Study-Exposure-Receipts": "exp-peek-p13" } });
  }) as unknown as typeof fetch;

  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("button", {
        type: "button",
        id: "peek-p11",
        "data-citation-peek-trigger": "true",
        "data-citation-target": sourceViewerHref(sourceId, 2, { page: 11 }),
        "data-citation-label": "讲义三 · 第 11 页",
      }, "暂看 p11"),
      createElement("button", {
        type: "button",
        id: "peek-p12",
        "data-citation-peek-trigger": "true",
        "data-citation-target": sourceViewerHref(sourceId, 2, { page: 12 }),
        "data-citation-label": "讲义三 · 第 12 页",
      }, "暂看 p12"),
      createElement("button", {
        type: "button",
        id: "peek-p13",
        "data-citation-peek-trigger": "true",
        "data-citation-target": sourceViewerHref(sourceId, 2, { page: 13 }),
        "data-citation-label": "讲义三 · 第 13 页",
      }, "暂看 p13"),
      createElement(CitationReaderHost, { api, fetchStatus }),
    )));

    // Open page 11 -> renders page 11 excerpt and acknowledges exp-peek-p11.
    await act(async () => host.querySelector<HTMLButtonElement>("#peek-p11")!.click());
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 11 页正文");
    expect(ackUrls).toEqual(["/api/opening/study/exposures/exp-peek-p11/ack"]);

    // Switch to page 12 on the SAME source+version while page 12 fetch is pending:
    // page 11 excerpt must immediately clear (never shown under page 12 heading).
    await act(async () => host.querySelector<HTMLButtonElement>("#peek-p12")!.click());
    expect(document.querySelector('[data-citation-peek-panel="true"]')?.textContent).toContain("第 12 页");
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')).toBeNull();
    expect(document.querySelector('[data-citation-peek-panel="true"]')?.textContent).not.toContain("第 11 页正文");

    // Switch to page 13 before page 12 resolves -> page 13 renders & acks exp-peek-p13.
    await act(async () => host.querySelector<HTMLButtonElement>("#peek-p13")!.click());
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 13 页正文");
    expect(ackUrls).toEqual([
      "/api/opening/study/exposures/exp-peek-p11/ack",
      "/api/opening/study/exposures/exp-peek-p13/ack",
    ]);

    // Late resolution of stale page 12 response must NOT overwrite page 13 and must NOT send exp-peek-p12 ack.
    await act(async () => {
      resolvePage12(new Response(JSON.stringify({
        sourceId,
        version: 2,
        currentVersion: 2,
        page: 12,
        pages: [11, 12, 13],
        pageKind: "physical",
        readablePages: 3,
        characters: 30,
        text: "第 12 页延迟响应：应被丢弃。",
        truncated: false,
      }), { status: 200, headers: { "X-Study-Exposure-Receipts": "exp-peek-p12" } }));
    });
    expect(document.querySelector('[data-citation-peek-excerpt="true"]')?.textContent).toContain("第 13 页正文");
    expect(ackUrls).toEqual([
      "/api/opening/study/exposures/exp-peek-p11/ack",
      "/api/opening/study/exposures/exp-peek-p13/ack",
    ]);
  } finally { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); }
});
