import { describe, expect, it, vi } from "vitest";
import {
  executeCourseBootstrap,
  inferCourseTitleFromFiles,
  inferSourcePurposeSuggestion,
  purposeToDefaultRole,
  type CourseBootstrapDraft,
} from "./quick-purpose-classify";

const courseId = "11111111-1111-4111-8111-111111111111";
const sourceA = "22222222-2222-4222-8222-222222222222";
const sourceB = "33333333-3333-4333-8333-333333333333";

function draft(overrides: Partial<CourseBootstrapDraft> = {}): CourseBootstrapDraft {
  return {
    draftId: "draft-1",
    mode: "new",
    courseId: null,
    courseTitle: "高等数学",
    courseSlug: "materials-gao-deng-shu-xue",
    items: [
      { sourceId: sourceA, name: "讲义.pdf", purpose: "teaching", attached: false },
      { sourceId: sourceB, name: "练习题.pdf", purpose: "practice", attached: false },
    ],
    updatedAt: "2026-11-26T12:00:00.000Z",
    ...overrides,
  };
}

describe("quick course purpose classification", () => {
  it.each([
    ["2024 真题.pdf", "mock_exam", true],
    ["高数模拟卷.pdf", "mock_exam", true],
    ["期中试题练习.pdf", "mock_exam", true],
    ["期末考试.pdf", "mock_exam", true],
    ["课后习题.pdf", "practice", false],
    ["homework worksheet.pdf", "practice", false],
    ["课程大纲.pdf", "reference", false],
    ["参考资料.pdf", "reference", false],
    ["线性代数讲义.pdf", "teaching", false],
  ] as const)("suggests %s as %s", (filename, suggested, isExamLike) => {
    expect(inferSourcePurposeSuggestion(filename)).toMatchObject({ suggested, isExamLike });
  });

  it.each([
    ["teaching", "core"],
    ["practice", "optional"],
    ["mock_exam", "optional"],
    ["reference", "reference"],
  ] as const)("maps %s purpose to the legacy %s role", (purpose, role) => {
    expect(purposeToDefaultRole(purpose)).toBe(role);
  });

  it("derives a readable course title from the first useful filename", () => {
    expect(inferCourseTitleFromFiles(["  ", "高等数学 第1章 讲义.pdf", "其他.pdf"])).toBe("高等数学");
    expect(inferCourseTitleFromFiles(["   ", ""])).toBe("新课程");
  });

  it("creates a new course and attaches sources with purpose-derived roles", async () => {
    const createCourse = vi.fn(async () => ({ id: courseId }));
    const attachSource = vi.fn(async () => {});
    const result = await executeCourseBootstrap(draft(), { createCourse, attachSource });

    expect(createCourse).toHaveBeenCalledWith({ title: "高等数学", slug: "materials-gao-deng-shu-xue", description: "" });
    expect(attachSource.mock.calls).toEqual([
      [courseId, sourceA, "core", "teaching"],
      [courseId, sourceB, "optional", "practice"],
    ]);
    expect(result).toMatchObject({ courseId, succeededIds: [sourceA, sourceB], failedItems: [] });
  });

  it("recovers an uncertain create by finding the course with the same slug", async () => {
    const createCourse = vi.fn(async () => { throw new Error("response lost"); });
    const findCourseBySlug = vi.fn(async () => ({ id: courseId }));
    const attachSource = vi.fn(async () => {});
    const result = await executeCourseBootstrap(draft(), { createCourse, findCourseBySlug, attachSource });

    expect(findCourseBySlug).toHaveBeenCalledWith("materials-gao-deng-shu-xue");
    expect(attachSource).toHaveBeenCalledTimes(2);
    expect(result.courseId).toBe(courseId);
    expect(result.draft.courseId).toBe(courseId);
  });

  it("retains the resolved course id and completed items after a partial attach failure", async () => {
    let failedOnce = false;
    const createCourse = vi.fn(async () => ({ id: courseId }));
    const attachSource = vi.fn(async (_courseId: string, sourceId: string) => {
      if (sourceId === sourceB && !failedOnce) {
        failedOnce = true;
        throw new Error("temporary failure");
      }
    });
    const first = await executeCourseBootstrap(draft(), { createCourse, attachSource });

    expect(first.courseId).toBe(courseId);
    expect(first.draft.items.map(item => item.attached)).toEqual([true, false]);
    expect(first.failedItems).toMatchObject([{ sourceId: sourceB, message: "temporary failure" }]);

    const resumed = await executeCourseBootstrap(first.draft, {
      createCourse,
      attachSource,
      listCourseSourceIds: async () => [{ assetId: sourceA, purpose: "teaching" }],
    });
    expect(createCourse).toHaveBeenCalledTimes(1);
    expect(attachSource.mock.calls.map(call => call[1])).toEqual([sourceA, sourceB, sourceB]);
    expect(resumed.succeededIds).toEqual([sourceA, sourceB]);
    expect(resumed.failedItems).toEqual([]);
  });

  it("leaves the files pending if a lost create response cannot be reconciled", async () => {
    const attachSource = vi.fn(async () => {});
    const result = await executeCourseBootstrap(draft(), {
      createCourse: async () => { throw new Error("response lost"); },
      findCourseBySlug: async () => null,
      attachSource,
    });

    expect(attachSource).not.toHaveBeenCalled();
    expect(result).toMatchObject({ courseId: null, succeededIds: [], courseError: "response lost" });
    expect(result.failedItems.map(item => item.sourceId)).toEqual([sourceA, sourceB]);
  });

  it("does not attach sources already linked with the requested purpose", async () => {
    const attachSource = vi.fn(async () => {});
    const result = await executeCourseBootstrap(draft({
      mode: "existing",
      courseId,
      items: [{ sourceId: sourceA, name: "讲义.pdf", purpose: "teaching", attached: false }],
    }), {
      createCourse: vi.fn(async () => ({ id: courseId })),
      attachSource,
      listCourseSourceIds: async () => [{ assetId: sourceA, purpose: "teaching" }],
    });

    expect(attachSource).not.toHaveBeenCalled();
    expect(result.succeededIds).toEqual([sourceA]);
    expect(result.failedItems).toEqual([]);
  });

  it.each([null, "mock_exam"] as const)("reports an existing %s purpose conflict without overwriting the membership", async purpose => {
    const attachSource = vi.fn(async () => {});
    const result = await executeCourseBootstrap(draft({
      mode: "existing",
      courseId,
      items: [{ sourceId: sourceA, name: "讲义.pdf", purpose: "teaching", attached: false }],
    }), {
      createCourse: vi.fn(async () => ({ id: courseId })),
      attachSource,
      listCourseSourceIds: async () => [{ assetId: sourceA, purpose }],
    });

    expect(attachSource).not.toHaveBeenCalled();
    expect(result.failedItems).toMatchObject([{ sourceId: sourceA, message: "该资料已在课程中且用途不同，请确认是否保留原用途或手动更改。" }]);
  });
});
