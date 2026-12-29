import { expect, test } from "./fixtures";
import { loginOpeningOwner, seedOpeningOwner } from "./opening-auth";

test.describe("opening unified studio shell", () => {
  test.beforeAll(async () => {
    await seedOpeningOwner();
  });

  test("renders single frameless studio topbar with zero horizontal overflow at 390px and 1440px", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      await loginOpeningOwner(context.request, baseURL ?? "http://127.0.0.1:3000");
      const page = await context.newPage();
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto("/opening/today");
        await expect(page.getByTestId("opening-studio-frame")).toBeVisible();
        await expect(page.getByRole("region", { name: "练习与课程", exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "更多", exact: true })).toBeVisible();
        if (viewport.width >= 768) {
          await expect(page.getByTestId("topbar-agent-link")).toBeVisible();
          await expect(page.getByTestId("studio-mobile-tab-bar")).not.toBeVisible();
        } else {
          await expect(page.getByTestId("studio-mobile-tab-bar")).toBeVisible();
        }
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

        await page.goto("/opening/practice");
        const handout = page.getByTestId("handout-practice");
        await expect(handout).toBeVisible();
        await expect(handout.locator('input[type="file"][capture="environment"]')).toHaveCount(1);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        const desk = page.getByTestId("handout-desk");
        await expect(desk.getByRole("heading", { level: 1, name: "我的书桌" })).toBeVisible();
        await expect(page.getByText("今天想练什么？")).toHaveCount(0);
        await expect(page.getByTestId("public-top-bar")).toHaveCount(0);
        if (viewport.width < 768) await desk.getByText("书桌目录", { exact: true }).click();
        await desk.getByRole("link", { name: "高数专项", exact: true }).click();
        await expect(page).toHaveURL(/\/opening\/practice\?discipline=math$/);
        await expect(page.getByTestId("unified-studio-shell")).toBeVisible();
        await expect(page.getByTestId("celestial-zoom-bar")).toBeVisible();
        await expect(page.getByTestId("topbar-sprint-toggle-btn")).toBeVisible();
        await expect(page.getByTestId("studio-mobile-tab-bar")).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }
    } finally {
      await context.close();
    }
  });

  test("switches cleanly between study studio, native sprint, and standalone assistant page", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL });
    try {
      await loginOpeningOwner(context.request, baseURL ?? "http://127.0.0.1:3000");
      const page = await context.newPage();
      await page.goto("/opening/today");
      await expect(page.getByTestId("opening-studio-frame")).toBeVisible();
      const practice = page.getByRole("region", { name: "练习与课程", exact: true }).getByRole("link", { name: /^(直接贴题试练|用自己的题练习)$/ });
      await expect(practice).toHaveAttribute("href", /^\/opening\/practice(?:\?import=1)?$/);
      const destination = await practice.getAttribute("href");
      await practice.click();
      await expect(page).toHaveURL(destination!);
      const handout = page.getByTestId("handout-practice");
      await expect(handout).toBeVisible();
      const desk = page.getByTestId("handout-desk");
      await expect(desk.getByRole("navigation", { name: "书桌导航" })).toBeVisible();
      await desk.getByRole("link", { name: "高数专项", exact: true }).click();
      await expect(page).toHaveURL(/\/opening\/practice\?discipline=math$/);
      await expect(page.getByTestId("unified-studio-shell")).toBeVisible();
      await expect(page.getByTestId("unified-sprint-surface")).toBeVisible();
      await expect(page.getByTestId("math1-sprint-workspace")).toBeVisible();
      await page.getByTestId("topbar-sprint-toggle-btn").click();
      await expect(page.getByTestId("unified-sprint-surface")).toHaveCount(0);
      await page.getByTestId("topbar-sprint-toggle-btn").click();
      await expect(page.getByTestId("unified-sprint-surface")).toBeVisible();
      await page.getByTestId("course-scope-switcher").click();
      await page.getByTestId("switch-course-cs408").click();
      await expect(page.getByTestId("cs408-surface-sprint")).toBeVisible();
      await page.getByTestId("topbar-agent-link").click();
      await expect(page).toHaveURL(/\/opening\/agent$/);
      await expect(page.getByTestId("opening-studio-frame")).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("requires login for the opening shell", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      const page = await context.newPage();
      await page.goto("/opening/today");
      await expect(page).toHaveURL(/\/login\?returnTo=%2Fopening%2Ftoday$/);
    } finally {
      await context.close();
    }
  });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`keeps the document during shell navigation at ${viewport.width}px`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ baseURL, viewport });
      try {
        await loginOpeningOwner(context.request, baseURL ?? "http://127.0.0.1:3000");
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        page.on("console", message => {
          if (message.type() === "error" && /Maximum update depth/.test(message.text())) pageErrors.push(message.text());
        });
        const shellReady = page.waitForResponse(response => {
          const url = new URL(response.url());
          return url.pathname === "/api/opening/reviews" && url.searchParams.get("limit") === "1";
        });
        await page.goto("/opening/agent");
        await shellReady;
        const navLabel = viewport.width >= 768 ? "学习工作台导航" : "学习工作台导航（移动端）";
        const nav = page.getByRole("navigation", { name: navLabel, exact: true });
        await expect(nav).toBeVisible();
        const documentRequests: string[] = [];
        page.on("request", request => {
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentRequests.push(request.url());
        });
        const timeOrigin = await page.evaluate(() => performance.timeOrigin);
        await nav.getByRole("link", { name: "今日", exact: true }).click();
        await expect(page).toHaveURL(/\/opening\/today$/);
        await expect(page.getByTestId("opening-studio-frame")).toBeVisible();
        await expect(page.getByRole("region", { name: "练习与课程", exact: true })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/opening\/agent$/);
        await expect(nav.getByRole("link", { name: "AI 助手", exact: true })).toHaveAttribute("aria-current", "page");
        await page.goForward();
        await expect(page).toHaveURL(/\/opening\/today$/);
        await expect(page.getByRole("region", { name: "练习与课程", exact: true })).toBeVisible();
        expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
        expect(documentRequests).toEqual([]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }

  test("switches shell language between Chinese and English live, syncs html lang, and persists across reload", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
    try {
      await loginOpeningOwner(context.request, baseURL ?? "http://127.0.0.1:3000");
      const page = await context.newPage();
      await page.goto("/opening/agent");
      await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
      const timeOrigin = await page.evaluate(() => performance.timeOrigin);

      await page.getByRole("button", { name: "更多", exact: true }).click();
      const drawer = page.getByRole("dialog").filter({ has: page.getByRole("navigation", { name: "学习工具与账户", exact: true }) });
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "English", exact: true }).click();

      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      const enDrawer = page.getByRole("dialog").filter({ has: page.getByRole("navigation", { name: "Study tools & account", exact: true }) });
      await expect(enDrawer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(enDrawer).not.toBeVisible();

      expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
      const enNav = page.getByRole("navigation", { name: "Study workspace navigation", exact: true });
      await expect(enNav.getByRole("link", { name: "Today", exact: true })).toBeVisible();
      await expect(enNav.getByRole("link", { name: "Assistant", exact: true })).toBeVisible();

      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page.getByRole("navigation", { name: "Study workspace navigation", exact: true })).toBeVisible();

      await page.getByRole("button", { name: "More", exact: true }).click();
      await expect(enDrawer).toBeVisible();
      await enDrawer.getByRole("button", { name: "中文", exact: true }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
      await expect(drawer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(drawer).not.toBeVisible();
      await expect(page.getByRole("navigation", { name: "学习工作台导航", exact: true })).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
