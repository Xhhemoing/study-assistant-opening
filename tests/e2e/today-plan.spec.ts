import { expect, test, type BrowserContext } from "./fixtures";
import { isOpeningReleaseEnabled } from "./opening-auth";

async function register(context: BrowserContext, label: string) {
  const response = await context.request.post("/api/auth/register", {
    headers: { origin: "http://127.0.0.1:3000" },
    data: {
      email: `${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
      password: "password123",
      displayName: label,
      adultConfirmed: true,
    },
  });
  expect(response.status()).toBe(201);
}

async function expectUnifiedStudioTodaySurface(page: import("@playwright/test").Page) {
  await expect(page.getByTestId("unified-studio-shell")).toBeVisible();
  await expect(page.getByTestId("celestial-zoom-bar")).toBeVisible();
  await expect(page.getByTestId("topbar-sprint-toggle-btn")).toBeVisible();
  const agentLink = page.getByTestId("topbar-agent-link");
  await expect(agentLink).toBeVisible();
  await expect(agentLink).toHaveAttribute("href", "/opening/agent");
}

test("opening today mounts unified studio after register and switches cleanly to assistant and back", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    await register(context, "today-plan");
    const page = await context.newPage();
    await page.goto("/opening/today");
    await expectUnifiedStudioTodaySurface(page);
    await page.getByTestId("topbar-agent-link").click();
    await expect(page).toHaveURL(/\/opening\/agent$/);
    await expect(page.getByTestId("opening-studio-frame")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/opening\/today$/);
    await expectUnifiedStudioTodaySurface(page);
  } finally {
    await context.close();
  }
});

test("legacy learn paths yield to opening today under closed-loop", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    await register(context, "today-plan-options");
    const page = await context.newPage();

    if (isOpeningReleaseEnabled()) {
      await page.goto("/learn");
      await expect(page).toHaveURL(/\/opening\/today/);
      await expectUnifiedStudioTodaySurface(page);

      await page.goto("/learn/goals/new");
      await expect(page).toHaveURL(/\/opening\/today/);
      await expectUnifiedStudioTodaySurface(page);
    } else {
      await page.goto("/opening/today");
      await expectUnifiedStudioTodaySurface(page);
    }

    await expect(page.getByRole("heading", { name: "选择今天的安排" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
