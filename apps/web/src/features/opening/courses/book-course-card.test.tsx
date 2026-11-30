// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseSummary } from "./course-model";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>{children}</a>
  ),
}));

import { BookCourseCard } from "./book-course-card";

const activeCourse: CourseSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "线性代数基础",
  slug: "linear-algebra",
  description: "矩阵、向量空间与特征值核心脉络",
  createdAt: "2026-10-15T00:00:00.000Z",
  updatedAt: "2026-11-20T00:00:00.000Z",
};

const archivedCourse: CourseSummary = {
  ...activeCourse,
  id: "22222222-2222-4222-8222-222222222222",
  title: "概率论导引",
  slug: "probability",
  description: "",
  archivedAt: "2026-11-18T00:00:00.000Z",
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("BookCourseCard", () => {
  it("renders hardcover book primitives, links, progress, status, and zero inline styles in grid layout", async () => {
    await act(async () => {
      root.render(
        <ul aria-label="课程列表">
          <BookCourseCard
            course={activeCourse}
            href={`/opening/courses/${activeCourse.id}`}
            initial="线"
            hue="blue"
            updatedLabel="2026-11-20"
            emptyDescriptionLabel="暂无简介"
            archivedLabel="已归档 · 可随时恢复"
            progressLabel="3/8 节"
            sprintHref={`/opening/sprint?courseId=${activeCourse.id}`}
            sprintLabel="考前冲刺"
            layout="grid"
          />
          <BookCourseCard
            course={archivedCourse}
            href={`/opening/courses/${archivedCourse.id}`}
            initial="概"
            hue="amber"
            updatedLabel="2026-11-18"
            emptyDescriptionLabel="暂无简介"
            archivedLabel="已归档 · 可随时恢复"
            layout="grid"
          />
        </ul>,
      );
    });

    const activeCard = host.querySelector(`[data-book-course-card="${activeCourse.id}"]`)!;
    expect(activeCard.getAttribute("data-card-layout")).toBe("grid");
    expect(activeCard.className).toContain("book-card");
    expect(activeCard.querySelector(".book-cover")).not.toBeNull();
    expect(activeCard.querySelectorAll(".book-leaf")).toHaveLength(3);
    expect(activeCard.querySelector(".book-shadow-rest")).not.toBeNull();
    expect(activeCard.querySelector(".book-shadow-open")).not.toBeNull();

    const courseLink = activeCard.querySelector<HTMLAnchorElement>(`a[href="/opening/courses/${activeCourse.id}"]`);
    expect(courseLink).not.toBeNull();
    expect(courseLink?.textContent).toContain("线性代数基础");
    expect(courseLink?.textContent).toContain("3/8 节");
    expect(courseLink?.textContent).toContain("2026-11-20");

    const sprintLink = activeCard.querySelector<HTMLAnchorElement>(`a[href="/opening/sprint?courseId=${activeCourse.id}"]`);
    expect(sprintLink?.textContent).toBe("考前冲刺");
    expect(sprintLink?.parentElement?.closest("a")).toBeNull();

    const archivedCard = host.querySelector(`[data-book-course-card="${archivedCourse.id}"]`)!;
    expect(archivedCard.textContent).toContain("已归档 · 可随时恢复");
    expect(archivedCard.textContent).toContain("暂无简介");
    expect(archivedCard.querySelector('a[href^="/opening/sprint"]')).toBeNull();

    // Zero inline style props anywhere inside rendered book cards.
    expect(host.querySelectorAll("[style]")).toHaveLength(0);

    // Never surfaces dwell/stay duration telemetry on course cards.
    const text = host.textContent ?? "";
    expect(text).not.toMatch(/停留|时长|分钟|小时|dwell|duration/i);
  });

  it("renders list layout with links, archived status, progress, and zero inline styles", async () => {
    await act(async () => {
      root.render(
        <ul aria-label="课程列表">
          <BookCourseCard
            course={activeCourse}
            href={`/opening/courses/${activeCourse.id}`}
            initial="线"
            hue="green"
            updatedLabel="2026-11-20"
            emptyDescriptionLabel="暂无简介"
            archivedLabel="已归档 · 可随时恢复"
            progressLabel="已完成 4 节"
            sprintHref={`/opening/sprint?courseId=${activeCourse.id}`}
            sprintLabel="考前冲刺"
            layout="list"
          />
        </ul>,
      );
    });

    const card = host.querySelector(`[data-book-course-card="${activeCourse.id}"]`)!;
    expect(card.getAttribute("data-card-layout")).toBe("list");
    expect(card.querySelector(`a[href="/opening/courses/${activeCourse.id}"]`)).not.toBeNull();
    expect(card.querySelector(`a[href="/opening/sprint?courseId=${activeCourse.id}"]`)).not.toBeNull();
    expect(card.querySelector('[data-course-progress="true"]')?.textContent).toBe("已完成 4 节");
    expect(host.querySelectorAll("[style]")).toHaveLength(0);
    expect(host.textContent ?? "").not.toMatch(/停留|时长|分钟|小时|dwell|duration/i);
  });

  it("passes axe-core accessibility checks with zero violations in both grid and list layouts", async () => {
    await act(async () => {
      root.render(
        <main>
          <h1>课程</h1>
          <ul aria-label="卡片课程列表">
            <BookCourseCard
              course={activeCourse}
              href={`/opening/courses/${activeCourse.id}`}
              initial="线"
              hue="blue"
              updatedLabel="2026-11-20"
              emptyDescriptionLabel="暂无简介"
              archivedLabel="已归档 · 可随时恢复"
              progressLabel="3/8 节"
              sprintHref={`/opening/sprint?courseId=${activeCourse.id}`}
              sprintLabel="考前冲刺"
              layout="grid"
            />
            <BookCourseCard
              course={archivedCourse}
              href={`/opening/courses/${archivedCourse.id}`}
              initial="概"
              hue="amber"
              updatedLabel="2026-11-18"
              emptyDescriptionLabel="暂无简介"
              archivedLabel="已归档 · 可随时恢复"
              layout="grid"
            />
          </ul>
          <ul aria-label="列表课程列表">
            <BookCourseCard
              course={activeCourse}
              href={`/opening/courses/${activeCourse.id}`}
              initial="线"
              hue="green"
              updatedLabel="2026-11-20"
              emptyDescriptionLabel="暂无简介"
              archivedLabel="已归档 · 可随时恢复"
              progressLabel="3/8 节"
              sprintHref={`/opening/sprint?courseId=${activeCourse.id}`}
              sprintLabel="考前冲刺"
              layout="list"
            />
          </ul>
        </main>,
      );
    });

    // jsdom lacks a CSS layout/canvas engine for color-contrast; verify all structural & ARIA rules cleanly.
    const results = await axe.run(host, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
