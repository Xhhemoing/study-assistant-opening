import type { CourseLearningPreferencesUpdate } from "@aistudy/contracts";

export interface CourseSummary {
  workspaceId?: string;
  archivedAt?: string | null;
  learningPreferenceOverrides?: CourseLearningPreferencesUpdate;
  id: string;
  title: string;
  slug: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface CourseAsset {
  id: string;
  assetType: string;
  assetId: string;
  role: string;
  sortOrder: number;
  document?: { id: string; title: string; updatedAt: string };
  source?: { id: string; name: string };
}

export function normalizeCourseSlug(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

export function coursePath(id: string): string {
  return `/opening/courses/${encodeURIComponent(id)}`;
}
