// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { ASSISTANT_OPEN_EVENT } from "../assistant/assistant-entry";
import { GlobalIntakeProvider } from "../inbox/global-intake-provider";
import { setupUploadIdentity } from "../inbox/upload-identity-test-fixture";
import { CourseSourcePurposeError } from "./course-source-purpose-client";
import { CourseInlineIntakeBar } from "./course-inline-intake-bar";

const uploadMock = vi.hoisted(() => vi.fn());
vi.mock("../inbox/upload-client", async (original) => {
  const actual = await original<typeof import("../inbox/upload-client")>();
  return {
    ...actual,
    createUploadClient: () => ({ uploadFile: uploadMock }),
  };
});

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const SOURCE_EXAM_ID = "22222222-2222-4222-8222-222222222222";
const SOURCE_NOTE_ID = "33333333-3333-4333-8333-333333333333";

function makeSource(id: string, name: string): SourceRecord {
  return {
    id,
    name,
    workspaceId: COURSE_ID,
    mime: "application/pdf",
    bytes: 64,
    sha256: "b".repeat(64),
    version: 1,
    uploadState: "uploaded",
    parseState: "ready",
    error: null,
    createdAt: "2026-11-26T00:00:00.000Z",
  };
}

function makePdfFile(name: string): File {
  const file = new File(["pdf-data"], name, { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", {
    value: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer),
  });
  return file;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setupUploadIdentity();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  uploadMock.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("CourseInlineIntakeBar", () => {
  it("drops files inline without bubbling to window, shows single-row pills with exam warning, and commits on pill click", async () => {
    const examSource = makeSource(SOURCE_EXAM_ID, "高数期末真题.pdf");
    uploadMock.mockResolvedValueOnce(examSource);

    const windowDropSpy = vi.fn();
    window.addEventListener("drop", windowDropSpy);

    const addMock = vi.fn(async () => ({
      id: "44444444-4444-4444-8444-444444444444",
      courseId: COURSE_ID,
      assetType: "source" as const,
      assetId: SOURCE_EXAM_ID,
      purpose: "mock_exam" as const,
      updatedAt: "2026-11-26T00:00:00.123Z",
    }));
    const onAttached = vi.fn();

    const assistantEvents: unknown[] = [];
    const onAssistant = (event: Event) => assistantEvents.push((event as CustomEvent).detail);
    window.addEventListener(ASSISTANT_OPEN_EVENT, onAssistant);

    try {
      await act(async () => {
        root.render(
          createElement(CourseInlineIntakeBar, {
            courseId: COURSE_ID,
            api: {} as OpeningApi,
            purposeClient: { read: vi.fn(), add: addMock, update: vi.fn() },
            onAttached,
          }),
        );
      });

      const section = host.querySelector('section[aria-label="课程原地上传与快速定性"]')!;
      const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvent, "dataTransfer", {
        value: { types: ["Files"], files: [makePdfFile("高数期末真题.pdf")] },
      });
      await act(async () => {
        section.dispatchEvent(dropEvent);
      });

      // Local drop stops propagation so global window overlay doesn't double-upload
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(windowDropSpy).not.toHaveBeenCalled();
      expect(uploadMock).toHaveBeenCalledTimes(1);
      // Never auto-attaches before user picks a purpose pill
      expect(addMock).not.toHaveBeenCalled();

      // Shows exam warning and pre-highlights 真题·隔离
      expect(host.textContent).toContain("高数期末真题.pdf");
      expect(host.textContent).toContain("真题建议隔离，不进入教学图");
      const mockExamPill = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "真题·隔离",
      )!;
      expect(mockExamPill.getAttribute("data-suggested")).toBe("true");

      // Immediate "阅读" link and "问 AI" button are available
      const readLink = host.querySelector<HTMLAnchorElement>("a");
      expect(readLink?.getAttribute("href")).toContain(`/opening/library?tab=materials&source=${SOURCE_EXAM_ID}&version=1`);
      const askButton = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("问 AI"),
      )!;
      await act(async () => askButton.click());
      expect(assistantEvents).toContain(
        `/opening/assistant?source=${SOURCE_EXAM_ID}&version=1&courseId=${COURSE_ID}`,
      );

      // Clicking pill calls add(courseId, sourceId, purposeToDefaultRole("mock_exam"), "mock_exam")
      await act(async () => mockExamPill.click());
      expect(addMock).toHaveBeenCalledWith(COURSE_ID, SOURCE_EXAM_ID, "optional", "mock_exam");
      expect(onAttached).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[aria-label="待定性课程资料"]')).toBeNull();
    } finally {
      window.removeEventListener("drop", windowDropSpy);
      window.removeEventListener(ASSISTANT_OPEN_EVENT, onAssistant);
    }
  });

  it("keeps purpose pills available for retry without re-uploading when attach fails", async () => {
    const noteSource = makeSource(SOURCE_NOTE_ID, "第一章讲义.pdf");
    uploadMock.mockResolvedValueOnce(noteSource);

    const addMock = vi
      .fn()
      .mockRejectedValueOnce(new CourseSourcePurposeError(500, "REQUEST_FAILED"))
      .mockResolvedValueOnce({
        id: "55555555-5555-4555-8555-555555555555",
        courseId: COURSE_ID,
        assetType: "source" as const,
        assetId: SOURCE_NOTE_ID,
        purpose: "teaching" as const,
        updatedAt: "2026-11-26T00:00:00.123Z",
      });
    const onAttached = vi.fn();

    await act(async () => {
      root.render(
        createElement(CourseInlineIntakeBar, {
          courseId: COURSE_ID,
          api: {} as OpeningApi,
          purposeClient: { read: vi.fn(), add: addMock, update: vi.fn() },
          onAttached,
        }),
      );
    });

    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [makePdfFile("第一章讲义.pdf")], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const teachingPill = () =>
      Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "教材·入图")!;

    await act(async () => teachingPill().click());
    expect(onAttached).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("用途操作未完成");
    // Row remains visible for immediate retry without re-uploading
    expect(teachingPill()).toBeDefined();

    await act(async () => teachingPill().click());
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(addMock).toHaveBeenCalledTimes(2);
    expect(addMock).toHaveBeenLastCalledWith(COURSE_ID, SOURCE_NOTE_ID, "core", "teaching");
    expect(onAttached).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[aria-label="待定性课程资料"]')).toBeNull();
  });

  it("displays files dropped globally onto this course route inside the unified inline bar and clears them on attach", async () => {
    const saved = makeSource(SOURCE_NOTE_ID, "全局拖入讲义.pdf");
    uploadMock.mockResolvedValueOnce(saved);

    const addMock = vi.fn(async () => ({
      id: "66666666-6666-4666-8666-666666666666",
      courseId: COURSE_ID,
      assetType: "source" as const,
      assetId: SOURCE_NOTE_ID,
      purpose: "practice" as const,
      updatedAt: "2026-11-26T00:00:00.123Z",
    }));
    const onAttached = vi.fn();

    await act(async () => {
      root.render(
        createElement(GlobalIntakeProvider, {
          api: {} as OpeningApi,
          pathname: `/opening/courses/${COURSE_ID}`,
          children: createElement(CourseInlineIntakeBar, {
            courseId: COURSE_ID,
            api: {} as OpeningApi,
            purposeClient: { read: vi.fn(), add: addMock, update: vi.fn() },
            onAttached,
          }),
        }),
      );
    });

    // Drop on window (global intake) while on course page
    const globalDrop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(globalDrop, "dataTransfer", {
      value: { types: ["Files"], files: [makePdfFile("全局拖入讲义.pdf")] },
    });
    await act(async () => {
      window.dispatchEvent(globalDrop);
    });

    // Appears once inside the unified bar
    const rows = host.querySelectorAll('[aria-label="待定性课程资料"] > li');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("全局拖入讲义.pdf");

    const practicePill = Array.from(rows[0]!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "练习",
    )!;
    await act(async () => practicePill.click());

    expect(addMock).toHaveBeenCalledWith(COURSE_ID, SOURCE_NOTE_ID, "optional", "practice");
    expect(onAttached).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[aria-label="待定性课程资料"]')).toBeNull();
  });
});
