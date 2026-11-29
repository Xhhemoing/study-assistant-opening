import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../../../../features/opening/library/library-view", () => ({ LibraryView: () => null }));
import OpeningLibraryPage from "./page";

type LibraryPageElement = ReactElement<{
  tab?: string;
  courseId?: string;
  hasMaterialFilter?: boolean;
}>;

const courseId = "9a445539-4069-40ea-a981-eeafc28b6553";

it("marks courseId and status query params as material filters while preserving explicit tab=notes", async () => {
  const byCourse = await OpeningLibraryPage({
    searchParams: Promise.resolve({ courseId }),
  }) as LibraryPageElement;
  expect(byCourse.props.tab).toBeUndefined();
  expect(byCourse.props.courseId).toBe(courseId);
  expect(byCourse.props.hasMaterialFilter).toBe(true);

  const explicitNotes = await OpeningLibraryPage({
    searchParams: Promise.resolve({ tab: "notes", courseId }),
  }) as LibraryPageElement;
  expect(explicitNotes.props.tab).toBe("notes");
  expect(explicitNotes.props.courseId).toBe(courseId);
  expect(explicitNotes.props.hasMaterialFilter).toBe(true);

  const plainLibrary = await OpeningLibraryPage({
    searchParams: Promise.resolve({}),
  }) as LibraryPageElement;
  expect(plainLibrary.props.tab).toBeUndefined();
  expect(plainLibrary.props.hasMaterialFilter).toBe(false);
});

it("redirects legacy tab=review directly to /opening/agent suggestions memory panel", async () => {
  await expect(OpeningLibraryPage({
    searchParams: Promise.resolve({ tab: "review", courseId }),
  })).rejects.toThrow(`REDIRECT:/opening/agent?tab=memory&courseId=${courseId}&panel=suggestions`);
});
