// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScaleFiveWorkbench } from "./components/scale-five-workbench";
import {
  COOLDOWN_MS,
  MAX_CHAIN_JUMPS,
  SEEK_EPSILON_SEC,
  createLiveRecorderChunkStore,
  createSkipCutGuard,
  type SkipCutMediaElement,
} from "./media-client";
import type {
  ContinuumSourceMediaState,
  DualInkDocumentSummary,
  MediaSkipCutsPropertyV1,
} from "./media-types";
import type { ContinuumCourseAssembly } from "./types";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const PDF_SOURCE_ID = "22222222-2222-4222-8222-222222222222";
const VIDEO_SOURCE_ID = "33333333-3333-4333-8333-333333333333";
const AUDIO_SOURCE_ID = "44444444-4444-4444-8444-444444444444";
const CHUNK_1_ID = "55555555-5555-4555-8555-555555555551";
const CHUNK_2_ID = "55555555-5555-4555-8555-555555555552";
const CHUNK_3_ID = "55555555-5555-4555-8555-555555555553";
const FRAME_CHUNK_ID = "55555555-5555-4555-8555-555555555554";
const DOC_ID = "66666666-6666-4666-8666-666666666666";
const BLOCK_ID = "77777777-7777-4777-8777-777777777777";
const ISO_NOW = "2026-12-06T08:00:00.000Z";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function setNativeInputValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function makeCourseAssembly(): ContinuumCourseAssembly {
  return {
    course: {
      id: COURSE_ID,
      title: "数学分析 I",
      slug: "math-analysis-1",
      description: "实数完备性与微积分推导",
      updatedAt: ISO_NOW,
    },
    knowledge: {
      version: 1,
      confirmedCount: 0,
      unconfirmedCount: 0,
      hasUnconfirmedGraph: false,
      nodes: [],
      edges: [],
    },
    sources: [
      {
        id: PDF_SOURCE_ID,
        name: "数学分析原书第 3 章.pdf",
        mime: "application/pdf",
        bytes: 204800,
        version: 1,
        uploadState: "uploaded",
        parseState: "ready",
        purpose: "teaching",
        chunkCount: 3,
        mediaKind: "pdf",
        updatedAt: ISO_NOW,
      },
      {
        id: VIDEO_SOURCE_ID,
        name: "微分中值定理板书精讲.mp4",
        mime: "video/mp4",
        bytes: 12_500_000,
        version: 2,
        uploadState: "uploaded",
        parseState: "ready",
        purpose: "teaching",
        chunkCount: 3,
        mediaKind: "video",
        updatedAt: ISO_NOW,
      },
      {
        id: AUDIO_SOURCE_ID,
        name: "周三上午课堂实录.m4a",
        mime: "audio/mp4",
        bytes: 4_200_000,
        version: 1,
        uploadState: "uploaded",
        parseState: "ready",
        purpose: "reference",
        chunkCount: 1,
        mediaKind: "audio",
        updatedAt: ISO_NOW,
      },
    ],
    activities: [],
    state: {
      notesByNode: {},
      highlights: [],
      dogEars: [],
      openQuestions: [],
      readHorizonBySource: {},
      lastNodeId: null,
      lastScale: 5,
      updatedAt: ISO_NOW,
    },
    masteryCounts: { solid: 0, usable: 0, weak: 0, untested: 0 },
    lastActivityAt: ISO_NOW,
  };
}

