// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { ASSISTANT_OPEN_EVENT } from "../assistant/assistant-entry";
import { setupUploadIdentity } from "./upload-identity-test-fixture";
import {
  COURSE_MATERIALS_CHANGED_EVENT,
  extractClipboardFiles,
  extractCourseIdFromPath,
  GlobalIntakeProvider,
  normalizePastedFile,
  useGlobalIntake,
  type GlobalIntakeContextValue,
} from "./global-intake-provider";

const uploadMock = vi.hoisted(() => vi.fn());
vi.mock("./upload-client", async (original) => {
  const actual = await original<typeof import("./upload-client")>();
  return {
    ...actual,
    createUploadClient: () => ({ uploadFile: uploadMock }),
  };
});

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const NEW_COURSE_ID = "22222222-2222-4222-8222-222222222222";
const SOURCE_A_ID = "33333333-3333-4333-8333-333333333333";
const SOURCE_B_ID = "44444444-4444-4444-8444-444444444444";

function makeSource(id: string, name: string, parseState: SourceRecord["parseState"] = "ready"): SourceRecord {
  return {
    id,
    name,
    workspaceId: COURSE_ID,
    mime: "application/pdf",
    bytes: 128,
    sha256: "a".repeat(64),
    version: 0,
    uploadState: "uploaded",
    parseState,
    error: null,
    createdAt: "2026-11-26T00:00:00.000Z",
  };
}

function makePdfFile(name: string): File {
  const file = new File(["pdf-bytes"], name, { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", {
    value: vi.fn(async () => new Uint8Array([1, 2, 3, 4]).buffer),
  });
  return file;
}

function makePngFile(name = ""): File {
  const file = new File(["png-bytes"], name, { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", {
    value: vi.fn(async () => new Uint8Array([137, 80, 78, 71]).buffer),
  });
  return file;
}

function dispatchFileDragEvent(type: string, files: File[] = []): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: ["Files"], files, dropEffect: "none" },
  });
  window.dispatchEvent(event);
  return event;
}

let host: HTMLDivElement;
let root: Root;
let captured: GlobalIntakeContextValue | null = null;

function Probe() {
  captured = useGlobalIntake();
  return null;
}

