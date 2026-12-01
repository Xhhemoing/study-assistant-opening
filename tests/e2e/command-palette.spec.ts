import { expect, test } from "./fixtures";

function userInput(label: string) {
  return {
    email: `${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
    password: "password123",
    displayName: label,
    adultConfirmed: true,
  };
}

test("finds a note through the global command palette and navigates to it", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    const registered = await context.request.post("/api/auth/register", { headers: { origin: baseURL ?? "http://127.0.0.1:3000" }, data: userInput("command-palette") });
    expect(registered.status()).toBe(201);

    const created = await context.request.post("/api/documents", { headers: { origin: baseURL ?? "http://127.0.0.1:3000" },
      data: {
        title: "检索目标笔记",
        blocks: [
          {
            id: crypto.randomUUID(),
            type: "paragraph",
            content: { text: "包含独特关键词的行列式展开公式" },
          },
        ],
      },
    });
    expect(created.status()).toBe(201);
    const documentId = (await created.json()).document.id as string;

    const page = await context.newPage();
    await page.goto("/library");
    await expect(page).toHaveURL(/\/opening\/library$/);
    // The notes tab interaction proves client hydration before exercising the shortcut.
    await page.getByRole("tab", { name: "笔记", exact: true }).click();
    await expect(page.getByRole("tab", { name: "笔记", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("正在读取笔记...")).toHaveCount(0);
    await page.keyboard.press("Control+K");

    // The palette input is labelled 搜索页面、笔记和课程 since the opening release.
    const input = page.getByRole("combobox", { name: "搜索页面、笔记和课程" });
    await expect(input).toBeVisible();
    const searching = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/search" && response.ok(),
    );
    await input.fill("行列式展开");
    await searching;

    await expect(page.getByRole("option", { name: /检索目标笔记/ })).toBeVisible();
    await page.getByRole("option", { name: /检索目标笔记/ }).click();

    await expect(page).toHaveURL(new RegExp(`/opening/library/${documentId}$`));
  } finally {
    await context.close();
  }
});

test("shows the no-match state for an unknown query", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    const registered = await context.request.post("/api/auth/register", { headers: { origin: baseURL ?? "http://127.0.0.1:3000" }, data: userInput("palette-empty") });
    expect(registered.status()).toBe(201);

    const page = await context.newPage();
    await page.goto("/library");
    await expect(page).toHaveURL(/\/opening\/library$/);
    await page.getByRole("tab", { name: "笔记", exact: true }).click();
    await expect(page.getByRole("tab", { name: "笔记", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("正在读取笔记...")).toHaveCount(0);
    await page.keyboard.press("Control+K");

    const input = page.getByRole("combobox", { name: "搜索页面、笔记和课程" });
    await expect(input).toBeVisible();
    await input.fill("绝不存在的关键词xyz");
    await expect(page.getByText("没有匹配的页面或内容")).toBeVisible();
  } finally {
    await context.close();
  }
});
