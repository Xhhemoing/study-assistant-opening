import { expect, test } from "./fixtures";
import { seedCapabilityAccount } from "./opening-capability-fixture";

test.describe("opening capabilities (U04)", () => {
  test("serves external connections and MCP/A2A protocol bridge settings", async ({ page, request }) => {
    const f = await seedCapabilityAccount(request);
    try {
      await page.context().addCookies([f.cookie]);
      await page.goto("/opening/settings/connections");
      await expect(page).toHaveURL(/\/opening\/settings\/connections$/);
      await expect(page.getByRole("heading", { name: "外部连接与资料导入", exact: true })).toBeVisible();
      await expect(page.getByTestId("protocol-bridge-panel")).toBeVisible();
      await expect(page.getByRole("link", { name: "返回 AI 与数据", exact: true })).toHaveAttribute("href", "/opening/settings/ai");
    } finally {
      await f.dispose();
    }
  });

  test("start mounts the unified studio with native sprint switching and without fabricating mastery percentages", async ({ page, request }) => {
    const f = await seedCapabilityAccount(request);
    try {
      await page.context().addCookies([f.cookie]);
      await page.goto("/opening/today");
      await expect(page.getByTestId("opening-studio-frame")).toBeVisible();
      await expect(page.getByRole("region", { name: "练习与课程", exact: true })).toBeVisible();
      await expect(page.getByText(/掌握\s*%|掌握度|mastery/i)).toHaveCount(0);

      await page.goto("/opening/practice?view=studio");
      await expect(page.getByTestId("unified-studio-shell")).toBeVisible();
      await expect(page.getByTestId("celestial-zoom-bar")).toBeVisible();
      await page.getByTestId("topbar-sprint-toggle-btn").click();
      await expect(page.getByTestId("unified-sprint-surface")).toBeVisible();
      await expect(page.getByText(/掌握\s*%|掌握度|mastery/i)).toHaveCount(0);
    } finally {
      await f.dispose();
    }
  });

  test("course page leads with study and keeps knowledge chapters available without a mastery meter", async ({ page, request }) => {
    const f = await seedCapabilityAccount(request);
    try {
      await page.context().addCookies([f.cookie]);
      await page.goto(`/opening/courses/${f.courseId}`);
      await expect(page.getByRole("heading", { name: "学习安排", exact: true })).toBeVisible();
      const study = page.getByRole("navigation", { name: "课程学习方式", exact: true }).getByRole("link", { name: /^(打开学习|开始学习|继续学习|开始独立练习)$/ });
      await expect(study).toBeVisible();
      await expect(study).toHaveAttribute("href", `/opening/courses/${f.courseId}/study`);
      const units = page.getByRole("link", { name: "全课路线", exact: true });
      await units.click();
      await expect(page.getByRole("heading", { name: "本课内容", exact: true })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "课程分区", exact: true }).getByRole("link", { name: "章节路线", exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { name: "课程知识", exact: true })).toBeVisible();
      await expect(page.getByText(/掌握\s*%|掌握度/i)).toHaveCount(0);
    } finally {
      await f.dispose();
    }
  });
});
