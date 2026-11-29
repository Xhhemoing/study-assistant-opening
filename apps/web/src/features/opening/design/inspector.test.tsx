// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { setupUploadIdentity } from "../inbox/upload-identity-test-fixture";
import { UploadStrip, useUploadStripController } from "../assistant/upload-strip";
import { ResponsiveInspector } from "./inspector";

const uploadMock = vi.hoisted(() => vi.fn());
vi.mock("../inbox/upload-client", async (original) => {
  const actual = await original<typeof import("../inbox/upload-client")>();
  return {
    ...actual,
    createUploadClient: () => ({ uploadFile: uploadMock }),
  };
});

class FakeMediaRecorder {
  static isTypeSupported(mime: string): boolean {
    return mime === "audio/webm;codecs=opus";
  }
  static instances: FakeMediaRecorder[] = [];
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType ?? "audio/webm;codecs=opus";
    FakeMediaRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  emitChunk(bytes: Uint8Array) {
    this.ondataavailable?.({
      data: new Blob([bytes], { type: this.mimeType }),
    } as BlobEvent);
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.emitChunk(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]));
    this.onstop?.();
  }
}

let host: HTMLDivElement;
let root: Root;
let mediaWide = false;
let mediaListeners: Set<() => void>;
let showModalSpy: ReturnType<typeof vi.fn>;
let closeSpy: ReturnType<typeof vi.fn>;
let originalShowModal: PropertyDescriptor | undefined;
let originalClose: PropertyDescriptor | undefined;
let originalBlobArrayBuffer: PropertyDescriptor | undefined;

