import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { agentAppReadTools, executeAgentAppReadTool } from "./agent-app-tools";

const scope = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};

function mockSql(rows: unknown[] = []) {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const fn = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push({ text: strings.join("?").replace(/\s+/gu, " ").trim(), values });
    return rows;
  });
  return { sql: fn as unknown as Sql, queries };
}

describe("agentAppReadTools", () => {
  it("registers all seven read-only workspace tools", () => {
    expect(agentAppReadTools.map(tool => tool.name)).toEqual([
      "list_courses",
      "list_materials",
      "search_material_content",
      "list_notes",
      "list_review_cards",
      "get_today_plan",
      "list_memories",
    ]);
  });

  it("joins opening_source_chunks through opening_sources without nonexistent chunk workspace_id and escapes ILIKE wildcards", async () => {
    const { sql, queries } = mockSql([{ id: "c1", excerpt: "100%_match" }]);
    const result = await executeAgentAppReadTool(sql, scope, "search_material_content", JSON.stringify({ query: "100%_test\\x" }));
    expect(result).toEqual([{ id: "c1", excerpt: "100%_match" }]);
    expect(queries).toHaveLength(1);
    const query = queries[0]!;
    expect(query.text).not.toContain("c.workspace_id");
    expect(query.text).toContain("JOIN opening_sources s ON s.id = c.source_id AND s.version = c.source_version AND s.workspace_id = ?");
    expect(query.text).toContain("opening_privacy_exclusions");
    expect(query.text).toContain("opening_source_versions");
    expect(query.text).toContain("mock_exam");
    expect(query.values).toContain("%100\\%\\_test\\\\x%");
  });

  it("filters privacy exclusions, unavailable versions, and mock_exam sources in list_materials", async () => {
    const { sql, queries } = mockSql([]);
    await executeAgentAppReadTool(sql, scope, "list_materials", JSON.stringify({ courseId: "33333333-3333-4333-8333-333333333333" }));
    expect(queries).toHaveLength(1);
    expect(queries[0]!.text).toContain("s.upload_state = 'uploaded'");
    expect(queries[0]!.text).toContain("opening_privacy_exclusions");
    expect(queries[0]!.text).toContain("opening_source_versions");
    expect(queries[0]!.text).toContain("mock_exam");
  });

  it("excludes expired temporary and unconfirmed candidate memories in list_memories", async () => {
    const { sql, queries } = mockSql([]);
    await executeAgentAppReadTool(sql, scope, "list_memories", "{}");
    expect(queries).toHaveLength(1);
    expect(queries[0]!.text).toContain("kind IN ('confirmed', 'temporary')");
    expect(queries[0]!.text).toContain("(expires_at IS NULL OR expires_at > now())");
  });

  it("scopes courses, notes, cards, and today plan and rejects invalid UUID filters safely", async () => {
    const { sql, queries } = mockSql([]);
    await executeAgentAppReadTool(sql, scope, "list_courses", "{}");
    await executeAgentAppReadTool(sql, scope, "list_notes", "{}");
    await executeAgentAppReadTool(sql, scope, "list_review_cards", "{}");
    await executeAgentAppReadTool(sql, scope, "get_today_plan", "{}");
    expect(queries).toHaveLength(4);
    expect(queries[0]!.text).toContain("m.workspace_id = c.workspace_id");
    expect(queries[1]!.text).toContain("d.lifecycle NOT IN ('archived', 'discarded')");
    expect(queries[2]!.text).toContain("rs.workspace_id = c.workspace_id");
    expect(queries[3]!.text).toContain("FROM opening_tasks");

    expect(await executeAgentAppReadTool(sql, scope, "list_materials", JSON.stringify({ courseId: "not-a-uuid" }))).toEqual([]);
    expect(await executeAgentAppReadTool(sql, scope, "search_material_content", JSON.stringify({ query: "   " }))).toEqual([]);
    expect(await executeAgentAppReadTool(sql, scope, "unknown_tool", "{}")).toEqual({ error: "unknown read tool" });
  });
});
