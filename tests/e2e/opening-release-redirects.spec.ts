import { expect, test } from "./fixtures";
import { isOpeningReleaseEnabled, loginOpeningOwner, seedOpeningOwner } from "./opening-auth";

test.skip(!isOpeningReleaseEnabled(), "requires a web server started with OPENING_RELEASE=1");

test.describe("opening release redirects", () => {
  test.beforeAll(async () => {
    await seedOpeningOwner();
  });

  test("root redirects to opening today for the owner", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      await loginOpeningOwner(context.request, baseURL ?? "http://127.0.0.1:3000");
      const page = await context.newPage();
      await page.goto("/");
      await expect(page).toHaveURL(/\/opening\/today$/);
    } finally {
      await context.close();
    }
  });

  test("legacy mock entries redirect so they cannot masquerade as official", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL });
    try {
      await loginOpeningOwner(context.request, baseURL ?? "http://127.0.0.1:3000");
      const page = await context.newPage();
      for (const [path, target] of [
        ["/learn", "/opening/today"],
        ["/learn/review", "/opening/review?tab=cards"],
        ["/learn/practice/mock-item", "/opening/today"],
        ["/learn/goals", "/opening/today"],
        ["/learn/exams", "/opening/today"],
        ["/learn/marketplace", "/opening/today"],
        ["/explore", "/opening/agent"],
        ["/preview/notebook", "/opening/today"],
      ] as const) {
        await page.goto(path);
        await expect(page).toHaveURL(new URL(target, baseURL ?? "http://127.0.0.1:3000").toString());
        await expect(page.locator('[data-testid="unified-studio-shell"], [data-testid="opening-studio-frame"]').first()).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });
});

