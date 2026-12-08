import { describe, expect, it } from "vitest";
import {
  PALETTE_COMMANDS,
  SEARCH_DEBOUNCE_MS,
  filterPaletteCommands,
  getPaletteKeyAction,
  getNextPaletteIndex,
} from "./command-palette-model";

describe("command palette keyboard model", () => {
  it("filters pages by label, description, or route without inventing content hits", () => {
    expect(filterPaletteCommands("高级").map((command) => command.id)).toEqual(["settings-advanced"]);
    expect(filterPaletteCommands("备份").map((command) => command.id)).toEqual(["settings-advanced"]);
    expect(filterPaletteCommands("/OPENING/ASSISTANT").map((command) => command.id)).toEqual(["assistant"]);
    expect(filterPaletteCommands("不存在的内容关键词")).toEqual([]);
    expect(filterPaletteCommands("  ")).toHaveLength(PALETTE_COMMANDS.length);
  });
  it("maps navigation, selection, and dismissal keys", () => {
    expect(getPaletteKeyAction("ArrowDown")).toBe("next");
    expect(getPaletteKeyAction("ArrowUp")).toBe("previous");
    expect(getPaletteKeyAction("Enter")).toBe("select");
    expect(getPaletteKeyAction("Escape")).toBe("close");
    expect(getPaletteKeyAction("a")).toBe("none");
    expect(getPaletteKeyAction("Enter", true)).toBe("none");
  });

  it("wraps the active option while navigating", () => {
    expect(getNextPaletteIndex(0, "previous", 3)).toBe(2);
    expect(getNextPaletteIndex(2, "next", 3)).toBe(0);
    expect(getNextPaletteIndex(1, "next", 0)).toBe(-1);
  });

  it("keeps the Opening learning loop in the default palette and hides demoted entries", () => {
    const ids = PALETTE_COMMANDS.map((command) => command.id);
    expect(ids).toEqual(expect.arrayContaining([
      "open-agent",
      "new-course",
      "upload-material",
      "sprint",
      "today",
      "assistant",
      "notes",
      "courses",
      "cards",
      "opening-review",
      "materials",
      "connections",
      "search",
      "settings",
      "settings-advanced",
    ]));
    expect(ids).not.toContain("explore");
    expect(ids).not.toContain("new-exploration");
    expect(ids).not.toContain("marketplace");
    expect(ids).not.toContain("exams");
    expect(ids).not.toContain("new-goal");
    expect(ids).not.toContain("new-note");
    expect(ids).not.toContain("learn");
    expect(ids).not.toContain("library");
    expect(ids).not.toContain("goals");
    expect(ids).toContain("review");
    expect(ids).toContain("sprint");
    expect(ids).not.toContain("export");
    expect(PALETTE_COMMANDS.filter((command) => command.kind === "command").map((command) => command.id)).toEqual([
      "open-agent",
      "new-course",
      "upload-material",
      "sprint",
    ]);
    expect(SEARCH_DEBOUNCE_MS).toBe(150);
    expect(PALETTE_COMMANDS.filter((command) => command.kind === "page").map((command) => command.href)).toEqual(expect.arrayContaining([
      "/opening/today",
      "/opening/assistant",
      "/opening/library?tab=notes",
      "/opening/courses",
      "/opening/review?tab=cards",
      "/opening/review",
      "/opening/suggestions",
      "/opening/library?tab=materials",
      "/opening/settings/connections",
      "/opening/search",
      "/opening/settings",
      "/opening/settings/advanced",
    ]));
    expect(PALETTE_COMMANDS.find((command) => command.id === "materials")?.label).toBe("材料");
  });
});
