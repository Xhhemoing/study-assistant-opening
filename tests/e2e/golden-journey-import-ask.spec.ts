import {
  spanHintResponseSchema,
  spanLessonSnapshotSchema,
  spanProblemSchema,
} from "@aistudy/contracts";
import { expect, test } from "./fixtures";
import { loginOpeningOwner, seedOpeningOwner } from "./opening-auth";
import {
  advanceToIndependentSpanStep,
  closeHintDrawer,
  openHintDrawer,
  openSpanOutline,
  studySession,
} from "./opening-study-session";
import { createTeachingCourse, readTeachingEvidence } from "./opening-teaching-fixture";

const lessonEndpoint = "/api/opening/teaching/span/lesson";
const presentationEndpoint = "/api/opening/teaching/span/presentation";
const hintEndpoint = "/api/opening/teaching/span/hint";

test.describe("Golden Journey 1: ready material browsing to non-spoiler guided study", () => {
  test.beforeAll(async () => {
    await seedOpeningOwner();
  });

  test("ready material appears in library and course materials and opens cleanly", async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const context = await browser.newContext({ baseURL: origin, reducedMotion: "reduce" });
    const pageErrors: string[] = [];
    try {
      await loginOpeningOwner(context.request, origin);
      const course = await createTeachingCourse(context.request, origin);
      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));

      await page.goto("/opening/library?tab=materials");
      await expect(page.getByRole("tab", { name: "材料", exact: true })).toHaveAttribute(
        "aria-selected",
        "true",
      );

      const openSourceButton = page.getByRole("button", {
        name: "打开资料：span-e2e-ready.txt",
        exact: true,
      });
      await expect(openSourceButton).toBeVisible();
      const sourceRow = page.getByRole("article").filter({ has: openSourceButton }).first();
      await expect(sourceRow.getByText("可以用于提问", { exact: true })).toBeVisible();

      await openSourceButton.click();
      const readerDialog = page.getByRole("dialog", {
        name: "span-e2e-ready.txt",
        exact: true,
      });
      await expect(readerDialog).toBeVisible();
      await readerDialog.getByRole("button", { name: "工具", exact: true }).click();
      const extractedTab = readerDialog.getByRole("tab", {
        name: "提取文字 / OCR 核对",
        exact: true,
      });
      await expect(extractedTab).toBeVisible();
      if ((await extractedTab.getAttribute("aria-selected")) !== "true") {
        await extractedTab.click();
      }
      const readingText = readerDialog.locator('[data-study-reading-text="true"]');
      await expect(readingText).toBeVisible();
      await expect(readingText).toContainText(
        "E2E pre-parsed source: write alpha v + beta w = u and check every coordinate.",
      );

      await page.goto(`/opening/courses/${course.courseId}`);
      await expect(
        page.getByRole("heading", { name: "Span 完整流程验收", exact: true }),
      ).toBeVisible();
      await expect(page.getByText("1 份课程材料", { exact: true })).toBeVisible();

      const studyActions = page.getByRole("navigation", { name: "课程学习方式", exact: true });
      await expect(studyActions).toBeVisible();
      await expect(studyActions.getByRole("link", { name: "读材料", exact: true })).toBeVisible();
      await expect(studyActions.getByRole("link", { name: "写笔记", exact: true })).toBeVisible();
      const sections = page.getByRole("navigation", { name: "课程分区", exact: true });
      await sections.getByRole("link", { name: "章节路线", exact: true }).click();
      await expect(
        page.getByRole("link", { name: "span-e2e-ready.txt", exact: true }),
      ).toBeVisible();

      await sections.getByRole("link", { name: "记录与资料", exact: true }).click();
      await expect(page.getByRole("heading", { name: "课程材料 · 1", exact: true })).toBeVisible();
      const materialsSection = page.locator("#course-assets");
      await expect(materialsSection.getByText("span-e2e-ready.txt", { exact: true })).toBeVisible();
      await expect(materialsSection.getByText("可以用于提问", { exact: true })).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("span teaching unit enforces non-spoiler progressive hint ladder before submission", async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const context = await browser.newContext({ baseURL: origin, reducedMotion: "reduce" });
    const pageErrors: string[] = [];
    try {
      await loginOpeningOwner(context.request, origin);
      const course = await createTeachingCourse(context.request, origin);
      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));

      const createdResponse = page.waitForResponse(
        (response) => response.url().endsWith(lessonEndpoint) && response.request().method() === "POST",
      );
      const presentationResponse = page.waitForResponse(
        (response) =>
          response.url().endsWith(presentationEndpoint)
          && response.request().method() === "POST"
          && response.request().postDataJSON()?.kind === "worked"
          && response.request().postDataJSON()?.courseId === course.courseId
          && response.request().postDataJSON()?.sourceId === course.sourceId,
      );

      await page.goto(`/opening/courses/${course.courseId}/study/span`);

      const created = await createdResponse;
      expect(created.ok()).toBe(true);
      const lesson = spanLessonSnapshotSchema.parse(await created.json());

      const worked = await presentationResponse;
      expect(worked.status()).toBe(200);
      const presentation = spanProblemSchema.parse((await worked.json()).problem);

      await expect(page).toHaveURL(new RegExp(`lesson=${lesson.activityId}`));
      await expect(page.getByRole("group", { name: "本次学习意图", exact: true })).toBeVisible();
      await page.getByText("展开推导与向量图", { exact: true }).click();
      await page.getByRole("button", { name: "揭示如何建立方程", exact: true }).click();
      for (const [index, coordinate] of presentation.target.entries()) {
        await expect(
          page.getByText(
            `第${index + 1}坐标：${presentation.vectors[0][index]}α + ${presentation.vectors[1][index]}β = ${coordinate}`,
            { exact: true },
          ),
        ).toBeVisible();
      }

      const savedMoves: string[] = [];
      page.on("request", request => {
        if (request.method() === "PATCH" && new URL(request.url()).pathname === lessonEndpoint) savedMoves.push(request.postDataJSON().moveId);
      });
      const { attempt } = await advanceToIndependentSpanStep(page, lesson.sessionId);
      expect(savedMoves).toEqual(["self-faded", "self-independent"]);
      const outline = await openSpanOutline(page);
      await expect(
        outline.getByRole("button", { name: "3. 独立新题", exact: true }),
      ).toHaveAttribute("aria-current", "step");
      await page.getByLabel("选择学习单元", { exact: true }).click();

      const session = studySession(page);
      await expect(session).toBeVisible();
      const hintDrawer = await openHintDrawer(session, 0);

      for (const [index, label] of ["方向提示", "定义提醒", "第一步"].entries()) {
        const hintPromise = page.waitForResponse(
          (response) => response.url().endsWith(hintEndpoint) && response.request().method() === "POST",
        );
        await hintDrawer
          .getByRole("button", {
            name: `看第 ${index + 1} 步：${label}`,
            exact: true,
          })
          .click();
        const hintResult = await hintPromise;
        expect(hintResult.status()).toBe(200);
        const hint = spanHintResponseSchema.parse(await hintResult.json());
        expect(hint).toMatchObject({ attemptId: attempt.id, level: index + 1 });
        await expect(hintDrawer.getByText(`${index + 1}. ${label}`, { exact: true })).toBeVisible();
      }

      // Non-spoiler invariant: full worked solution stays locked until an answer is submitted.
      await expect(hintDrawer.locator(":scope > ol > li")).toHaveCount(3);
      await expect(
        hintDrawer.getByRole("button", { name: /完整示范/ }),
      ).toHaveCount(0);
      await expect(
        hintDrawer.getByText("先提交自己的答案，再看完整示范。", { exact: true }),
      ).toBeVisible();
      await closeHintDrawer(hintDrawer);
      await expect(
        session.getByRole("button", { name: "提示 · 已看 3", exact: true }),
      ).toBeVisible();
      const spoilerAttempt = await context.request.post(hintEndpoint, {
        headers: { origin },
        data: { attemptId: attempt.id, level: 4 },
      });
      expect(spoilerAttempt.status()).toBe(400);

      const evidence = await readTeachingEvidence(course, attempt.id);
      expect(evidence.observations).toHaveLength(0);
      expect(evidence.exposures).toHaveLength(3);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
