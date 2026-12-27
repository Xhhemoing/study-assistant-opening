/** The retired /library URL is handled by middleware before the editor mounts. */
export const DEFAULT_LIBRARY_BASE_PATH = "/opening/library";
export type LibraryBasePath = typeof DEFAULT_LIBRARY_BASE_PATH;

export function libraryNotePath(basePath: LibraryBasePath, documentId: string): string {
  return `${basePath}/${encodeURIComponent(documentId)}`;
}

export function libraryNewNotePath(basePath: LibraryBasePath, courseId?: string | null): string {
  return `${basePath}/new${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ""}`;
}