describe("Wave 3 media-client helpers", () => {
  it("createSkipCutGuard skips cut ranges, honors manual seeks, and trips MAX_CHAIN_JUMPS", () => {
    let nowMs = 1000;
    const guard = createSkipCutGuard({ now: () => nowMs });

    const cuts: MediaSkipCutsPropertyV1 = {
      schemaVersion: 1,
      sourceVersion: 1,
      enabled: true,
      ranges: [
        { id: "c1", startMs: 10_000, endMs: 15_000, reason: "filler" },
        { id: "c2", startMs: 15_050, endMs: 20_000, reason: "silence" },
        { id: "c3", startMs: 20_050, endMs: 25_000, reason: "manual" },
        { id: "c4", startMs: 25_050, endMs: 30_000, reason: "manual" },
      ],
    };

    const video: SkipCutMediaElement = {
      currentTime: 11,
      duration: 60,
      paused: false,
      seeking: false,
    };

    // 1. Normal skip inside range c1 -> jumps to endMs/1000 + SEEK_EPSILON_SEC
    expect(guard.onTimeUpdate(video, cuts)).toBe(true);
    expect(video.currentTime).toBeCloseTo(15 + SEEK_EPSILON_SEC, 4);
    expect(guard.getState().isAutoSeeking).toBe(true);

    // Blocked while auto-seeking until onSeeked fires
    expect(guard.onTimeUpdate(video, cuts)).toBe(false);
    guard.onSeeked();
    expect(guard.getState().isAutoSeeking).toBe(false);

    // Blocked during cooldown window
    nowMs += COOLDOWN_MS - 50;
    expect(guard.onTimeUpdate(video, cuts)).toBe(false);

    // 2. Chain jumps 2 and 3 advance through c2 and c3
    nowMs += 100;
    expect(guard.onTimeUpdate(video, cuts)).toBe(true);
    expect(video.currentTime).toBeCloseTo(20 + SEEK_EPSILON_SEC, 4);
    guard.onSeeked();

    nowMs += COOLDOWN_MS + 10;
    expect(guard.onTimeUpdate(video, cuts)).toBe(true);
    expect(video.currentTime).toBeCloseTo(25 + SEEK_EPSILON_SEC, 4);
    guard.onSeeked();

    // 3. Circuit breaker trips at MAX_CHAIN_JUMPS (3)
    expect(guard.getState().chainCount).toBe(MAX_CHAIN_JUMPS);
    expect(guard.getState().circuitOpen).toBe(true);
    nowMs += COOLDOWN_MS + 10;
    expect(guard.onTimeUpdate(video, cuts)).toBe(false);

    // Exiting cuts resets chain counter
    video.currentTime = 35;
    nowMs += COOLDOWN_MS + 10;
    expect(guard.onTimeUpdate(video, cuts)).toBe(false);
    expect(guard.getState().chainCount).toBe(0);

    // 4. User manual seek inside c1 is respected until playback exits c1
    guard.onUserManualSeek(12);
    video.currentTime = 12.2;
    nowMs += COOLDOWN_MS + 10;
    expect(guard.onTimeUpdate(video, cuts)).toBe(false);
    expect(video.currentTime).toBe(12.2);

    // Once playback leaves c1 and re-enters later, skipping resumes
    video.currentTime = 35;
    guard.onTimeUpdate(video, cuts);
    video.currentTime = 11.5;
    nowMs += COOLDOWN_MS + 10;
    expect(guard.onTimeUpdate(video, cuts)).toBe(true);
    expect(video.currentTime).toBeCloseTo(15 + SEEK_EPSILON_SEC, 4);
  });

  it("createLiveRecorderChunkStore degrades safely to memory mode when indexedDB is unavailable", async () => {
    const store = createLiveRecorderChunkStore({ preferMemory: true });
    expect(await store.getStorageMode()).toBe("memory");

    await store.upsertSession({
      recordingId: "rec-test-1",
      courseId: COURSE_ID,
      sourceId: AUDIO_SOURCE_ID,
      mimeType: "audio/webm",
      startedAtEpochMs: 1_700_000_000_000,
      status: "recording",
      lastSeq: 0,
      totalBytes: 0,
    });

    await store.appendAudioChunk({
      recordingId: "rec-test-1",
      seq: 1,
      offsetStartMs: 3000,
      offsetEndMs: 6000,
      blob: new Blob(["chunk-1"], { type: "audio/webm" }),
      byteLength: 7,
    });
    await store.appendAudioChunk({
      recordingId: "rec-test-1",
      seq: 0,
      offsetStartMs: 0,
      offsetEndMs: 3000,
      blob: new Blob(["chunk-0"], { type: "audio/webm" }),
      byteLength: 7,
    });

    const ordered = await store.listAudioChunks("rec-test-1");
    expect(ordered.map((c) => c.seq)).toEqual([0, 1]);

    const assembled = await store.assembleAudioBlob("rec-test-1");
    expect(assembled).not.toBeNull();
    expect(assembled!.size).toBe(14);

    await store.clearRecording("rec-test-1");
    expect(await store.listAudioChunks("rec-test-1")).toHaveLength(0);
  });
});

