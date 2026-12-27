import { describe, expect, it } from "vitest";
import { openingAliasHref, workspaceFromTry } from "./legacy-routes";

describe("retained route aliases", () => {
  it("preserves duplicate filters and pinned source positions", () => {
    const href = openingAliasHref("/opening/library", { source: "source-a", version: "0", page: "3", tag: ["linear", "复习"], empty: "" });
    const url = new URL(href, "https://study.invalid");
    expect(url.pathname).toBe("/opening/library");
    expect(url.searchParams.getAll("tag")).toEqual(["linear", "复习"]);
    expect(url.searchParams.get("version")).toBe("0");
    expect(url.searchParams.get("page")).toBe("3");
    expect(url.searchParams.get("empty")).toBe("");
  });
  it("keeps a pinned page but never starts an automatic task from a retired demo tab", () => {
    const search = { tab: "agent", source: "src", page: "2", analyze: "1", arbitrary: "no", run: "run", qr: "qr" };
    expect(workspaceFromTry(search, true)).toBe("/opening/agent?source=src&page=2");
  });

  it("encodes return addresses as data and keeps an empty alias simple", () => {
    const target = "/opening/courses/course-a?tab=progress&task=task-a";
    expect(new URL(openingAliasHref("/opening/settings", { returnTo: target }), "https://study.invalid").searchParams.get("returnTo")).toBe(target);
    expect(openingAliasHref("/opening/settings", {})).toBe("/opening/settings");
  });
});
