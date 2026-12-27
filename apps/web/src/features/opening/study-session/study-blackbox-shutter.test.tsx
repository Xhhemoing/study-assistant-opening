// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitQrUploadImage } from "../practice/qr-upload-service";
import { StudyBlackboxShutter } from "./study-blackbox-shutter";
import { issueStudyQrHandoff, pollStudyQrHandoff } from "./study-qr-handoff-service";

const scopeA = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};
const PNG_BYTES = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),
  ch => ch.charCodeAt(0),
);

function pickFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("StudyBlackboxShutter (real QR upload idempotency & expired lock)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL() { return "blob:paper"; }
      static revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64," + btoa("compressed photo"));
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 800;
        naturalHeight = 600;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reuses uploadRequestId when retrying the same photo after a dropped response, and delivers only to owner desktop", async () => {
    const ticket = issueStudyQrHandoff(scopeA, { attemptId: "att-shutter-1", revision: 2 });
    const seenIds: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const payload = JSON.parse(String(init?.body)) as {
        token: string;
        uploadRequestId: string;
        imageDataUrl: string;
        imageWidth: number;
        imageHeight: number;
      };
      seenIds.push(payload.uploadRequestId);
      const status = commitQrUploadImage(payload);
      if (seenIds.length === 1) throw new TypeError("network dropped after server commit");
      return Response.json(status, { status: status.status === "ready" ? 200 : 409 });
    });

    await act(async () => root.render(<StudyBlackboxShutter token={ticket.token} />));
    const draft = new File([PNG_BYTES], "paper-retry.png", { type: "image/png" });

    await act(async () => {
      pickFile(host.querySelector<HTMLInputElement>('input[type="file"]')!, draft);
    });
    await vi.waitFor(() => expect(host.textContent).toContain("重新选择并直传草稿"));

    const retry = host.querySelector("button")!;
    expect(retry.textContent).toBe("重传这张照片");
    await act(async () => retry.click());
    expect(host.textContent).toContain("已送达桌面端");
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledTimes(1);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(seenIds[1]).toBe(seenIds[0]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("手机端不显示对错与解析");
    const desktop = pollStudyQrHandoff(scopeA, { token: ticket.token, readToken: ticket.readToken });
    expect(desktop.status).toBe("ready");
    if (desktop.status === "ready") expect(desktop.imageDataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
  });

  it("locks the camera shutter when the ticket is expired or used instead of trapping retries", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ status: "expired" }, { status: 409 }));
    await act(async () => root.render(<StudyBlackboxShutter token="expired_token_123456" />));
    const draft = new File([PNG_BYTES], "late.png", { type: "image/png" });
    await act(async () => {
      pickFile(host.querySelector<HTMLInputElement>('input[type="file"]')!, draft);
    });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="shutter-expired-card"]')).toBeTruthy());
    expect(host.querySelector('input[type="file"]')).toBeNull();
  });
});
