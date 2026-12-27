import { expect, type Locator, type Page } from "@playwright/test";
import {
  learningAttemptSchema,
  learningObservationSchema,
  spanHintResponseSchema,
} from "@aistudy/contracts";
import { z } from "zod";

const hintEndpoint = "/api/opening/teaching/span/hint";
const workingDetailsSummary = "写出过程（可选，写了能看清卡在哪一步）";
const submittedObservationSchema = learningObservationSchema.extend({ allowsIndependent: z.boolean() });

export function studySession(page: Page) {
  return page.getByRole("region", { name: "学习会话", exact: true });
}

export async function openSpanOutline(page: Page) {
  const outline = page.getByRole("navigation", { name: "span 学习目录", exact: true });
  if (!(await outline.isVisible())) {
    await page.getByLabel("选择学习单元", { exact: true }).click();
  }
  await expect(outline).toBeVisible();
  return outline;
}

export async function openWorkingDetails(session: Locator) {
  const summary = session.getByText(workingDetailsSummary, { exact: true });
  const isOpen = await summary.evaluate(
    (element) => (element.parentElement as HTMLDetailsElement | null)?.open === true,
  );
  if (!isOpen) await summary.click();
}

export async function fillFadedMemberAnswer(session: Locator) {
  // Independent oracle for span-faded-3d: 2(1,0,1) + (-1)(0,1,1) = (2,-1,1).
  await session.getByRole("combobox", { name: "我的判断", exact: true }).selectOption("in_span");
  await session.getByLabel("α", { exact: true }).fill("2");
  await session.getByLabel("β", { exact: true }).fill("-1");
  await openWorkingDetails(session);
  await session.getByLabel("α·v + β·w = u 中的 v", { exact: true }).fill("1, 0, 1");
  await session.getByLabel("α·v + β·w = u 中的 w", { exact: true }).fill("0, 1, 1");
  await session.getByLabel("α·v + β·w = u 中的 u", { exact: true }).fill("2, -1, 1");
  await session.getByLabel("代回后 αv+βw 的各坐标", { exact: true }).fill("2, -1, 1");
  await session.getByRole("combobox", { name: "方程组的解", exact: true }).selectOption("unique");
  await session.getByRole("combobox", { name: "所有组合构成的几何集合", exact: true }).selectOption("plane");
}

export async function fillNonmemberAnswer(session: Locator) {
  // Independent oracle: coordinates 1 and 3 force alpha=beta=2, giving (2,4,2),
  // which contradicts u=(2,3,2). Do not use the production solver as an oracle.
  // Select not_in_span first so coordinate checks and proof fields render at top level.
  await session.getByRole("combobox", { name: "我的判断", exact: true }).selectOption("not_in_span");
  await session.getByLabel("α", { exact: true }).fill("2");
  await session.getByLabel("β", { exact: true }).fill("2");
  await session.getByLabel("代回后 αv+βw 的各坐标", { exact: true }).fill("2, 4, 2");
  await session.getByRole("combobox", { name: "导出系数所用坐标 1", exact: true }).selectOption("0");
  await session.getByRole("combobox", { name: "导出系数所用坐标 2", exact: true }).selectOption("2");
  await openWorkingDetails(session);
  await session.getByLabel("α·v + β·w = u 中的 v", { exact: true }).fill("1, 1, 0");
  await session.getByLabel("α·v + β·w = u 中的 w", { exact: true }).fill("0, 1, 1");
  await session.getByLabel("α·v + β·w = u 中的 u", { exact: true }).fill("2, 3, 2");
  await session.getByRole("combobox", { name: "方程组的解", exact: true }).selectOption("none");
  await session.getByRole("combobox", { name: "所有组合构成的几何集合", exact: true }).selectOption("plane");
  await session.getByLabel("我的理由", { exact: true }).fill("第一和第三坐标强制 α=β=2，但第二坐标算出 4，不等于 3。");
}

export async function openHintDrawer(session: Locator, shownCount: number) {
  const triggerName = shownCount > 0 ? `提示 · 已看 ${shownCount}` : "提示";
  const drawer = session.getByRole("complementary", { name: "提示", exact: true });
  if (!(await drawer.isVisible())) {
    await session.getByRole("button", { name: triggerName, exact: true }).click();
  }
  await expect(drawer).toBeVisible();
  return drawer;
}

export async function closeHintDrawer(drawer: Locator) {
  await drawer.getByRole("button", { name: "收起", exact: true }).click();
  await expect(drawer).toBeHidden();
}

export async function pauseStudySession(page: Page) {
  const session = studySession(page);
  await session.getByRole("button", { name: "更多", exact: true }).click();
  await session.getByRole("menuitem", { name: "暂停并保存", exact: true }).click();
}

/**
 * Step 0 outline links cannot skip forward (`disabled={index >= step}`), so reach
 * step 3 (span-independent-3d) by completing step 2 (span-faded-3d) via the real UI.
 */
export async function advanceToIndependentSpanStep(page: Page, sessionId: string) {
  const session = studySession(page);
  const fadedIssuedPromise = page.waitForResponse(
    (response) => response.url().endsWith("/api/opening/attempts") && response.request().method() === "POST",
  );
  const autoHintPromise = page.waitForResponse(
    (response) => response.url().endsWith(hintEndpoint) && response.request().method() === "POST",
  );
  await session.getByRole("button", { name: "开始做题", exact: true }).click();
  const fadedIssued = await fadedIssuedPromise;
  expect(fadedIssued.status()).toBe(201);
  const fadedAttempt = learningAttemptSchema.parse(await fadedIssued.json());
  expect(fadedAttempt.spanExercise).toMatchObject({ id: "span-faded-3d", target: ["2", "-1", "1"] });
  expect(fadedAttempt.sessionId).toBe(sessionId);

  const autoHintResult = await autoHintPromise;
  expect(autoHintResult.status()).toBe(200);
  const autoHint = spanHintResponseSchema.parse(await autoHintResult.json());
  expect(autoHint).toMatchObject({ attemptId: fadedAttempt.id, level: 1 });
  await expect(session.getByRole("button", { name: "提示 · 已看 1", exact: true })).toBeVisible();

  await fillFadedMemberAnswer(session);
  const fadedSubmittedPromise = page.waitForResponse(
    (response) => response.url().endsWith(`/attempts/${fadedAttempt.id}/submit`) && response.request().method() === "POST",
  );
  await session.getByRole("button", { name: "提交", exact: true }).click();
  const fadedSubmitted = await fadedSubmittedPromise;
  expect(fadedSubmitted.status()).toBe(201);
  const fadedObservation = submittedObservationSchema.parse(await fadedSubmitted.json());
  expect(fadedObservation).toMatchObject({
    attemptId: fadedAttempt.id,
    assistance: "hinted",
    outcome: "correct",
    allowsIndependent: false,
    serverEvaluation: { decision: "correct" },
  });
  await expect(session.getByRole("region", { name: "作答结果", exact: true })).toContainText("用提示后答对");

  const independentIssuedPromise = page.waitForResponse(
    (response) => response.url().endsWith("/api/opening/attempts") && response.request().method() === "POST",
  );
  await session.getByRole("button", { name: "看下一步安排", exact: true }).click();
  const independentIssued = await independentIssuedPromise;
  expect(independentIssued.status()).toBe(201);
  const attempt = learningAttemptSchema.parse(await independentIssued.json());
  expect(attempt.spanExercise).toMatchObject({ id: "span-independent-3d", target: ["2", "3", "2"] });
  expect(attempt.sessionId).toBe(sessionId);
  return { fadedAttempt, fadedObservation, attempt };
}
