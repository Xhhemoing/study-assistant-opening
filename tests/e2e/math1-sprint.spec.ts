import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

async function capture(page: Page, info: TestInfo, name: string, focus: Locator) {
  await expect(focus).toBeVisible();
  await focus.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await info.attach(name, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(1);
  await expect(focus).toBeInViewport({ ratio: 0.95 });
}

async function closeHemisphere(page: Page, mobile: boolean) {
  const slider = page.getByRole("slider", { name: /上推底盖/ });
  await slider.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = (await slider.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(24);
  const start = box.x + 8;
  const end = box.x + box.width - 8;
  const y = box.y + box.height / 2;
  if (mobile) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: start, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: end, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await session.detach();
    }
  } else {
    await page.mouse.move(start, y);
    await page.mouse.down();
    await page.mouse.move(end, y, { steps: 8 });
    await page.mouse.up();
  }
  await expect(slider).toHaveValue("4");
  await page.getByRole("button", { name: "减去", exact: true }).click();
  await expect(page.getByText(/总通量 − 底盖的有向通量/)).toBeVisible();
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  const mobile = viewport.width === 390;
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe("Math I " + viewport.width + "×" + viewport.height + " " + colorScheme, () => {
      test.use({ viewport, colorScheme, isMobile: mobile, hasTouch: mobile });

      test("restores Q10, assisted V52 and same-day practice across reload", async ({ page }, info) => {
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => {
          if (message.type() === "error") errors.push(message.text());
        });
        page.on("response", response => {
          if (response.status() >= 400) errors.push(response.status() + " " + new URL(response.url()).pathname);
        });

        await page.goto("/try?mode=math1");
        await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
        const workspace = page.getByTestId("math1-sprint-workspace");
        const q10 = workspace.locator("article").filter({ hasText: "原卷选择 Q10" });
        const option = (index: number) => q10.locator("button[aria-pressed]").nth(index);
        await option(3).click();
        await workspace.getByRole("button", { name: /生成能力诊断报告/ }).click();
        await expect(q10).toContainText("首答 D");
        await option(2).click();
        await expect(q10).toContainText("已订正");
        await capture(page, info, "Q10 correction", option(2));
        await workspace.getByRole("button", { name: /练 V52/ }).click();

        const draft = "n=(0,0,-1), flux(S)=flux(total)-flux(disk)";
        const work = workspace.getByLabel(/先写底盖外法向/);
        const answer = page.locator("#math1-answer-input");
        await work.fill(draft);
        await answer.fill("2*pi*r^3+c*pi*r^2");
        await workspace.getByText(/upper spherical hemisphere/).selectText();
        const followUp = workspace.getByRole("button", { name: /追问选中部分/ });
        await capture(page, info, "select to ask", followUp);
        await followUp.click();
        await expect(followUp).toBeHidden();
        await workspace.getByRole("button", { name: /不会这题/ }).click();
        await closeHemisphere(page, mobile);
        await capture(page, info, "cap orientation", page.getByRole("slider", { name: /上推底盖/ }));
        await page.getByRole("button", { name: /展开全部步骤/ }).click();
        await workspace.getByRole("button", { name: /回到 V52/ }).click();
        await expect(answer).toBeFocused();
        await expect(work).toHaveValue(draft);
        const verify = workspace.getByRole("button", { name: /验算结果/ });
        await verify.click();
        const checks = page.getByTestId("math1-justify-panel").getByRole("checkbox");
        await expect(checks).toHaveCount(3);
        for (const check of await checks.all()) await check.check();
        await verify.click();
        await expect(page.getByTestId("math1-verify-feedback")).toContainText("借助提示算对了");

        const summary = workspace.locator("summary").filter({ hasText: "学习记录与复测" });
        await summary.click();
        await workspace.getByRole("button", { name: "现在练 A12" }).click();
        const dialog = page.getByRole("dialog", { name: "即时练习" });
        const prompt = await dialog.locator("p").first().innerText();
        const sign = prompt.includes("upper") ? 1 : -1;
        const n = Number(prompt.match(/z\+(\d+)/)![1]);
        await dialog.getByLabel("计算结果").fill(String(2 + sign * n) + "*pi");
        await dialog.getByRole("button", { name: sign === 1 ? "−z" : "+z", exact: true }).click();
        await capture(page, info, "immediate practice", dialog.getByRole("button", { name: "提交练习" }));
        await dialog.getByRole("button", { name: "提交练习" }).click();
        await expect(workspace.getByText("计算正确 · 判断正确")).toBeVisible();
        const due = await workspace.getByText(/可复测时间/).innerText();
        await page.reload();
        await expect(work).toHaveValue(draft);
        await expect(answer).toHaveValue("2*pi*r^3+c*pi*r^2");
        await expect(workspace.getByText(/这次已用讲解/)).toBeVisible();
        await summary.click();
        await expect(workspace.getByText("即时练习 · 答对")).toBeVisible();
        await expect(workspace.getByText(/可复测时间/)).toHaveText(due);
        await capture(page, info, "restored record", workspace.getByText(/受助算对/));
        const tabs = page.getByTestId(mobile ? "mobile-sprint-tab-bar" : "sprint-topbar-nav");
        await tabs.getByRole("button", { name: /星图|星座脉络/ }).click();
        const graph = workspace.getByTestId("math1-constellation-graph");
        const atom = mobile ? graph.getByRole("button", { name: /A12/ }) : graph.locator('[data-math1-node="A12"]');
        await expect(atom).toContainText("○");
        await capture(page, info, "knowledge map", atom);
        await tabs.getByRole("button", { name: /定位/ }).click();
        await expect(q10).toContainText("首答 D · 已订正");
        await expect(option(2)).toHaveAttribute("aria-pressed", "true");
        expect(errors).toEqual([]);
      });
    });
  }
}
