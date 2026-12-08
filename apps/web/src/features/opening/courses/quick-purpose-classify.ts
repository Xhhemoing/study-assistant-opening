import type { CourseSourcePurpose } from "./course-source-purpose-client";

export type ConfirmedCourseSourcePurpose = NonNullable<CourseSourcePurpose>;
export type MaterialRole = "core" | "optional" | "reference";

export type PurposeSuggestion = {
  suggested: ConfirmedCourseSourcePurpose;
  isExamLike: boolean;
  reason: string;
};

const MOCK_EXAM_PATTERN = /(?:真题|模拟卷?|试卷|考卷|押题|期中|期末|测验卷?|mock[_\s-]?exam|past[_\s-]?paper|exam[_\s-]?paper|midterm|final[_\s-]?exam)/i;
const PRACTICE_PATTERN = /(?:习题|练习|作业|题库|刷题|课后题|错题|homework|exercise|problem[_\s-]?set|worksheet|quiz|practice)/i;
const REFERENCE_PATTERN = /(?:参考|附录|大纲|syllabus|cheatsheet|cheat[_\s-]?sheet|formula[_\s-]?sheet|参考资料|延伸阅读)/i;

/**
 * Heuristic suggestion only — never auto-commits a membership without user confirmation.
 * Exam-like files highlight the isolated mock_exam option to prevent teaching-graph leakage.
 */
export function inferSourcePurposeSuggestion(filename: string): PurposeSuggestion {
  const normalized = filename.trim();
  if (MOCK_EXAM_PATTERN.test(normalized)) {
    return {
      suggested: "mock_exam",
      isExamLike: true,
      reason: "文件名像真题或模拟卷，默认建议隔离为模考材料，避免提前进入教学图。",
    };
  }
  if (PRACTICE_PATTERN.test(normalized)) {
    return {
      suggested: "practice",
      isExamLike: false,
      reason: "文件名像练习或习题，默认建议归为练习材料。",
    };
  }
  if (REFERENCE_PATTERN.test(normalized)) {
    return {
      suggested: "reference",
      isExamLike: false,
      reason: "文件名像大纲或参考资料，默认建议仅作引用。",
    };
  }
  return {
    suggested: "teaching",
    isExamLike: false,
    reason: "默认作为教材讲义，确认后进入课程知识图与学习路线。",
  };
}

/** Collapse the legacy two-field (role + purpose) prompt into one learner-facing choice. */
export function purposeToDefaultRole(purpose: ConfirmedCourseSourcePurpose): MaterialRole {
  if (purpose === "teaching") return "core";
  if (purpose === "reference") return "reference";
  return "optional";
}

export const QUICK_PURPOSE_PILLS: ReadonlyArray<{
  purpose: ConfirmedCourseSourcePurpose;
  label: string;
  shortLabel: string;
  hint: string;
}> = [
  { purpose: "teaching", label: "教材·入图", shortLabel: "教材", hint: "用于教学与知识图整理" },
  { purpose: "practice", label: "练习", shortLabel: "练习", hint: "用于巩固练习，不自动当教材" },
  { purpose: "mock_exam", label: "真题·隔离", shortLabel: "真题隔离", hint: "考前模考专用，隔离教学图" },
  { purpose: "reference", label: "参考", shortLabel: "参考", hint: "仅作引用参考" },
] as const;

export type CourseBootstrapItem = {
  sourceId: string;
  name: string;
  purpose: ConfirmedCourseSourcePurpose;
  attached: boolean;
  error?: string;
};

export type CourseBootstrapDraft = {
  draftId: string;
  mode: "existing" | "new";
  courseId: string | null;
  courseTitle: string;
  courseSlug: string;
  items: CourseBootstrapItem[];
  updatedAt: string;
};

const BOOTSTRAP_STORAGE_KEY = "aistudy.course-bootstrap-draft.v1";

export function readCourseBootstrapDraft(): CourseBootstrapDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(BOOTSTRAP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CourseBootstrapDraft> | null;
    if (!parsed || typeof parsed.draftId !== "string" || !Array.isArray(parsed.items)) return null;
    return parsed as CourseBootstrapDraft;
  } catch {
    return null;
  }
}

export function saveCourseBootstrapDraft(draft: CourseBootstrapDraft | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!draft) window.sessionStorage.removeItem(BOOTSTRAP_STORAGE_KEY);
    else window.sessionStorage.setItem(BOOTSTRAP_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    /* sessionStorage is optional */
  }
}

export function inferCourseTitleFromFiles(filenames: readonly string[]): string {
  const first = filenames.find((name) => name.trim().length > 0)?.trim();
  if (!first) return "新课程";
  const withoutExt = first.replace(/\.[^.]+$/, "");
  const cleaned = withoutExt
    .replace(/[-_\s]*(?:第?[0-9一二三四五六七八九十]+[章节讲课次]|lecture\s*\d+|ch(?:apter)?\s*\d+|真题|模拟卷?|习题|讲义|课件|复习|20\d{2}).*$/i, "")
    .trim();
  return (cleaned || withoutExt).slice(0, 60) || "新课程";
}

