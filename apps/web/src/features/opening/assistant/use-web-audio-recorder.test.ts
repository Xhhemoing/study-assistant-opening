// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalizeRecorderFormat,
  formatRecordingDuration,
  recorderErrorMessage,
  selectRecorderFormat,
  useWebAudioRecorder,
  type UseWebAudioRecorderOptions,
  type UseWebAudioRecorderResult,
} from "./use-web-audio-recorder";

type FakeTrack = { stop: ReturnType<typeof vi.fn> };

function createFakeStream(trackCount = 2): { stream: MediaStream; tracks: FakeTrack[] } {
  const tracks: FakeTrack[] = Array.from({ length: trackCount }, () => ({ stop: vi.fn() }));
  const stream = {
    getTracks: () => tracks,
  } as unknown as MediaStream;
  return { stream, tracks };
}

class FakeMediaRecorder {
  static supportedMimes = new Set<string>(["audio/webm;codecs=opus", "audio/webm"]);
  static instances: FakeMediaRecorder[] = [];
  static throwOnStart = false;

  static isTypeSupported(mime: string): boolean {
    return FakeMediaRecorder.supportedMimes.has(mime);
  }

  state: "inactive" | "recording" | "paused" = "inactive";
  mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  stream: MediaStream;
  private emitOnStop: Blob[];

  constructor(stream: MediaStream, options?: MediaRecorderOptions) {
    this.stream = stream;
    this.mimeType = options?.mimeType ?? "";
    this.emitOnStop = [new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01])], { type: this.mimeType })];
    FakeMediaRecorder.instances.push(this);
  }

  setChunksToEmit(chunks: Blob[]) {
    this.emitOnStop = chunks;
  }

  start() {
    if (FakeMediaRecorder.throwOnStart) {
      const err = new Error("start failed");
      err.name = "NotReadableError";
      throw err;
    }
    this.state = "recording";
  }

  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    for (const chunk of this.emitOnStop) {
      this.ondataavailable?.({ data: chunk } as BlobEvent);
    }
    this.onstop?.();
  }

  triggerError() {
    this.onerror?.(new Event("error"));
  }
}

let host: HTMLDivElement;
let root: Root;
let latest: UseWebAudioRecorderResult;

function Harness(props: UseWebAudioRecorderOptions) {
  latest = useWebAudioRecorder(props);
  return null;
}

