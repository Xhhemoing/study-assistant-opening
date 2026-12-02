import { describe, expect, it } from "vitest";
import {
  agentAppReadTools,
  escapeSqlLikePattern,
  parseOptionalUuidFilter,
  parseRawToolArguments,
} from "./agent-app-tools";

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

  it("rejects non-string or malformed UUID filters instead of broadening queries", () => {
    expect(parseOptionalUuidFilter(undefined)).toEqual({ ok: true, value: null });
    expect(parseOptionalUuidFilter("")).toEqual({ ok: true, value: null });
    expect(parseOptionalUuidFilter("11111111-1111-4111-8111-111111111111")).toEqual({
      ok: true,
      value: "11111111-1111-4111-8111-111111111111",
    });
    expect(parseOptionalUuidFilter(12345)).toEqual({ ok: false });
    expect(parseOptionalUuidFilter({ id: "11111111-1111-4111-8111-111111111111" })).toEqual({ ok: false });
    expect(parseOptionalUuidFilter(["11111111-1111-4111-8111-111111111111"])).toEqual({ ok: false });
    expect(parseOptionalUuidFilter("not-a-uuid")).toEqual({ ok: false });
  });

  it("escapes SQL ILIKE wildcards and parses JSON object arguments safely", () => {
    expect(escapeSqlLikePattern("100%_test\\x")).toBe("100\\%\\_test\\\\x");
    expect(parseRawToolArguments('{"query":"limit"}')).toEqual({ query: "limit" });
    expect(parseRawToolArguments("[]")).toBeNull();
    expect(parseRawToolArguments("{bad")).toBeNull();
  });
});
