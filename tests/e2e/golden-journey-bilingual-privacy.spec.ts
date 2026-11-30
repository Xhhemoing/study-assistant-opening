import { randomUUID } from "node:crypto";
import { sourceActionResultSchema, sourceImpactSchema } from "@aistudy/contracts";
import postgres from "postgres";
import { expect, test } from "./fixtures";
import { loginOpeningOwner, seedOpeningOwner } from "./opening-auth";
import { createTeachingCourse } from "./opening-teaching-fixture";

function guardedE2eSql() {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error("Bilingual E2E fixture requires E2E_DATABASE_URL");
  const url = new URL(raw);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol)
    || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    || !decodeURIComponent(url.pathname).endsWith("_e2e")
    || url.search
    || url.hash
  ) {
    throw new Error(
      "Bilingual E2E fixture may only access a loopback PostgreSQL database ending in _e2e, without query overrides",
    );
  }
  return postgres(raw, { max: 1, connect_timeout: 8 });
}

async function seedBilingualMathConversation(): Promise<{ conversationId: string }> {
  const sql = guardedE2eSql();
  const conversationId = randomUUID();
  const userTurnId = randomUUID();
  const assistantTurnId = randomUUID();
  const assistantMarkdown = [
    "### 双语对照与公式推导 · Bilingual Math Summary",
    "",
    "当非零向量 $v$ 满足线性变换方程 $A v = \\lambda v$ 时，称 $\\lambda$ 为矩阵 $A$ 的**特征值（Eigenvalue）**。",
    "",
    "求解特征值需要计算特征多项式（Characteristic Polynomial）：",
    "",
    "$$",
    "\\det(A - \\lambda I) = 0",
    "$$",
    "",
    "| English Term | 中文术语 | Key Property |",
    "| --- | --- | --- |",
    "| Eigenvalue | 特征值 | $\\lambda \\in \\mathbb{C}$ |",
    "| Null Space | 零空间 | $\\ker(A - \\lambda I) \\neq \\{0\\}$ |",
  ].join("\n");

  try {
    const [owner] = await sql`
      SELECT w.id AS workspace_id, u.id AS owner_user_id
      FROM workspaces w
      JOIN users u ON u.id = w.owner_user_id
      WHERE u.email = 'opening-e2e-owner@example.com'
      LIMIT 1
    `;
    if (!owner) throw new Error("Opening E2E owner workspace not found");
    const workspaceId = String(owner.workspace_id);
    const ownerUserId = String(owner.owner_user_id);

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO opening_conversations (id, workspace_id, owner_user_id, title)
        VALUES (${conversationId}, ${workspaceId}, ${ownerUserId}, '双语与公式渲染回归')
      `;
      await tx`
        INSERT INTO opening_turns (id, workspace_id, conversation_id, role, text, mode, status)
        VALUES (
          ${userTurnId},
          ${workspaceId},
          ${conversationId},
          'user',
          '请用中英双语和公式解释 Eigenvalue（特征值）与 Null Space（零空间）。',
          'explain',
          'complete'
        )
      `;
      await tx`
        INSERT INTO opening_turns (id, workspace_id, conversation_id, role, text, mode, status)
        VALUES (
          ${assistantTurnId},
          ${workspaceId},
          ${conversationId},
          'assistant',
          ${assistantMarkdown},
          'explain',
          'complete'
        )
      `;
    });
    return { conversationId };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test.describe("Golden Journey 3: bilingual math rendering and material privacy exclusion", () => {
  test.beforeAll(async () => {
    await seedOpeningOwner();
  });

  test("renders bilingual terminology and inline/display LaTeX formulas cleanly via KaTeX", async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://127.0.0.1:3000";
    const context = await browser.newContext({ baseURL: origin, reducedMotion: "reduce" });
    const pageErrors: string[] = [];
    try {
      await loginOpeningOwner(context.request, origin);
      const { conversationId } = await seedBilingualMathConversation();

      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.goto(`/opening/agent?conversation=${conversationId}`);

      const log = page.getByRole("log", { name: "学习对话", exact: true });
      await expect(log).toBeVisible();
      await expect(log.getByText(/Bilingual Math Summary/)).toBeVisible();
      await expect(log.getByText("Eigenvalue", { exact: true })).toBeVisible();
      await expect(log.getByText("特征值", { exact: true })).toBeVisible();
      await expect(log.getByText("Null Space", { exact: true })).toBeVisible();
      await expect(log.getByText("零空间", { exact: true })).toBeVisible();

      // KaTeX must render inline & display equations cleanly without fallback or error nodes.
      await expect(log.locator(".katex").first()).toBeVisible();
      expect(await log.locator(".katex").count()).toBeGreaterThanOrEqual(4);
      await expect(log.locator(".katex-display")).toHaveCount(1);
      await expect(log.locator(".katex-error")).toHaveCount(0);

      const renderedText = (await log.innerText()).trim();
      expect(renderedText).not.toContain("$$");
      expect(renderedText).not.toContain("\\det(");
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("switching material policy to read-only excludes it from AI requests and persists", async ({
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

      const openSourceButton = page.getByRole("button", {
        name: "打开资料：span-e2e-ready.txt",
        exact: true,
      });
      await expect(openSourceButton).toBeVisible();

      const sourceRow = page.getByRole("article").filter({ has: openSourceButton }).first();
      await sourceRow.locator("summary").filter({ hasText: "更多操作" }).click();
      await sourceRow.getByRole("button", { name: "管理材料", exact: true }).click();

      const managePanel = page.getByRole("region", {
        name: "管理材料 span-e2e-ready.txt",
        exact: true,
      });
      await expect(managePanel).toBeVisible();
      await expect(managePanel.getByText("Span 完整流程验收", { exact: true })).toBeVisible();

      const readOnlyRadio = managePanel.getByRole("radio", { name: "仅保存与阅读", exact: true });
      await expect(readOnlyRadio).toBeVisible();
      await readOnlyRadio.check();
      await managePanel.getByRole("button", { name: "更新授权", exact: true }).click();

      const actionResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api/opening/sources/${course.sourceId}/actions`
          && response.request().method() === "POST",
      );
      await managePanel.getByRole("button", { name: "确认更新授权", exact: true }).click();
      const actionResult = sourceActionResultSchema.parse(await (await actionResponse).json());
      expect(actionResult).toMatchObject({
        sourceId: course.sourceId,
        aiExcluded: true,
        deleted: false,
        processingPolicy: "read_only",
        policyRevision: 1,
      });

      await expect(
        page.getByRole("status").filter({ hasText: "资料授权已更新为「仅保存与阅读」。" }),
      ).toBeVisible();

      const impactRes = await context.request.get(`/api/opening/sources/${course.sourceId}/impact`);
      expect(impactRes.status()).toBe(200);
      const impact = sourceImpactSchema.parse(await impactRes.json());
      expect(impact).toMatchObject({
        sourceId: course.sourceId,
        aiExcluded: true,
        processingPolicy: "read_only",
        policyRevision: 1,
      });

      // Deterministic server privacy fence: excluded sources are rejected before any LLM call.
      const ephemeralRes = await context.request.post("/api/opening/ephemeral", {
        headers: { origin },
        data: {
          text: "请帮我总结这份已设为仅保存与阅读的材料。",
          mode: "explain",
          sourceIds: [course.sourceId],
          history: [],
        },
      });
      expect(ephemeralRes.status()).toBe(409);
      expect(await ephemeralRes.json()).toMatchObject({
        error: { code: "SOURCE_EXCLUDED" },
      });

      await page.reload();
      const reloadedButton = page.getByRole("button", {
        name: "打开资料：span-e2e-ready.txt",
        exact: true,
      });
      const reloadedRow = page.getByRole("article").filter({ has: reloadedButton }).first();
      await reloadedRow.locator("summary").filter({ hasText: "更多操作" }).click();
      await reloadedRow.getByRole("button", { name: "管理材料", exact: true }).click();
      const reloadedPanel = page.getByRole("region", {
        name: "管理材料 span-e2e-ready.txt",
        exact: true,
      });
      await expect(reloadedPanel.getByText("当前授权：仅保存与阅读", { exact: true })).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
