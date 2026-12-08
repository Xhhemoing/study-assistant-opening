// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TodayCourseList } from "./today-course-list";
import type { TodayCourse } from "./today-read";

const course: TodayCourse = { id: "11111111-1111-4111-8111-111111111111", title: "线性代数", archivedAt: null, targetDate: "2026-11-01", learningMode: "exam" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const menu = () => host.querySelector("details")!;

it("closes the more menu on an outside pointerdown and on Escape, but not on a click inside it", async () => {
  await act(async () => root.render(<TodayCourseList courses={[course]} />));
  menu().open = true;
  await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
  expect(menu().open).toBe(false);

  menu().open = true;
  await act(async () => { menu().querySelector("div")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
  expect(menu().open).toBe(true);

  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(menu().open).toBe(false);
  expect(document.activeElement).toBe(menu().querySelector("summary"));
});