function setNavigatorMediaDevices(getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: getUserMedia ? { getUserMedia } : undefined,
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  FakeMediaRecorder.supportedMimes = new Set(["audio/webm;codecs=opus", "audio/webm"]);
  FakeMediaRecorder.instances = [];
  FakeMediaRecorder.throwOnStart = false;
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("web audio recorder helpers", () => {
  it("prefers webm/opus, falls back to audio/mp4, and returns null when unsupported", () => {
    expect(
      selectRecorderFormat({ isTypeSupported: (mime) => mime === "audio/webm;codecs=opus" || mime === "audio/mp4" }),
    ).toMatchObject({ recorderMimeType: "audio/webm;codecs=opus", canonicalMime: "audio/webm", extension: "webm" });

    expect(
      selectRecorderFormat({ isTypeSupported: (mime) => mime === "audio/mp4" }),
    ).toMatchObject({ recorderMimeType: "audio/mp4", canonicalMime: "audio/mp4", extension: "m4a" });

    expect(selectRecorderFormat({ isTypeSupported: () => false })).toBeNull();
    expect(selectRecorderFormat(null)).toBeNull();
  });

  it("canonicalizes parameterized MIME types and formats MM:SS duration", () => {
    const fallback = { recorderMimeType: "audio/webm", canonicalMime: "audio/webm", extension: "webm" } as const;
    expect(canonicalizeRecorderFormat("audio/webm;codecs=opus", fallback)).toEqual({
      canonicalMime: "audio/webm",
      extension: "webm",
    });
    expect(canonicalizeRecorderFormat("audio/mp4; codecs=mp4a.40.2", fallback)).toEqual({
      canonicalMime: "audio/mp4",
      extension: "m4a",
    });
    expect(formatRecordingDuration(0)).toBe("00:00");
    expect(formatRecordingDuration(65)).toBe("01:05");
    expect(formatRecordingDuration(300)).toBe("05:00");
  });

  it("maps browser media errors to clear Chinese learner messages", () => {
    expect(recorderErrorMessage(new DOMException("Not supported", "NotSupportedError"))).toContain("上传音频文件");
    expect(recorderErrorMessage(Object.assign(new Error("denied"), { name: "NotAllowedError" }))).toContain("麦克风权限");
    expect(recorderErrorMessage(Object.assign(new Error("missing"), { name: "NotFoundError" }))).toContain("未检测到可用的麦克风");
    expect(recorderErrorMessage(Object.assign(new Error("busy"), { name: "NotReadableError" }))).toContain("占用");
    expect(recorderErrorMessage(new Error("unknown"))).toContain("录音失败");
  });
});

describe("useWebAudioRecorder", () => {
  it("records webm/opus, tracks elapsed seconds, emits canonical audio/webm File, and stops all tracks", async () => {
    const { stream, tracks } = createFakeStream(2);
    const getUserMedia = vi.fn(async () => stream);
    setNavigatorMediaDevices(getUserMedia);
    const onRecorded = vi.fn();

    await act(async () => root.render(createElement(Harness, { onRecorded })));
    expect(latest.supported).toBe(true);
    expect(latest.state).toBe("idle");

    await act(async () => {
      await latest.start();
    });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(latest.state).toBe("recording");
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(FakeMediaRecorder.instances[0]!.mimeType).toBe("audio/webm;codecs=opus");

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(latest.elapsedSeconds).toBe(3);

    await act(async () => {
      latest.stop();
    });
    expect(latest.state).toBe("idle");
    expect(latest.elapsedSeconds).toBe(0);
    expect(onRecorded).toHaveBeenCalledOnce();
    const file = onRecorded.mock.calls[0]![0] as File;
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe("audio/webm");
    expect(file.name).toMatch(/^recording-\d+\.webm$/);
    expect(file.size).toBe(5);
    for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
  });

  it("falls back to audio/mp4 and emits canonical .m4a File when webm is unsupported", async () => {
    FakeMediaRecorder.supportedMimes = new Set(["audio/mp4;codecs=mp4a.40.2"]);
    const { stream, tracks } = createFakeStream(1);
    setNavigatorMediaDevices(vi.fn(async () => stream));
    const onRecorded = vi.fn();

    await act(async () => root.render(createElement(Harness, { onRecorded })));
    await act(async () => {
      await latest.start();
    });
    await act(async () => {
      latest.stop();
    });

    expect(onRecorded).toHaveBeenCalledOnce();
    const file = onRecorded.mock.calls[0]![0] as File;
    expect(file.type).toBe("audio/mp4");
    expect(file.name).toMatch(/^recording-\d+\.m4a$/);
    expect(tracks[0]!.stop).toHaveBeenCalledOnce();
  });

  it("keeps the granted stream when a supported encoder rejects construction", async () => {
    FakeMediaRecorder.supportedMimes.add("audio/mp4");
    vi.stubGlobal("MediaRecorder", class extends FakeMediaRecorder {
      constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        if (options?.mimeType?.startsWith("audio/webm")) throw new DOMException("codec", "NotSupportedError");
        super(stream, options);
      }
    });
    const { stream, tracks } = createFakeStream(1);
    const grant = vi.fn(async () => stream);
    setNavigatorMediaDevices(grant);
    const onRecorded = vi.fn();
    await act(async () => root.render(createElement(Harness, { onRecorded })));
    await act(async () => latest.start());
    expect(latest.state).toBe("recording");
    await act(async () => latest.stop());
    expect(grant).toHaveBeenCalledOnce();
    expect(onRecorded).toHaveBeenCalledWith(expect.objectContaining({ type: "audio/mp4" }));
    expect(tracks[0]!.stop).toHaveBeenCalledOnce();
  });

  it("reports unsupported cleanly when MediaRecorder or supported MIME is missing", async () => {
    FakeMediaRecorder.supportedMimes = new Set();
    setNavigatorMediaDevices(vi.fn());

    await act(async () => root.render(createElement(Harness)));
    expect(latest.supported).toBe(false);

    await act(async () => {
      await latest.start();
    });
    expect(latest.state).toBe("idle");
    expect(latest.error).toContain("不支持网页录音");
  });

  it("reports permission denied and empty recording clearly while stopping all tracks", async () => {
    setNavigatorMediaDevices(vi.fn(async () => {
      const err = new Error("Permission denied");
      err.name = "NotAllowedError";
      throw err;
    }));
    await act(async () => root.render(createElement(Harness)));
    await act(async () => {
      await latest.start();
    });
    expect(latest.state).toBe("idle");
    expect(latest.error).toContain("麦克风权限");

    const { stream, tracks } = createFakeStream(1);
    setNavigatorMediaDevices(vi.fn(async () => stream));
    const onRecorded = vi.fn();
    await act(async () => root.render(createElement(Harness, { onRecorded })));
    await act(async () => {
      await latest.start();
    });
    FakeMediaRecorder.instances.at(-1)!.setChunksToEmit([]);
    await act(async () => {
      latest.stop();
    });
    expect(onRecorded).not.toHaveBeenCalled();
    expect(latest.error).toContain("未录到有效声音");
    expect(tracks[0]!.stop).toHaveBeenCalledOnce();
  });

  it("cancels cleanly without emitting a file and stops all tracks", async () => {
    const { stream, tracks } = createFakeStream(2);
    setNavigatorMediaDevices(vi.fn(async () => stream));
    const onRecorded = vi.fn();

    await act(async () => root.render(createElement(Harness, { onRecorded })));
    await act(async () => {
      await latest.start();
    });
    await act(async () => {
      latest.cancel();
    });

    expect(latest.state).toBe("idle");
    expect(latest.error).toBeNull();
    expect(onRecorded).not.toHaveBeenCalled();
    for (const track of tracks) expect(track.stop).toHaveBeenCalled();
  });

  it("auto-stops and emits the recorded File when maxDurationSeconds is reached", async () => {
    const { stream, tracks } = createFakeStream(1);
    setNavigatorMediaDevices(vi.fn(async () => stream));
    const onRecorded = vi.fn();

    await act(async () => root.render(createElement(Harness, { maxDurationSeconds: 5, onRecorded })));
    await act(async () => {
      await latest.start();
    });
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    expect(latest.state).toBe("idle");
    expect(onRecorded).toHaveBeenCalledOnce();
    expect(tracks[0]!.stop).toHaveBeenCalledOnce();
  });

  it("stops all MediaStream tracks on recorder error, mid-recording unmount, and pending permission unmount", async () => {
    // 1. Recorder error
    const first = createFakeStream(1);
    setNavigatorMediaDevices(vi.fn(async () => first.stream));
    const onRecorded = vi.fn();
    await act(async () => root.render(createElement(Harness, { onRecorded })));
    await act(async () => {
      await latest.start();
    });
    await act(async () => {
      FakeMediaRecorder.instances.at(-1)!.triggerError();
    });
    expect(latest.state).toBe("idle");
    expect(latest.error).toContain("录音失败");
    expect(onRecorded).not.toHaveBeenCalled();
    expect(first.tracks[0]!.stop).toHaveBeenCalled();

    // 2. Unmount during active recording stops tracks and hands off recorded audio instead of discarding it
    const second = createFakeStream(2);
    setNavigatorMediaDevices(vi.fn(async () => second.stream));
    await act(async () => {
      await latest.start();
    });
    await act(async () => root.unmount());
    for (const track of second.tracks) expect(track.stop).toHaveBeenCalled();
    expect(onRecorded).toHaveBeenCalledTimes(1);

    // 3. Unmount while getUserMedia is still pending stops late tracks without emitting a file
    let resolveLate!: (stream: MediaStream) => void;
    const third = createFakeStream(1);
    setNavigatorMediaDevices(vi.fn(() => new Promise<MediaStream>((resolve) => { resolveLate = resolve; })));
    root = createRoot(host);
    await act(async () => root.render(createElement(Harness, { onRecorded })));
    let pendingStart!: Promise<void>;
    await act(async () => {
      pendingStart = latest.start();
    });
    expect(latest.state).toBe("requesting");
    await act(async () => root.unmount());
    await act(async () => {
      resolveLate(third.stream);
      await pendingStart;
    });
    expect(third.tracks[0]!.stop).toHaveBeenCalledOnce();
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });
});