beforeEach(() => {
  setupUploadIdentity();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  captured = null;
  uploadMock.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("global intake helpers", () => {
  it("extracts course uuid only from /opening/courses/<uuid>", () => {
    expect(extractCourseIdFromPath(`/opening/courses/${COURSE_ID}`)).toBe(COURSE_ID);
    expect(extractCourseIdFromPath(`/opening/courses/${COURSE_ID}/study`)).toBe(COURSE_ID);
    expect(extractCourseIdFromPath("/opening/today")).toBeNull();
    expect(extractCourseIdFromPath("/opening/courses/new")).toBeNull();
  });

  it("generates readable Chinese filename for unnamed pasted screenshot and leaves plain text empty", () => {
    const fixedDate = new Date(2026, 10, 26, 9, 5, 3);
    const unnamed = makePngFile("");
    const renamed = normalizePastedFile(unnamed, fixedDate);
    expect(renamed.name).toBe("粘贴截图-090503.png");
    expect(renamed.type).toBe("image/png");

    const named = makePdfFile("notes.pdf");
    expect(normalizePastedFile(named, fixedDate).name).toBe("notes.pdf");

    expect(
      extractClipboardFiles({
        items: [{ kind: "string", getAsFile: () => null }],
        files: [],
      } as unknown as DataTransfer),
    ).toEqual([]);
  });
});

describe("GlobalIntakeProvider interactions", () => {
  it("stays idle and hides progress capsule when nothing is active", async () => {
    await act(async () => {
      root.render(
        createElement(GlobalIntakeProvider, {
          api: {} as OpeningApi,
          pathname: "/opening/today",
          children: createElement(Probe),
        }),
      );
    });
    expect(host.querySelector('[data-global-intake-capsule="true"]')).toBeNull();
    expect(host.querySelector('[data-global-drop-overlay="true"]')).toBeNull();
  });

  it("handles global drop on non-course page: uploads to opening_sources only, shows exam warning, asks AI, and bootstraps new course idempotently", async () => {
    const examSource = makeSource(SOURCE_A_ID, "线性代数2025真题.pdf");
    const lectureSource = makeSource(SOURCE_B_ID, "线性代数第1讲.pdf");
    uploadMock.mockResolvedValueOnce(examSource).mockResolvedValueOnce(lectureSource);

    let createCourseCalls = 0;
    let attachCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const href = String(url);
      if (href.startsWith("/api/courses?includeArchived=true")) {
        return Response.json({ courses: [] });
      }
      if (href === "/api/courses" && init?.method === "POST") {
        createCourseCalls += 1;
        return Response.json({ course: { id: NEW_COURSE_ID } }, { status: 201 });
      }
      if (href === `/api/courses/${NEW_COURSE_ID}/assets`) {
        return Response.json({
          assets:
            attachCalls >= 1
              ? [{ assetType: "source", assetId: SOURCE_A_ID, purpose: "mock_exam" }]
              : [],
        });
      }
      return new Response("not found", { status: 404 });
    });

    const addMock = vi.fn(async (_courseId: string, sourceId: string) => {
      attachCalls += 1;
      // Fail the second file on first attempt to verify idempotent retry without duplicate course creation.
      if (sourceId === SOURCE_B_ID && attachCalls === 2) {
        throw new Error("临时网络中断");
      }
      return {
        id: "55555555-5555-4555-8555-555555555555",
        courseId: NEW_COURSE_ID,
        assetType: "source" as const,
        assetId: sourceId,
        purpose: sourceId === SOURCE_A_ID ? ("mock_exam" as const) : ("teaching" as const),
        updatedAt: "2026-11-26T00:00:00.123Z",
      };
    });

    const assistantEvents: unknown[] = [];
    const onAssistant = (event: Event) => assistantEvents.push((event as CustomEvent).detail);
    window.addEventListener(ASSISTANT_OPEN_EVENT, onAssistant);

    const courseChangedEvents: unknown[] = [];
    const onCourseChanged = (event: Event) => courseChangedEvents.push((event as CustomEvent).detail);
    window.addEventListener(COURSE_MATERIALS_CHANGED_EVENT, onCourseChanged);

    try {
      await act(async () => {
        root.render(
          createElement(GlobalIntakeProvider, {
            api: {} as OpeningApi,
            pathname: "/opening/today",
            fetcher,
            coursePurposeClient: {
              read: vi.fn(),
              add: addMock,
              update: vi.fn(),
            },
            children: createElement(Probe),
          }),
        );
      });

      // Drag enter shows full-screen glass overlay
      await act(async () => {
        dispatchFileDragEvent("dragenter");
      });
      expect(host.querySelector('[data-global-drop-overlay="true"]')).not.toBeNull();

      // Drop uploads to opening_sources only — never auto-attaches with null purpose
      await act(async () => {
        dispatchFileDragEvent("drop", [
          makePdfFile("线性代数2025真题.pdf"),
          makePdfFile("线性代数第1讲.pdf"),
        ]);
      });

      expect(uploadMock).toHaveBeenCalledTimes(2);
      expect(addMock).not.toHaveBeenCalled();

      // Classify modal is open with exam warning and auto-inferred course title
      const modal = host.querySelector('[data-global-intake-modal="true"]')!;
      expect(modal).not.toBeNull();
      expect(modal.textContent).toContain("真题建议隔离，不进入教学图");

      const titleInput = modal.querySelector<HTMLInputElement>('[aria-label="新课程名称"]')!;
      expect(titleInput.value).toBe("线性代数");

      // Clicking "直接问 AI" opens assistant drawer with source + version
      const askButton = Array.from(modal.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("直接问 AI"),
      )!;
      await act(async () => askButton.click());
      expect(assistantEvents).toContain(`/opening/assistant?source=${SOURCE_A_ID}&version=0`);

      // First confirm: creates course once, attaches A (mock_exam -> optional), fails on B
      const confirmButton = Array.from(modal.querySelectorAll<HTMLButtonElement>("footer button")).find((b) =>
        b.textContent?.includes("创建课程并归入"),
      )!;
      await act(async () => confirmButton.click());

      expect(createCourseCalls).toBe(1);
      expect(addMock).toHaveBeenCalledWith(NEW_COURSE_ID, SOURCE_A_ID, "optional", "mock_exam");
      expect(addMock).toHaveBeenCalledWith(NEW_COURSE_ID, SOURCE_B_ID, "core", "teaching");
      expect(host.querySelector('[data-global-intake-modal="true"]')).not.toBeNull();
      expect(captured?.pendingItems).toHaveLength(1);
      expect(captured?.pendingItems[0]?.source.id).toBe(SOURCE_B_ID);

      // Retry confirm: MUST NOT create a second course, only attaches remaining B
      const retryButton = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("重试未完成项"),
      )!;
      await act(async () => retryButton.click());

      expect(createCourseCalls).toBe(1);
      expect(captured?.pendingItems).toHaveLength(0);
      expect(host.querySelector('[data-global-intake-modal="true"]')).toBeNull();
      expect(courseChangedEvents.length).toBeGreaterThanOrEqual(2);
      expect(host.textContent).toContain("已归入课程");
    } finally {
      window.removeEventListener(ASSISTANT_OPEN_EVENT, onAssistant);
      window.removeEventListener(COURSE_MATERIALS_CHANGED_EVENT, onCourseChanged);
    }
  });

  it("routes files dropped on a course page to pendingForCourse and broadcasts course-materials-changed without opening batch modal", async () => {
    const saved = makeSource(SOURCE_A_ID, "第三章讲义.pdf", "queued");
    uploadMock.mockResolvedValueOnce(saved);

    const events: Array<{ courseId: string; sourceIds: string[] }> = [];
    const listener = (event: Event) => events.push((event as CustomEvent).detail);
    window.addEventListener(COURSE_MATERIALS_CHANGED_EVENT, listener);

    try {
      await act(async () => {
        root.render(
          createElement(GlobalIntakeProvider, {
            api: {} as OpeningApi,
            pathname: `/opening/courses/${COURSE_ID}`,
            children: createElement(Probe),
          }),
        );
      });

      await act(async () => {
        dispatchFileDragEvent("drop", [makePdfFile("第三章讲义.pdf")]);
      });

      expect(captured?.pendingForCourse(COURSE_ID)).toHaveLength(1);
      expect(captured?.pendingForCourse(COURSE_ID)[0]?.source.id).toBe(SOURCE_A_ID);
      expect(host.querySelector('[data-global-intake-modal="true"]')).toBeNull();
      expect(events).toEqual([{ courseId: COURSE_ID, sourceIds: [SOURCE_A_ID] }]);
      // Capsule shows parsing hint while parseState is queued
      expect(host.textContent).toContain("解析中·可先读");
    } finally {
      window.removeEventListener(COURSE_MATERIALS_CHANGED_EVENT, listener);
    }
  });

  it("intercepts global image paste but never intercepts plain text paste or when a dialog[open] is active", async () => {
    const saved = makeSource(SOURCE_A_ID, "粘贴截图-120000.png");
    uploadMock.mockResolvedValue(saved);

    await act(async () => {
      root.render(
        createElement(GlobalIntakeProvider, {
          api: {} as OpeningApi,
          pathname: "/opening/today",
          fetcher: vi.fn(async () => Response.json({ courses: [] })),
          children: createElement(Probe),
        }),
      );
    });

    // 1. Plain text paste is never intercepted
    const textPaste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(textPaste, "clipboardData", {
      value: { items: [{ kind: "string", getAsFile: () => null }], files: [] },
    });
    await act(async () => {
      window.dispatchEvent(textPaste);
    });
    expect(textPaste.defaultPrevented).toBe(false);
    expect(uploadMock).not.toHaveBeenCalled();

    // 2. Dialog open blocks global paste & drop
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    try {
      const blockedPaste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(blockedPaste, "clipboardData", {
        value: {
          items: [{ kind: "file", getAsFile: () => makePngFile("") }],
          files: [],
        },
      });
      await act(async () => {
        window.dispatchEvent(blockedPaste);
      });
      expect(blockedPaste.defaultPrevented).toBe(false);
      expect(uploadMock).not.toHaveBeenCalled();
    } finally {
      dialog.remove();
    }

    // 3. Screenshot paste without blocking dialog triggers upload with generated filename
    const imagePaste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(imagePaste, "clipboardData", {
      value: {
        items: [{ kind: "file", getAsFile: () => makePngFile("") }],
        files: [],
      },
    });
    await act(async () => {
      window.dispatchEvent(imagePaste);
    });
    expect(imagePaste.defaultPrevented).toBe(true);
    expect(uploadMock).toHaveBeenCalledTimes(1);
    const uploadedLocalFile = uploadMock.mock.calls[0]?.[0] as { name: string };
    expect(uploadedLocalFile.name).toMatch(/^粘贴截图-\d{6}\.png$/);
  });

  it("shows failed status in capsule and retries upload in place", async () => {
    uploadMock
      .mockResolvedValueOnce({ phase: "interrupted", keptLocal: true, message: "网络中断" })
      .mockResolvedValueOnce(makeSource(SOURCE_A_ID, "retry.pdf"));

    await act(async () => {
      root.render(
        createElement(GlobalIntakeProvider, {
          api: {} as OpeningApi,
          pathname: "/opening/today",
          fetcher: vi.fn(async () => Response.json({ courses: [] })),
          children: createElement(Probe),
        }),
      );
    });

    await act(async () => {
      dispatchFileDragEvent("drop", [makePdfFile("retry.pdf")]);
    });

    const capsule = host.querySelector('[data-global-intake-capsule="true"]')!;
    expect(capsule.textContent).toContain("上传未完成");

    const retryBtn = Array.from(capsule.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "重试",
    )!;
    await act(async () => retryBtn.click());

    expect(uploadMock).toHaveBeenCalledTimes(2);
    expect(captured?.pendingItems).toHaveLength(1);
  });
});