function setViewportWide(next: boolean) {
  mediaWide = next;
  for (const listener of mediaListeners) listener();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setupUploadIdentity();
  uploadMock.mockReset();
  FakeMediaRecorder.instances = [];
  mediaWide = false;
  mediaListeners = new Set();

  originalBlobArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, "arrayBuffer");
  if (typeof Blob.prototype.arrayBuffer !== "function") {
    Object.defineProperty(Blob.prototype, "arrayBuffer", {
      configurable: true,
      value: function (this: Blob) {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error ?? new Error("read failed"));
          reader.readAsArrayBuffer(this);
        });
      },
    });
  }

  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      get matches() {
        return mediaWide;
      },
      addEventListener: (_event: string, listener: () => void) => {
        mediaListeners.add(listener);
      },
      removeEventListener: (_event: string, listener: () => void) => {
        mediaListeners.delete(listener);
      },
    })),
  );

  originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
  showModalSpy = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  });
  closeSpy = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: showModalSpy });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: closeSpy });

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  else delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal;
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, "close", originalClose);
  else delete (HTMLDialogElement.prototype as { close?: unknown }).close;
  if (originalBlobArrayBuffer) Object.defineProperty(Blob.prototype, "arrayBuffer", originalBlobArrayBuffer);
  else delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ResponsiveInspector", () => {
  it("preserves modal dialog, backdrop/cancel, Escape, and focus restoration across narrow and wide layouts", async () => {
    const opener = document.createElement("button");
    opener.textContent = "打开上下文";
    document.body.append(opener);
    opener.focus();

    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <ResponsiveInspector open onClose={onClose} title="参考资料">
          <button type="button">内部按钮</button>
        </ResponsiveInspector>,
      ),
    );

    const dialog = host.querySelector("dialog");
    expect(dialog).not.toBeNull();
    expect(showModalSpy).toHaveBeenCalledOnce();
    expect(document.activeElement?.textContent).toBe("参考资料");

    // Cancel event (Escape in modal dialog) invokes onClose.
    await act(async () => {
      dialog!.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clicking the dialog backdrop invokes onClose, while clicking inner content does not.
    await act(async () => {
      dialog!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button:not([aria-label])")!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    // Focus an inner control BEFORE crossing the breakpoint: focus must remain on it
    // after switching from <dialog> to <aside> without manually re-focusing.
    const innerButton = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "内部按钮")!;
    await act(async () => {
      innerButton.focus();
    });
    expect(document.activeElement).toBe(innerButton);

    // Crossing to wide switches shell to <aside>, closes the modal top-layer, preserves focus, and handles Escape.
    await act(async () => setViewportWide(true));
    expect(closeSpy).toHaveBeenCalled();
    expect(host.querySelector("dialog")).toBeNull();
    expect(host.querySelector("aside")).not.toBeNull();
    expect(document.activeElement).toBe(innerButton);

    await act(async () => {
      innerButton.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(3);

    // Closing restores focus to the opener.
    await act(async () =>
      root.render(
        <ResponsiveInspector open={false} onClose={onClose} title="参考资料">
          <button type="button">内部按钮</button>
        </ResponsiveInspector>,
      ),
    );
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("keeps an active UploadStrip recording mounted without discarding chunks when crossing the 1100px breakpoint", async () => {
    const trackStop = vi.fn();
    const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    });
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    const saved: SourceRecord = {
      id: "77777777-7777-4777-8777-777777777777",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000003.webm",
      mime: "audio/webm",
      bytes: 9,
      sha256: "f".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    uploadMock.mockResolvedValue(saved);
    const onUploaded = vi.fn();

    await act(async () =>
      root.render(
        <ResponsiveInspector open onClose={vi.fn()} title="参考资料">
          <UploadStrip api={{} as OpeningApi} onUploaded={onUploaded} sources={[saved]} />
        </ResponsiveInspector>,
      ),
    );

    expect(host.querySelector("dialog")).not.toBeNull();

    // Start recording in narrow (<1100px) modal layout and capture an initial audio chunk.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    const recorder = FakeMediaRecorder.instances[0]!;
    expect(recorder.state).toBe("recording");
    recorder.emitChunk(new Uint8Array([0x01, 0x02, 0x03, 0x04]));

    // Cross 1100px breakpoint narrow -> wide -> narrow while recording.
    await act(async () => setViewportWide(true));
    expect(host.querySelector("aside")).not.toBeNull();
    expect(host.querySelector("dialog")).toBeNull();
    expect(recorder.state).toBe("recording");
    expect(trackStop).not.toHaveBeenCalled();
    expect(host.querySelector('button[aria-label="停止录音并上传"]')).not.toBeNull();

    await act(async () => setViewportWide(false));
    expect(host.querySelector("dialog")).not.toBeNull();
    expect(host.querySelector("aside")).toBeNull();
    expect(recorder.state).toBe("recording");
    expect(trackStop).not.toHaveBeenCalled();

    // Stop recording and confirm both pre-breakpoint and final chunks are preserved and uploaded.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!.click());
    expect(trackStop).toHaveBeenCalledOnce();
    await act(async () => {
      await vi.waitFor(() => {
        expect(uploadMock).toHaveBeenCalledOnce();
        expect(onUploaded).toHaveBeenCalledWith([saved.id], [saved]);
      });
    });
    const uploaded = uploadMock.mock.calls[0]![0] as { name: string; type: string; bytes: Uint8Array };
    expect(uploaded.type).toBe("audio/webm");
    expect(Array.from(uploaded.bytes)).toEqual([0x01, 0x02, 0x03, 0x04, 0x1a, 0x45, 0xdf, 0xa3, 0x9f]);
  });

  it("captures the launcher before showModal moves focus on closed-to-open narrow path and restores it after resize to wide", async () => {
    // Realistic browser behavior: showModal() synchronously moves focus inside <dialog>.
    showModalSpy.mockImplementation(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
      const closeBtn = this.querySelector<HTMLButtonElement>('button[aria-label="关闭上下文"]');
      closeBtn?.focus();
    });

    const launcher = document.createElement("button");
    launcher.textContent = "打开参考资料";
    document.body.append(launcher);

    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <ResponsiveInspector open={false} onClose={onClose} title="参考资料">
          <button type="button">内部按钮</button>
        </ResponsiveInspector>,
      ),
    );
    launcher.focus();
    expect(document.activeElement).toBe(launcher);

    // Closed -> open on narrow viewport triggers showModal() (which steals focus inside dialog).
    await act(async () =>
      root.render(
        <ResponsiveInspector open onClose={onClose} title="参考资料">
          <button type="button">内部按钮</button>
        </ResponsiveInspector>,
      ),
    );
    expect(showModalSpy).toHaveBeenCalledOnce();
    expect(host.querySelector("dialog")).not.toBeNull();

    // Resize narrow -> wide, then close: focus must still return to the original launcher.
    await act(async () => setViewportWide(true));
    expect(host.querySelector("aside")).not.toBeNull();

    await act(async () =>
      root.render(
        <ResponsiveInspector open={false} onClose={onClose} title="参考资料">
          <button type="button">内部按钮</button>
        </ResponsiveInspector>,
      ),
    );
    expect(document.activeElement).toBe(launcher);
    launcher.remove();
  });

  it("preserves and drains a queued completed recording when closing ResponsiveInspector while another upload holds the lock", async () => {
    const trackStop = vi.fn();
    const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    });
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    const firstSaved: SourceRecord = {
      id: "88888888-8888-4888-8888-888888888881",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "handout.txt",
      mime: "text/plain",
      bytes: 4,
      sha256: "a".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    const recordedSaved: SourceRecord = {
      id: "88888888-8888-4888-8888-888888888882",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000009.webm",
      mime: "audio/webm",
      bytes: 9,
      sha256: "b".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:00:01.000Z",
    };

    let finishFirstUpload!: (record: SourceRecord) => void;
    uploadMock
      .mockImplementationOnce(() => new Promise<SourceRecord>((resolve) => { finishFirstUpload = resolve; }))
      .mockResolvedValueOnce(recordedSaved);

    const stableApi = {} as OpeningApi;
    const onUploaded = vi.fn();
    const retainStates: boolean[] = [];
    const onRetainStateChange = (retain: boolean) => { retainStates.push(retain); };
    const onClose = vi.fn();

    function Host({ open }: { open: boolean }) {
      const controller = useUploadStripController({
        api: stableApi,
        onUploaded,
        onRetainStateChange,
      });
      return (
        <ResponsiveInspector open={open} onClose={onClose} title="参考资料">
          <UploadStrip controller={controller} sources={[firstSaved, recordedSaved]} />
        </ResponsiveInspector>
      );
    }

    await act(async () => root.render(<Host open />));

    // Start recording, then start a concurrent file upload so the upload lock is held.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const picked = new File(["note"], "handout.txt", { type: "text/plain" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [picked] });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      await vi.waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(1));
    });

    // Stop recording while the first upload is in flight, then close the inspector.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!.click());
    expect(retainStates.at(-1)).toBe(true);
    await act(async () => root.render(<Host open={false} />));
    expect(host.querySelector("dialog")).toBeNull();
    // Closing the inspector must NOT clear retention or discard the queued recording.
    expect(retainStates.at(-1)).toBe(true);

    // Completing the first upload while closed drains and uploads the queued recording.
    await act(async () => {
      finishFirstUpload(firstSaved);
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(uploadMock).toHaveBeenCalledTimes(2);
        expect(onUploaded).toHaveBeenCalledWith([recordedSaved.id], [recordedSaved]);
      });
    });
    expect(retainStates.at(-1)).toBe(false);
  });

  it("hands off and uploads a recording when closing ResponsiveInspector after Stop before async MediaRecorder events fire, or mid-recording", async () => {
    class AsyncStopMediaRecorder {
      static isTypeSupported(mime: string): boolean {
        return mime === "audio/webm;codecs=opus";
      }
      static instances: AsyncStopMediaRecorder[] = [];
      state: "inactive" | "recording" = "inactive";
      mimeType: string;
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      stopCalled = false;
      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        this.mimeType = options?.mimeType ?? "audio/webm;codecs=opus";
        AsyncStopMediaRecorder.instances.push(this);
      }
      start() {
        this.state = "recording";
      }
      stop() {
        if (this.state === "inactive") return;
        this.state = "inactive";
        this.stopCalled = true;
        // Real browser MediaRecorder queues dataavailable + stop asynchronously.
      }
      flushQueuedStop(bytes: Uint8Array) {
        this.ondataavailable?.({ data: new Blob([bytes], { type: this.mimeType }) } as BlobEvent);
        this.onstop?.();
      }
    }

    const trackStop = vi.fn();
    const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    });
    vi.stubGlobal("MediaRecorder", AsyncStopMediaRecorder);

    const savedA: SourceRecord = {
      id: "88888888-8888-4888-8888-888888888891",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      name: "recording-1730000000020.webm",
      mime: "audio/webm",
      bytes: 5,
      sha256: "a".repeat(64),
      version: 0,
      uploadState: "uploaded",
      parseState: "queued",
      error: null,
      createdAt: "2026-11-28T00:10:00.000Z",
    };
    const savedB: SourceRecord = {
      ...savedA,
      id: "88888888-8888-4888-8888-888888888892",
      name: "recording-1730000000021.webm",
    };
    uploadMock.mockResolvedValueOnce(savedA).mockResolvedValueOnce(savedB);

    const stableApi = {} as OpeningApi;
    const onUploaded = vi.fn();
    const retainStates: boolean[] = [];
    const onRetainStateChange = (retain: boolean) => { retainStates.push(retain); };
    const onClose = vi.fn();

    function Host({ open }: { open: boolean }) {
      const controller = useUploadStripController({
        api: stableApi,
        onUploaded,
        onRetainStateChange,
      });
      return (
        <ResponsiveInspector open={open} onClose={onClose} title="参考资料">
          <UploadStrip controller={controller} sources={[savedA, savedB]} />
        </ResponsiveInspector>
      );
    }

    // Scenario 1: click "停止并上传", then close inspector BEFORE queued dataavailable/stop fire.
    await act(async () => root.render(<Host open />));
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    const rec1 = AsyncStopMediaRecorder.instances[0]!;
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="停止录音并上传"]')!.click());
    expect(rec1.stopCalled).toBe(true);
    await act(async () => root.render(<Host open={false} />));
    expect(host.querySelector("dialog")).toBeNull();
    expect(retainStates.at(-1)).toBe(true);

    await act(async () => rec1.flushQueuedStop(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01])));
    await act(async () => {
      await vi.waitFor(() => {
        expect(uploadMock).toHaveBeenCalledTimes(1);
        expect(onUploaded).toHaveBeenCalledWith([savedA.id], [savedA]);
      });
    });
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(retainStates.at(-1)).toBe(false);

    // Scenario 2: close inspector mid-recording, reopen and close again BEFORE queued stop fires ->
    // idle second recorder unmount must NOT clear retention while first recorder awaits handoff.
    await act(async () => root.render(<Host open />));
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="开始录音"]')!.click());
    const rec2 = AsyncStopMediaRecorder.instances[1]!;
    await act(async () => root.render(<Host open={false} />));
    expect(rec2.stopCalled).toBe(true);
    expect(retainStates.at(-1)).toBe(true);

    // Reopen and close again while rec2 is still awaiting async dataavailable/stop.
    await act(async () => root.render(<Host open />));
    await act(async () => root.render(<Host open={false} />));
    expect(retainStates.at(-1)).toBe(true);

    await act(async () => rec2.flushQueuedStop(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x02])));
    await act(async () => {
      await vi.waitFor(() => {
        expect(uploadMock).toHaveBeenCalledTimes(2);
        expect(onUploaded).toHaveBeenCalledWith([savedB.id], [savedB]);
      });
    });
    expect(trackStop).toHaveBeenCalledTimes(2);
    expect(retainStates.at(-1)).toBe(false);
  });
});
