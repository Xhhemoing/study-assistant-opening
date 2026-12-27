import { randomUUID } from "node:crypto";
import {
  createCardResponseSchema,
  learningGoalSchema,
  learningLifecycleResultSchema,
} from "@aistudy/contracts";
import { z } from "zod";
import { expect, test } from "./fixtures";
import { loginOpeningOwner, seedOpeningOwner } from "./opening-auth";

const stagingSummarySchema = z.object({
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeZone: z.string().min(1),
  discipline: z.enum(["stem", "non_stem"]),
  stagingCount: z.number().int().nonnegative(),
  dueBacklogCount: z.number().int().nonnegative(),
  admittedTodayCount: z.number().int().nonnegative(),
  dailyNewCap: z.number().int().nonnegative(),
  remainingDailyAllowance: z.number().int().nonnegative(),
  canAdmitNewCards: z.boolean(),
  blockedReason: z.enum(["due_backlog_must_clear_first", "daily_new_cap_reached"]).nullable(),
});

const admitStagingResultSchema = z.object({
  admittedCardIds: z.array(z.string().uuid()),
  admittedCount: z.number().int().nonnegative(),
  replayed: z.boolean(),
  summary: stagingSummarySchema,
});

test.describe("Golden Journey 2: card staging inbox budget and course sprint lifecycle", () => {
  test.beforeAll(async () => {
    await seedOpeningOwner();
  });

  test("staging inbox gates admission on due backlog then admits staged cards within daily cap", async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const context = await browser.newContext({ baseURL: origin, reducedMotion: "reduce" });
    const pageErrors: string[] = [];
    try {
      await loginOpeningOwner(context.request, origin);

      const dueCardRes = await context.request.post("/api/cards", {
        headers: { origin },
        data: {
          front: "特征值定义是什么？",
          back: "非零向量 v 满足 Av = λv 时，λ 为特征值。",
          reviewKind: "concept",
          tags: ["review:concept"],
        },
      });
      expect(dueCardRes.status()).toBe(201);
      const dueCard = createCardResponseSchema.parse(await dueCardRes.json()).card;

      for (const [index, front] of [
        "暂存卡片 1：什么是线性无关？",
        "暂存卡片 2：什么是正交投影？",
      ].entries()) {
        const stagedRes = await context.request.post("/api/cards", {
          headers: { origin },
          data: {
            front,
            back: `确定性暂存卡片答案 ${index + 1}`,
            reviewKind: "concept",
            tags: ["review:concept"],
            stageInInbox: true,
            discipline: "stem",
          },
        });
        expect(stagedRes.status()).toBe(201);
      }

      const blockedSummaryRes = await context.request.get("/api/cards");
      expect(blockedSummaryRes.status()).toBe(200);
      const blockedSummary = stagingSummarySchema.parse(await blockedSummaryRes.json());
      expect(blockedSummary).toMatchObject({
        stagingCount: 2,
        dueBacklogCount: 1,
        canAdmitNewCards: false,
        blockedReason: "due_backlog_must_clear_first",
      });

      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.goto("/opening/review");

      await expect(page.getByRole("heading", { name: "复习", exact: true })).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "记忆卡片 · 1 张待复习", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "暂存新卡箱 · 2 张待加入", exact: true }),
      ).toBeVisible();
      await expect(page.getByText(/当前还有 1 张到期卡片待复习/)).toBeVisible();
      await expect(
        page.getByRole("button", { name: "纳新今日卡片", exact: true }),
      ).toBeDisabled();

      // Clear the due backlog via the real SRS review route so staging admission unlocks.
      const gradeRes = await context.request.post("/api/reviews", {
        headers: { origin },
        data: {
          cardId: dueCard.id,
          grade: "good",
          assisted: false,
          idempotencyKey: `golden-staging-${randomUUID()}`,
        },
      });
      expect(gradeRes.status()).toBe(201);

      await page.reload();
      await expect(
        page.getByRole("heading", { name: "记忆卡片 · 0 张待复习", exact: true }),
      ).toBeVisible();
      await expect(page.getByText("今天没有到期卡片", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "暂存新卡箱 · 2 张待加入", exact: true }),
      ).toBeVisible();
      await expect(page.getByText(/今日到期复习已完成，还可纳新/)).toBeVisible();

      const admitButton = page.getByRole("button", { name: "纳新今日卡片", exact: true });
      await expect(admitButton).toBeEnabled();

      const admitResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/cards"
          && response.request().method() === "POST",
      );
      await admitButton.click();
      const admitted = admitStagingResultSchema.parse(await (await admitResponse).json());
      expect(admitted.admittedCount).toBe(2);
      expect(admitted.summary.stagingCount).toBe(0);

      await expect(
        page.getByText("已将 2 张新卡片加入今日复习。", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "暂存新卡箱 · 0 张待加入", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "记忆卡片 · 2 张待复习", exact: true }),
      ).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("course sprint mode and long-term goal lifecycle control persist deterministic state", async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const context = await browser.newContext({ baseURL: origin, reducedMotion: "reduce" });
    const pageErrors: string[] = [];
    try {
      await loginOpeningOwner(context.request, origin);

      const courseRes = await context.request.post("/api/courses", {
        headers: { origin },
        data: {
          title: "线性代数考前冲刺",
          slug: `sprint-lifecycle-${randomUUID()}`,
          description: "黄金旅程 2：冲刺模式与长期目标生命周期验证",
        },
      });
      expect(courseRes.status()).toBe(201);
      const courseId = ((await courseRes.json()) as { course: { id: string } }).course.id;

      const futureExamDate = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10);
      const goalRes = await context.request.post("/api/opening/learning-goals", {
        headers: { origin },
        data: {
          courseIds: [courseId],
          title: "期末线性代数高分冲刺",
          kind: "final-exam",
          targetDate: futureExamDate,
          examDate: futureExamDate,
          weeklyMinutes: 180,
          priority: 2,
          learningMode: "exam",
          successCriteria: "独立完成核心证明与矩阵计算真题。",
          clientKey: `golden-goal-${randomUUID()}`,
        },
      });
      expect(goalRes.ok()).toBe(true);
      const goal = learningGoalSchema.parse(await goalRes.json());
      expect(goal.lifecycle).toBe("active");

      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));

      await page.goto(`/opening/courses/${courseId}?mode=sprint`);
      const sprintRegion = page.locator(`[data-sprint-mode="${courseId}"]`);
      await expect(sprintRegion).toBeVisible();
      await expect(sprintRegion).toHaveAttribute("aria-label", "考前冲刺台");

      const sprintNav = page.getByRole("navigation", { name: "冲刺课程", exact: true });
      await expect(
        sprintNav.getByRole("link", { name: "返回 线性代数考前冲刺", exact: true }),
      ).toBeVisible();
      await expect(
        sprintNav.getByRole("link", { name: "真题与考前练习", exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("heading", { name: "考前冲刺", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "今天的任务", exact: true })).toBeVisible();

      const adjustButton = page.getByRole("button", { name: "调整安排", exact: true });
      await adjustButton.click();
      await expect(
        page.getByRole("button", { name: "生成候选安排", exact: true }),
      ).toBeVisible();

      await page.goto(`/opening/courses/${courseId}?tab=materials`);
      const settings = page.locator("summary").filter({ hasText: /^课程设置$/ });
      await settings.click();
      await expect(page.getByRole("heading", { name: "课程设置", exact: true })).toBeVisible();

      await page.locator("summary").filter({ hasText: "长期目标状态与维护" }).click();
      await expect(page.getByText(/当前：继续推进。/)).toBeVisible();

      await page.getByRole("combobox", { name: "目标状态", exact: true }).selectOption("maintenance");
      const intervalInput = page.getByLabel("维护间隔（天）", { exact: true });
      await expect(intervalInput).toBeVisible();
      await intervalInput.fill("14");

      const lifecycleResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/opening/planning/long-term/lifecycle"
          && response.request().method() === "POST",
      );
      await page.getByRole("button", { name: "确认目标状态", exact: true }).click();
      const lifecycleResult = learningLifecycleResultSchema.parse(
        await (await lifecycleResponse).json(),
      );
      expect(lifecycleResult.goal).toMatchObject({
        id: goal.id,
        lifecycle: "maintenance",
        maintenanceIntervalDays: 14,
      });

      await expect(page.getByText(/当前：定期维护。/)).toBeVisible();

      await page.reload();
      await settings.click();
      await page.locator("summary").filter({ hasText: "长期目标状态与维护" }).click();
      await expect(page.getByText(/当前：定期维护。/)).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
