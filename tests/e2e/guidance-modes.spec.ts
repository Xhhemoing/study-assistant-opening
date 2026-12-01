import { expect, test, type Page } from "./fixtures";

async function openEntryExploreFold(page: Page) {
  const fold = page.locator('details[data-advanced-fold="entry-explore"]');
  await fold.locator("summary").click();
  await expect(fold).toHaveAttribute("open", "");
}

function userInput(label: string) {
  return {
    email: `${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
    password: "password123",
    displayName: label,
    adultConfirmed: true,
  };
}

test("switches guidance autonomy mode between free, advisory, and coach", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    const registered = await context.request.post("/api/auth/register", { headers: { origin: baseURL ?? "http://127.0.0.1:3000" },
      data: userInput("guidance-mode"),
    });
    expect(registered.status()).toBe(201);

    const page = await context.newPage();
    // Settings split: 计划自主权 / GuidanceModePicker lives on advanced settings,
    // inside the collapsed 「默认入口与探索相关」 fold (R2 denoise).
    await page.goto("/settings/advanced");
    await openEntryExploreFold(page);

    const coach = page.locator('input[name="guidance-mode"][value="coach"]');
    const free = page.locator('input[name="guidance-mode"][value="free"]');
    const advisory = page.locator('input[name="guidance-mode"][value="advisory"]');

    // The radios are visually hidden; users click the visible option label.
    await expect(advisory).toBeChecked();
    await page.locator("label", { has: coach }).click();
    await expect(coach).toBeChecked();
    await page.locator("label", { has: free }).click();
    await expect(free).toBeChecked();
    await expect(advisory).not.toBeChecked();
  } finally {
    await context.close();
  }
});

test("reserves and removes protected exploration time", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    const registered = await context.request.post("/api/auth/register", { headers: { origin: baseURL ?? "http://127.0.0.1:3000" },
      data: userInput("guidance-slot"),
    });
    expect(registered.status()).toBe(201);

    const page = await context.newPage();
    await page.goto("/settings/advanced");
    await openEntryExploreFold(page);

    // Scope to protected-exploration so 「开始」/「结束」 never collide with timetable labels.
    const exploration = page.locator('[aria-labelledby="protected-exploration-heading"]');
    await expect(exploration).toBeVisible();
    const start = exploration.getByLabel("开始");
    const end = exploration.getByLabel("结束");
    await start.fill("18:30");
    await end.fill("19:15");

    await exploration.getByRole("button", { name: "添加", exact: true }).click();
    await expect(exploration.getByText("18:30 – 19:15")).toBeVisible();

    await exploration.getByRole("button", { name: "移除 18:30–19:15 预留时段" }).click();
    await expect(exploration.getByText("18:30 – 19:15")).toHaveCount(0);
    await expect(exploration.getByText("尚未预留任何探索时段。")).toBeVisible();
  } finally {
    await context.close();
  }
});