export type CourseBootstrapRunnerDeps = {
  createCourse: (input: { title: string; slug: string; description: string }) => Promise<{ id: string }>;
  findCourseBySlug?: (slug: string) => Promise<{ id: string } | null>;
  attachSource: (courseId: string, sourceId: string, role: MaterialRole, purpose: ConfirmedCourseSourcePurpose) => Promise<void>;
  listCourseSourceIds?: (courseId: string) => Promise<ReadonlyArray<{ assetId: string; purpose: CourseSourcePurpose }>>;
};

export type CourseBootstrapOutcome = {
  courseId: string | null;
  draft: CourseBootstrapDraft;
  succeededIds: string[];
  failedItems: Array<{ sourceId: string; name: string; message: string }>;
  courseError?: string;
};

/**
 * Idempotent client orchestrator for one-click course bootstrap / batch attach:
 * 1. Persists draft (slug + per-file explicit purpose) BEFORE network calls.
 * 2. On uncertain create response, reconciles by slug if provided instead of creating duplicates.
 * 3. Persists resolved courseId immediately so retries only resume unattached items.
 */
export async function executeCourseBootstrap(
  initialDraft: CourseBootstrapDraft,
  deps: CourseBootstrapRunnerDeps,
): Promise<CourseBootstrapOutcome> {
  let draft: CourseBootstrapDraft = {
    ...initialDraft,
    items: initialDraft.items.map((item) => ({ ...item, error: undefined })),
    updatedAt: new Date().toISOString(),
  };
  saveCourseBootstrapDraft(draft);

  let courseId = draft.courseId;
  if (!courseId && draft.mode === "new") {
    try {
      const created = await deps.createCourse({
        title: draft.courseTitle.trim() || "新课程",
        slug: draft.courseSlug,
        description: "",
      });
      courseId = created.id;
    } catch (reason) {
      if (deps.findCourseBySlug) {
        const existing = await deps.findCourseBySlug(draft.courseSlug).catch(() => null);
        if (existing) courseId = existing.id;
      }
      if (!courseId) {
        const message = reason instanceof Error && reason.message ? reason.message : "课程创建结果尚未确认，请核对课程列表后再续办。";
        return {
          courseId: null,
          draft,
          succeededIds: [],
          failedItems: draft.items.filter((i) => !i.attached).map((i) => ({ sourceId: i.sourceId, name: i.name, message })),
          courseError: message,
        };
      }
    }
    draft = { ...draft, courseId, updatedAt: new Date().toISOString() };
    saveCourseBootstrapDraft(draft);
  }

  if (!courseId) {
    return {
      courseId: null,
      draft,
      succeededIds: [],
      failedItems: draft.items.map((i) => ({ sourceId: i.sourceId, name: i.name, message: "请先选择或创建目标课程。" })),
      courseError: "请先选择或创建目标课程。",
    };
  }

  // Reconcile already-attached items on retry so refreshes never duplicate work or overwrite purpose conflicts.
  const existingPurposeBySource = new Map<string, CourseSourcePurpose>();
  if (deps.listCourseSourceIds) {
    const existingAssets = await deps.listCourseSourceIds(courseId).catch(() => null);
    if (existingAssets) {
      for (const row of existingAssets) existingPurposeBySource.set(row.assetId, row.purpose);
    }
  }

  const succeededIds: string[] = [];
  const failedItems: Array<{ sourceId: string; name: string; message: string }> = [];
  const nextItems = draft.items.map((item) => ({ ...item }));

  for (const item of nextItems) {
    if (item.attached) {
      succeededIds.push(item.sourceId);
      continue;
    }
    if (existingPurposeBySource.has(item.sourceId)) {
      const existingPurpose = existingPurposeBySource.get(item.sourceId) ?? null;
      if (existingPurpose === item.purpose) {
        item.attached = true;
        succeededIds.push(item.sourceId);
        continue;
      }
      const conflictMsg = "该资料已在课程中且用途不同，请确认是否保留原用途或手动更改。";
      item.error = conflictMsg;
      failedItems.push({ sourceId: item.sourceId, name: item.name, message: conflictMsg });
      continue;
    }
    try {
      await deps.attachSource(courseId, item.sourceId, purposeToDefaultRole(item.purpose), item.purpose);
      item.attached = true;
      succeededIds.push(item.sourceId);
    } catch (reason) {
      const message = reason instanceof Error && reason.message ? reason.message : "归入课程未完成，请重试续办；无需重新上传。";
      item.error = message;
      failedItems.push({ sourceId: item.sourceId, name: item.name, message });
    }
    draft = { ...draft, courseId, items: nextItems.map((entry) => ({ ...entry })), updatedAt: new Date().toISOString() };
    saveCourseBootstrapDraft(draft);
  }

  draft = { ...draft, courseId, items: nextItems.map((entry) => ({ ...entry })), updatedAt: new Date().toISOString() };
  if (failedItems.length === 0) {
    saveCourseBootstrapDraft(null);
  } else {
    saveCourseBootstrapDraft(draft);
  }
  return { courseId, draft, succeededIds, failedItems };
}
