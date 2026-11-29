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

  it("queues and uploads a completed recording when another file upload is already in flight", async () => {
    installMediaMocks();
    const firstSaved: SourceRecord = {
      id: "33333333-3333-4333-8333-333333333333",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "notes.txt",
      mime: "text/plain",
      bytes: 4,
      sha256: "b".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    const recordedSaved: SourceRecord = {
      id: "44444444-4444-4444-8444-444444444444",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000001.webm",
      mime: "audio/webm",
      bytes: 5,
      sha256: "c".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:01.000Z",
    };

    let finishFirstUpload!: (record: SourceRecord) => void;
    uploadMock
      .mockImplementationOnce(
        () => new Promise<SourceRecord>((resolve) => {
          finishFirstUpload = resolve;
        }),
      )
      .mockResolvedValueOnce(recordedSaved);

    const onUploaded = vi.fn();
    const retainStates: boolean[] = [];

    await act(async () =>
      root.render(
        <UploadStrip
          api={{} as OpeningApi}
          onUploaded={onUploaded}
          onRetainStateChange={(retain) => retainStates.push(retain)}
          sources={[firstSaved, recordedSaved]}
        />,
      ),
    );

    // 1. Start recording.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());

    // 2. While recording, pick another file so UploadStrip holds its upload lock.
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const pickedFile = new File(["note"], "notes.txt", { type: "text/plain" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [pickedFile] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect((uploadMock.mock.calls[0]![0] as { name: string }).name).toBe("notes.txt");

    // 3. Stop recording while the first upload is still in flight.
    const stopButton = host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!;
    await act(async () => stopButton.click());
    // Recording is queued, so retain state stays true and nothing is dropped.
    expect(retainStates.at(-1)).toBe(true);
    expect(uploadMock).toHaveBeenCalledTimes(1);

    // 4. Complete the first upload -> queued recording drains automatically.
    await act(async () => {
      finishFirstUpload(firstSaved);
    });

    expect(uploadMock).toHaveBeenCalledTimes(2);
    const secondUploaded = uploadMock.mock.calls[1]![0] as { name: string; type: string };
    expect(secondUploaded.type).toBe("audio/webm");
    expect(secondUploaded.name).toMatch(/^recording-\d+\.webm$/);
    expect(onUploaded).toHaveBeenCalledWith([firstSaved.id], [firstSaved]);
    expect(onUploaded).toHaveBeenCalledWith([recordedSaved.id], [recordedSaved]);
    expect(retainStates.at(-1)).toBe(false);
  });

  it("preserves and uploads a 5-minute auto-stopped recording during a concurrent upload", async () => {
    installMediaMocks();
    const firstSaved: SourceRecord = {
      id: "55555555-5555-4555-8555-555555555555",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "slides.txt",
      mime: "text/plain",
      bytes: 5,
      sha256: "d".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    const recordedSaved: SourceRecord = {
      id: "66666666-6666-4666-8666-666666666666",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000002.webm",
      mime: "audio/webm",
      bytes: 5,
      sha256: "e".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:05:00.000Z",
    };

    let finishFirstUpload!: (record: SourceRecord) => void;
    uploadMock
      .mockImplementationOnce(
        () => new Promise<SourceRecord>((resolve) => {
          finishFirstUpload = resolve;
        }),
      )
      .mockResolvedValueOnce(recordedSaved);

    const onUploaded = vi.fn();
    const retainStates: boolean[] = [];

    await act(async () =>
      root.render(
        <UploadStrip
          api={{} as OpeningApi}
          onUploaded={onUploaded}
          onRetainStateChange={(retain) => retainStates.push(retain)}
          sources={[firstSaved, recordedSaved]}
        />,
      ),
    );

    // Start recording and start a concurrent file upload.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const pickedFile = new File(["slide"], "slides.txt", { type: "text/plain" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [pickedFile] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(uploadMock).toHaveBeenCalledTimes(1);

    // Hit the 5-minute auto-stop timer while the concurrent upload is still in flight.
    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1000);
    });
    expect(trackStop).toHaveBeenCalledOnce();
    expect(retainStates.at(-1)).toBe(true);

    // Finish the concurrent upload -> auto-stopped recording uploads automatically.
    await act(async () => {
      finishFirstUpload(firstSaved);
    });

    expect(uploadMock).toHaveBeenCalledTimes(2);
    const secondUploaded = uploadMock.mock.calls[1]![0] as { name: string; type: string };
    expect(secondUploaded.type).toBe("audio/webm");
    expect(secondUploaded.name).toMatch(/^recording-\d+\.webm$/);
    expect(onUploaded).toHaveBeenCalledWith([recordedSaved.id], [recordedSaved]);
    expect(retainStates.at(-1)).toBe(false);
  });

  it("retains a completed recording across queue capacity failure and uploads it on retry after freeing space", async () => {
    installMediaMocks();
    const recordedSaved: SourceRecord = {
      id: "99999999-9999-4999-8999-999999999999",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000010.webm",
      mime: "audio/webm",
      bytes: 5,
      sha256: "c".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:06:00.000Z",
    };

    // First 20 uploads fail with a dismissible rejection so 20 failed items fill the queue limit.
    uploadMock.mockImplementation(async (file: { type: string }) => {
      if (file.type === "audio/webm") return recordedSaved;
      return {
        phase: "interrupted",
        keptLocal: true,
        dismissible: true,
        message: "模拟上传失败",
      };
    });

    const onUploaded = vi.fn();
    const retainStates: boolean[] = [];

    await act(async () =>
      root.render(
        <UploadStrip
          api={{} as OpeningApi}
          onUploaded={onUploaded}
          onRetainStateChange={(retain) => retainStates.push(retain)}
          sources={[recordedSaved]}
        />,
      ),
    );

    // Fill the queue to its 20-file capacity with retained failed items.
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const batch = Array.from({ length: 20 }, (_, i) => new File(["x"], `fail-${i}.txt`, { type: "text/plain" }));
    Object.defineProperty(fileInput, "files", { configurable: true, value: batch });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(uploadMock).toHaveBeenCalledTimes(20);
    expect(host.querySelectorAll('ul[aria-label="助手上传队列"] li')).toHaveLength(20);

    // Record and stop while the queue is full -> admission fails, but the recording stays pending.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!.click());

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("20");
    expect(retainStates.at(-1)).toBe(true);
    const retryBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.includes("重试上传录音"),
    );
    expect(retryBtn).not.toBeUndefined();
    expect(retryBtn!.disabled).toBe(false);

    // Dismiss one failed item to free a slot, then click retry -> preserved recording uploads.
    const clearBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "清除",
    )!;
    await act(async () => clearBtn.click());
    expect(host.querySelectorAll('ul[aria-label="助手上传队列"] li')).toHaveLength(19);

    const retryBtnAfterClear = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.includes("重试上传录音"),
    )!;
    await act(async () => retryBtnAfterClear.click());

    expect(uploadMock).toHaveBeenCalledTimes(21);
    const uploaded = uploadMock.mock.calls[20]![0] as { name: string; type: string };
    expect(uploaded.type).toBe("audio/webm");
    expect(uploaded.name).toMatch(/^recording-\d+\.webm$/);
    expect(onUploaded).toHaveBeenCalledWith([recordedSaved.id], [recordedSaved]);
  });

  it("allows retrying a non-dismissible failed row when the queue is full so a pending recording can upload", async () => {
    installMediaMocks();
    const recoveredFile: SourceRecord = {
      id: "99999999-9999-4999-8999-999999999991",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "fail-0.txt",
      mime: "text/plain",
      bytes: 1,
      sha256: "d".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:06:00.000Z",
    };
    const recordedSaved: SourceRecord = {
      id: "99999999-9999-4999-8999-999999999992",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000011.webm",
      mime: "audio/webm",
      bytes: 5,
      sha256: "e".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:06:01.000Z",
    };

    let retriedOnce = false;
    uploadMock.mockImplementation(async (file: { name: string; type: string }) => {
      if (file.type === "audio/webm") return recordedSaved;
      if (file.name === "fail-0.txt" && retriedOnce) return recoveredFile;
      // Non-dismissible reconciliation failure (completionPending: true, dismissible: false).
      return {
        phase: "interrupted",
        keptLocal: true,
        completionPending: true,
        dismissible: false,
        message: "可能已保存，待核对",
      };
    });

    const onUploaded = vi.fn();

    await act(async () =>
      root.render(
        <UploadStrip
          api={{} as OpeningApi}
          onUploaded={onUploaded}
          sources={[recoveredFile, recordedSaved]}
        />,
      ),
    );

    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const batch = Array.from({ length: 20 }, (_, i) => new File(["x"], `fail-${i}.txt`, { type: "text/plain" }));
    Object.defineProperty(fileInput, "files", { configurable: true, value: batch });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(uploadMock).toHaveBeenCalledTimes(20);

    // Record and stop while all 20 slots hold non-dismissible failures.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("20");

    // Failed row's "重试" button must remain enabled so retrying can free a queue slot.
    const rowRetryBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "重试",
    )!;
    expect(rowRetryBtn.disabled).toBe(false);

    retriedOnce = true;
    await act(async () => rowRetryBtn.click());

    // Retrying freed a slot -> the preserved recording drains and uploads automatically.
    expect(uploadMock).toHaveBeenCalledTimes(22);
    const uploaded = uploadMock.mock.calls[21]![0] as { name: string; type: string };
    expect(uploaded.type).toBe("audio/webm");
    expect(onUploaded).toHaveBeenCalledWith([recordedSaved.id], [recordedSaved]);
  });
});
