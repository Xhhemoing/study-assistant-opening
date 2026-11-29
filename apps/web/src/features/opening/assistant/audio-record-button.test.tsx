// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { setupUploadIdentity } from "../inbox/upload-identity-test-fixture";
import { AudioRecordButton } from "./audio-record-button";
import { UploadStrip } from "./upload-strip";

const uploadMock = vi.hoisted(() => vi.fn());
vi.mock("../inbox/upload-client", async (original) => {
  const actual = await original<typeof import("../inbox/upload-client")>();
  return {
    ...actual,
    createUploadClient: () => ({ uploadFile: uploadMock }),
  };
});

class FakeMediaRecorder {
  static supportedMimes = new Set<string>(["audio/webm;codecs=opus"]);
  static isTypeSupported(mime: string): boolean {
    return FakeMediaRecorder.supportedMimes.has(mime);
  }
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType ?? "audio/webm;codecs=opus";
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({
      data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f])], { type: this.mimeType }),
    } as BlobEvent);
    this.onstop?.();
  }
}

let host: HTMLDivElement;
let root: Root;
let trackStop: ReturnType<typeof vi.fn>;

function installMediaMocks(getUserMediaImpl?: () => Promise<MediaStream>) {
  trackStop = vi.fn();
  const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: getUserMediaImpl ?? vi.fn(async () => stream),
    },
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setupUploadIdentity();
  vi.useFakeTimers();
  FakeMediaRecorder.supportedMimes = new Set(["audio/webm;codecs=opus"]);
  uploadMock.mockReset();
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

describe("AudioRecordButton", () => {
  it("renders accessible idle state, toggles to recording with live MM:SS timer, and invokes onRecorded on stop", async () => {
    installMediaMocks();
    const onRecorded = vi.fn();
    await act(async () => root.render(<AudioRecordButton onRecorded={onRecorded} maxDurationSeconds={120} />));

    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector('[role="timer"]')).toBeNull();

    await act(async () => toggle.click());

    const stopButton = host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!;
    expect(stopButton).not.toBeNull();
    expect(stopButton.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('[role="timer"]')?.textContent).toContain("00:00");
    expect(host.querySelector('[role="timer"]')?.textContent).toContain("02:00");
    expect(host.querySelector('button[aria-label="取消录音"]')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(65_000);
    });
    expect(host.querySelector('[role="timer"]')?.textContent).toContain("01:05");

    await act(async () => stopButton.click());

    expect(onRecorded).toHaveBeenCalledOnce();
    const file = onRecorded.mock.calls[0]![0] as File;
    expect(file.type).toBe("audio/webm");
    expect(file.name).toMatch(/^recording-\d+\.webm$/);
    expect(trackStop).toHaveBeenCalledOnce();
    expect(host.querySelector('button[aria-label="开始录音"]')?.getAttribute("aria-pressed")).toBe("false");
  });

  it("shows a polite role=alert error when microphone permission is denied", async () => {
    installMediaMocks(async () => {
      const err = new Error("denied");
      err.name = "NotAllowedError";
      throw err;
    });
    await act(async () => root.render(<AudioRecordButton onRecorded={vi.fn()} />));

    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!;
    await act(async () => toggle.click());

    const alert = host.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.getAttribute("aria-live")).toBe("polite");
    expect(alert?.textContent).toContain("麦克风权限");
  });

  it("cancels an active recording without calling onRecorded", async () => {
    installMediaMocks();
    const onRecorded = vi.fn();
    await act(async () => root.render(<AudioRecordButton onRecorded={onRecorded} />));

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="取消录音"]')!.click());

    expect(onRecorded).not.toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalled();
    expect(host.querySelector('[role="timer"]')).toBeNull();
  });
});

describe("UploadStrip audio recorder wiring", () => {
  it("submits a completed recording through the existing upload pipeline and invokes onUploaded", async () => {
    installMediaMocks();
    const saved: SourceRecord = {
      id: "22222222-2222-4222-8222-222222222222",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000000.webm",
      mime: "audio/webm",
      bytes: 5,
      sha256: "a".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    uploadMock.mockResolvedValue(saved);
    const onUploaded = vi.fn();

    // Ensure File.prototype.arrayBuffer works cleanly in jsdom.
    const originalArrayBuffer = Blob.prototype.arrayBuffer;
    if (typeof originalArrayBuffer !== "function") {
      Object.defineProperty(Blob.prototype, "arrayBuffer", {
        configurable: true,
        value: async function () {
          return new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]).buffer;
        },
      });
    }

    await act(async () =>
      root.render(<UploadStrip api={{} as OpeningApi} onUploaded={onUploaded} sources={[saved]} />),
    );

    const startButton = host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!;
    await act(async () => startButton.click());
    const stopButton = host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!;
    await act(async () => stopButton.click());

    expect(uploadMock).toHaveBeenCalledOnce();
    const uploadedFile = uploadMock.mock.calls[0]![0] as { name: string; type: string; bytes: Uint8Array };
    expect(uploadedFile.type).toBe("audio/webm");
    expect(uploadedFile.name).toMatch(/^recording-\d+\.webm$/);
    expect(onUploaded).toHaveBeenCalledWith([saved.id], [saved]);
  });
});