describe("ScaleFiveWorkbench Wave 3 UI", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("PDF mode enforces readHorizonPage spoiler fence, unlocks on PATCH, renders NVS SVG overlay with zero inline styles", async () => {
    let pdfState: ContinuumSourceMediaState = {
      source: {
        id: PDF_SOURCE_ID,
        name: "数学分析原书第 3 章.pdf",
        mime: "application/pdf",
        bytes: 204800,
        version: 1,
        uploadState: "uploaded",
        parseState: "ready",
        mediaKind: "pdf",
        totalPages: 3,
        durationMs: null,
        downloadUrl: `/api/opening/sources/${PDF_SOURCE_ID}/download?version=1&disposition=inline`,
        updatedAt: ISO_NOW,
      },
      chunks: [
        {
          id: CHUNK_1_ID,
          page: 1,
          slideLabel: null,
          startMs: null,
          endMs: null,
          text: "第一页导言：实数系的连续性公理。",
          hasFrame: false,
          frameUrl: null,
        },
        {
          id: CHUNK_2_ID,
          page: 3,
          slideLabel: null,
          startMs: null,
          endMs: null,
          text: "第三页剧透定理：拉格朗日中值定理最终证明结论。",
          hasFrame: false,
          frameUrl: null,
        },
      ],
      densityCurve: null,
      skipCuts: null,
      pdfReadHorizon: {
        readHorizonPage: 1,
        highWaterPage: 1,
        enforceSpoilerFence: true,
        updatedAt: ISO_NOW,
        highlights: [
          {
            id: "hl-p3",
            page: 3,
            rects: [{ x: 100, y: 200, w: 700, h: 120 }],
            color: "yellow",
            text: "核心结论高亮",
          },
        ],
        spoilerZones: [],
      },
      dualInkDocuments: [],
    };

    const patchBodies: Array<Record<string, unknown>> = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith(`/api/opening/continuum/source/${PDF_SOURCE_ID}/media-state`)) {
        if (method === "GET") return jsonResponse(pdfState);
        if (method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchBodies.push(body);
          const nextHorizon = body.pdfReadHorizon as Record<string, unknown>;
          pdfState = {
            ...pdfState,
            pdfReadHorizon: {
              readHorizonPage: Number(nextHorizon.readHorizonPage ?? 1),
              highWaterPage: Number(nextHorizon.highWaterPage ?? 1),
              enforceSpoilerFence: Boolean(nextHorizon.enforceSpoilerFence ?? true),
              updatedAt: ISO_NOW,
              highlights: (nextHorizon.highlights as NonNullable<typeof pdfState.pdfReadHorizon>["highlights"]) ?? [],
              spoilerZones: (nextHorizon.spoilerZones as NonNullable<typeof pdfState.pdfReadHorizon>["spoilerZones"]) ?? [],
            },
          };
          return jsonResponse(pdfState);
        }
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(
        <ScaleFiveWorkbench
          course={makeCourseAssembly()}
          selectedSourceId={PDF_SOURCE_ID}
          onSelectSource={vi.fn()}
          fetcher={mockFetch}
        />,
      );
    });
    await flushMicrotasks();

    // Page 1 is unlocked and shows NVS SVG overlay
    expect(container.textContent).toContain("第一页导言：实数系的连续性公理。");
    expect(container.querySelector('svg[viewBox="0 0 1000 1000"]')).not.toBeNull();

    // Navigate to Page 3 (> readHorizonPage = 1)
    const page3Btn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("P.3"),
    );
    expect(page3Btn).toBeDefined();
    await act(async () => {
      page3Btn!.click();
    });
    await flushMicrotasks();

    // Spoiler fence MUST hide page 3 text and NOT mount NVS SVG overlay
    expect(container.querySelector('[data-testid="pdf-spoiler-fence-shutter"]')).not.toBeNull();
    expect(container.textContent).not.toContain("第三页剧透定理：拉格朗日中值定理最终证明结论。");
    expect(container.querySelector('svg[viewBox="0 0 1000 1000"]')).toBeNull();
    expect(container.querySelectorAll("[style]").length).toBe(0);

    // Click "推进阅读地平线至第 3 页" inside the shutter
    const advanceBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '[data-testid="pdf-spoiler-fence-shutter"] button',
      ),
    ).find((btn) => btn.textContent?.includes("推进阅读地平线至第 3 页"));
    expect(advanceBtn).toBeDefined();
    await act(async () => {
      advanceBtn!.click();
    });
    await flushMicrotasks();

    expect(patchBodies.length).toBe(1);
    expect((patchBodies[0]!.pdfReadHorizon as { readHorizonPage: number }).readHorizonPage).toBe(3);

    // Now page 3 text AND its NVS <svg viewBox="0 0 1000 1000"> overlay are mounted!
    expect(container.textContent).toContain("第三页剧透定理：拉格朗日中值定理最终证明结论。");
    const nvsSvg = container.querySelector('svg[viewBox="0 0 1000 1000"]');
    expect(nvsSvg).not.toBeNull();
    expect(nvsSvg!.querySelectorAll("rect").length).toBe(1);
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });

  it("Video mode renders SVG densityCurve, authenticated keyframe img URLs, toggles Skip-Cut via PATCH, with zero inline styles", async () => {
    const frameUrl = `/api/opening/sources/${VIDEO_SOURCE_ID}/frames/${FRAME_CHUNK_ID}`;
    let videoState: ContinuumSourceMediaState = {
      source: {
        id: VIDEO_SOURCE_ID,
        name: "微分中值定理板书精讲.mp4",
        mime: "video/mp4",
        bytes: 12_500_000,
        version: 2,
        uploadState: "uploaded",
        parseState: "ready",
        mediaKind: "video",
        totalPages: 0,
        durationMs: 120_000,
        downloadUrl: `/api/opening/sources/${VIDEO_SOURCE_ID}/download?version=2&disposition=inline`,
        updatedAt: ISO_NOW,
      },
      chunks: [
        {
          id: CHUNK_1_ID,
          page: null,
          slideLabel: null,
          startMs: 0,
          endMs: 20_000,
          text: "开场调试麦克风与点名寒暄。",
          hasFrame: false,
          frameUrl: null,
        },
        {
          id: CHUNK_2_ID,
          page: null,
          slideLabel: null,
          startMs: 25_000,
          endMs: 75_000,
          text: "下面我们构造辅助函数证明拉格朗日中值定理。",
          hasFrame: false,
          frameUrl: null,
        },
        {
          id: FRAME_CHUNK_ID,
          page: null,
          slideLabel: null,
          startMs: 32_000,
          endMs: 32_000,
          text: "[keyframe @ 00:32]",
          hasFrame: true,
          frameUrl,
        },
      ],
      densityCurve: {
        sourceVersion: 2,
        durationMs: 120_000,
        binWidthMs: 15_000,
        highThreshold: 0.68,
        bins: [0.12, 0.28, 0.86, 0.92, 0.54, 0.74, 0.35, 0.2],
      },
      skipCuts: {
        schemaVersion: 1,
        sourceVersion: 2,
        enabled: true,
        ranges: [],
      },
      pdfReadHorizon: null,
      dualInkDocuments: [],
    };

    const patchCalls: Array<Record<string, unknown>> = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith(`/api/opening/continuum/source/${VIDEO_SOURCE_ID}/media-state`)) {
        if (method === "GET") return jsonResponse(videoState);
        if (method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchCalls.push(body);
          const incoming = body.skipCuts as MediaSkipCutsPropertyV1;
          videoState = {
            ...videoState,
            skipCuts: {
              schemaVersion: 1,
              sourceVersion: 2,
              enabled: incoming.enabled,
              ranges: incoming.ranges,
            },
          };
          return jsonResponse(videoState);
        }
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(
        <ScaleFiveWorkbench
          course={makeCourseAssembly()}
          selectedSourceId={VIDEO_SOURCE_ID}
          onSelectSource={vi.fn()}
          fetcher={mockFetch}
        />,
      );
    });
    await flushMicrotasks();

    // Pure SVG density curve with 8 bars (3 above threshold 0.68 highlighted in ochre)
    const curveSvg = container.querySelector('svg[viewBox="0 0 640 80"]');
    expect(curveSvg).not.toBeNull();
    const bars = Array.from(curveSvg!.querySelectorAll("rect"));
    expect(bars.length).toBe(8);
    expect(bars.filter((bar) => bar.getAttribute("class")?.includes("fill-vellum-ochre")).length).toBe(3);

    // Authenticated keyframe <img> URL (no raw S3 URL)
    const imgs = Array.from(container.querySelectorAll("img"));
    expect(imgs.length).toBe(1);
    expect(imgs[0]!.getAttribute("src")).toBe(frameUrl);
    expect(imgs[0]!.getAttribute("src")).not.toContain("s3.");

    // Toggle Skip-Cut on first transcript chunk
    const skipBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Skip-Cut 跳过",
    );
    expect(skipBtn).toBeDefined();
    await act(async () => {
      skipBtn!.click();
    });
    await flushMicrotasks();

    expect(patchCalls.length).toBe(1);
    const patchedSkipCuts = patchCalls[0]!.skipCuts as { ranges: Array<{ startMs: number; endMs: number }> };
    expect(patchedSkipCuts.ranges).toHaveLength(1);
    expect(patchedSkipCuts.ranges[0]!.startMs).toBe(0);
    expect(patchedSkipCuts.ranges[0]!.endMs).toBe(20_000);
    expect(container.textContent).toContain("已设跳过");
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });

  it("Audio/Dual-Ink mode records ★ 重点回溯15s stamp, merges via POST dual-ink, and toggles 采纳转浓墨 via PATCH dual-ink", async () => {
    const audioState: ContinuumSourceMediaState = {
      source: {
        id: AUDIO_SOURCE_ID,
        name: "周三上午课堂实录.m4a",
        mime: "audio/mp4",
        bytes: 4_200_000,
        version: 1,
        uploadState: "uploaded",
        parseState: "ready",
        mediaKind: "audio",
        totalPages: 0,
        durationMs: 180_000,
        downloadUrl: `/api/opening/sources/${AUDIO_SOURCE_ID}/download?version=1&disposition=inline`,
        updatedAt: ISO_NOW,
      },
      chunks: [
        {
          id: CHUNK_3_ID,
          page: null,
          slideLabel: null,
          startMs: 0,
          endMs: 30_000,
          text: "柯西中值定理要求分母导数在开区间内恒不为零。",
          hasFrame: false,
          frameUrl: null,
        },
      ],
      densityCurve: null,
      skipCuts: null,
      pdfReadHorizon: null,
      dualInkDocuments: [],
    };

    const mergePayloads: Array<Record<string, unknown>> = [];
    const adoptPayloads: Array<Record<string, unknown>> = [];

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith(`/api/opening/continuum/source/${AUDIO_SOURCE_ID}/media-state`) && method === "GET") {
        return jsonResponse(audioState);
      }
      if (url.endsWith(`/api/opening/continuum/source/${AUDIO_SOURCE_ID}/dual-ink`) && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        mergePayloads.push(body);
        const stamps = body.stamps as Array<{ anchorMs: number; kind: "star_backtrack_15s"; humanText: string }>;
        const mergedDoc: DualInkDocumentSummary = {
          id: DOC_ID,
          title: String(body.title ?? "课堂双墨笔记"),
          lifecycle: "scratch",
          currentRevisionNumber: 1,
          sourceId: AUDIO_SOURCE_ID,
          sourceVersion: 1,
          recordingId: String(body.recordingId ?? "rec-1"),
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          blocks: [
            {
              id: BLOCK_ID,
              position: 0,
              type: "dual_ink_segment",
              content: {
                schemaVersion: 1,
                sourceId: AUDIO_SOURCE_ID,
                sourceVersion: 1,
                startMs: stamps[0]?.anchorMs ?? 0,
                endMs: 30_000,
                stampKind: stamps[0]?.kind ?? "star_backtrack_15s",
                humanInk: stamps[0]?.humanText ?? "",
                aiInk: "柯西中值定理要求分母导数在开区间内恒不为零。",
                aiAdopted: false,
              },
            },
          ],
        };
        return jsonResponse(mergedDoc);
      }
      if (url.endsWith(`/api/opening/continuum/source/${AUDIO_SOURCE_ID}/dual-ink`) && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          documentId: string;
          blockId: string;
          aiAdopted: boolean;
        };
        adoptPayloads.push(body);
        return jsonResponse({
          documentId: body.documentId,
          block: {
            id: body.blockId,
            position: 0,
            type: "dual_ink_segment",
            content: {
              schemaVersion: 1,
              sourceId: AUDIO_SOURCE_ID,
              sourceVersion: 1,
              startMs: 0,
              endMs: 30_000,
              stampKind: "star_backtrack_15s",
              humanInk: "这里老师强调分母导数不能为零！",
              aiInk: "柯西中值定理要求分母导数在开区间内恒不为零。",
              aiAdopted: body.aiAdopted,
            },
          },
        });
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(
        <ScaleFiveWorkbench
          course={makeCourseAssembly()}
          selectedSourceId={AUDIO_SOURCE_ID}
          onSelectSource={vi.fn()}
          fetcher={mockFetch}
        />,
      );
    });
    await flushMicrotasks();

    // Type verbatim human ink & record ★ 重点回溯15s stamp
    const inkInput = container.querySelector<HTMLInputElement>("#dual-ink-human-input");
    expect(inkInput).not.toBeNull();
    await act(async () => {
      setNativeInputValue(inkInput!, "这里老师强调分母导数不能为零！");
    });

    const starBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("★ 重点回溯15s"),
    );
    expect(starBtn).toBeDefined();
    await act(async () => {
      starBtn!.click();
    });
    await flushMicrotasks();

    expect(container.textContent).toContain("这里老师强调分母导数不能为零！");

    // Click "融合生成双墨笔记" -> POST dual-ink
    const mergeBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("融合生成双墨笔记"),
    );
    expect(mergeBtn).toBeDefined();
    await act(async () => {
      mergeBtn!.click();
    });
    await flushMicrotasks();

    expect(mergePayloads.length).toBe(1);
    const sentStamps = mergePayloads[0]!.stamps as Array<{
      anchorMs: number;
      kind: string;
      humanText: string;
    }>;
    expect(sentStamps).toHaveLength(1);
    expect(sentStamps[0]!.kind).toBe("star_backtrack_15s");
    expect(sentStamps[0]!.anchorMs).toBe(0);
    expect(sentStamps[0]!.humanText).toBe("这里老师强调分母导数不能为零！");

    // Merged dual-ink block renders both humanInk (浓墨) and aiInk (浅墨)
    expect(container.textContent).toContain("人类浓墨（原样保留）");
    expect(container.textContent).toContain("柯西中值定理要求分母导数在开区间内恒不为零。");

    // Click "采纳转浓墨" -> PATCH dual-ink
    const adoptBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "采纳转浓墨",
    );
    expect(adoptBtn).toBeDefined();
    await act(async () => {
      adoptBtn!.click();
    });
    await flushMicrotasks();

    expect(adoptPayloads).toEqual([
      {
        documentId: DOC_ID,
        blockId: BLOCK_ID,
        aiAdopted: true,
      },
    ]);
    expect(container.textContent).toContain("已采纳转浓墨");
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });
});
