import { describe, expect, it } from "vitest";
import { DEFAULT_LIBRARY_BASE_PATH, libraryNewNotePath, libraryNotePath } from "./library-paths";

describe("library note paths", () => {
  it("keeps notes inside the Opening shell when given the Opening base", () => {
    expect(libraryNotePath("/opening/library", "doc-1")).toBe("/opening/library/doc-1");
    expect(libraryNewNotePath("/opening/library")).toBe("/opening/library/new");
  });

  it("uses the same shell by default and encodes note and course ids", () => {
    expect(libraryNotePath(DEFAULT_LIBRARY_BASE_PATH, "a/b c")).toBe("/opening/library/a%2Fb%20c");
    expect(libraryNewNotePath(DEFAULT_LIBRARY_BASE_PATH, "a/b")).toBe("/opening/library/new?courseId=a%2Fb");
  });
});
