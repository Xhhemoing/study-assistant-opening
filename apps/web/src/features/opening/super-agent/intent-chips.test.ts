import { describe, expect, it } from "vitest";
import type { OpeningLocale } from "../opening-copy";
import {
  getSuperAgentHeaderCopy,
  getSuperAgentIntentChips,
  isSafeOpeningHref,
  MAX_INTENT_CHIPS_PER_MODE,
  type SuperAgentMode,
} from "./intent-chips";

const MODES: readonly SuperAgentMode[] = ["today", "agent"];
const LOCALES: readonly OpeningLocale[] = ["zh", "en"];
const FORBIDDEN_JARGON = ["双账本", "E0", "E2", "Brier", "KST", "Super-Agent"];

describe("super-agent intent-chips model", () => {
  it.each(
    MODES.flatMap(mode => LOCALES.map(locale => ({ mode, locale }))),
  )("returns exactly 4 valid, non-empty chips for $mode ($locale)", ({ mode, locale }) => {
    const chips = getSuperAgentIntentChips(mode, locale);
    expect(chips).toHaveLength(MAX_INTENT_CHIPS_PER_MODE);
    expect(chips.length).toBeLessThanOrEqual(4);

    const ids = new Set(chips.map(chip => chip.id));
    expect(ids.size).toBe(chips.length);

    const prefillChips = chips.filter(chip => chip.kind === "prefill");
    const navigateChips = chips.filter(chip => chip.kind === "navigate");
    expect(prefillChips).toHaveLength(2);
    expect(navigateChips).toHaveLength(2);

    for (const chip of chips) {
      expect(chip.label.trim().length).toBeGreaterThan(0);
      if (chip.kind === "prefill") {
        expect(chip.prompt.trim().length).toBeGreaterThan(0);
      } else {
        expect(chip.kind).toBe("navigate");
        expect(isSafeOpeningHref(chip.href)).toBe(true);
        expect(chip.href.startsWith("/opening/")).toBe(true);
      }
    }
  });

  it("maps flagship studio and knowledge map shortcuts to their exact /opening/ routes", () => {
    for (const locale of LOCALES) {
      const todayNavHrefs = getSuperAgentIntentChips("today", locale)
        .filter(chip => chip.kind === "navigate")
        .map(chip => chip.href);
      expect(todayNavHrefs).toEqual([
        "/opening/courses/cartridges/stack-408",
        "/opening/courses/cartridges",
      ]);

      const agentNavHrefs = getSuperAgentIntentChips("agent", locale)
        .filter(chip => chip.kind === "navigate")
        .map(chip => chip.href);
      expect(agentNavHrefs).toEqual([
        "/opening/map",
        "/opening/courses/cartridges",
      ]);
    }
  });

  it("distinguishes today and agent header subtitles without internal engineering jargon", () => {
    for (const locale of LOCALES) {
      const todayHeader = getSuperAgentHeaderCopy("today", locale);
      const agentHeader = getSuperAgentHeaderCopy("agent", locale);

      expect(todayHeader.title.trim().length).toBeGreaterThan(0);
      expect(todayHeader.subtitle.trim().length).toBeGreaterThan(0);
      expect(todayHeader.chipsAriaLabel.trim().length).toBeGreaterThan(0);

      expect(agentHeader.title.trim().length).toBeGreaterThan(0);
      expect(agentHeader.subtitle.trim().length).toBeGreaterThan(0);
      expect(agentHeader.chipsAriaLabel.trim().length).toBeGreaterThan(0);

      expect(todayHeader.subtitle).not.toBe(agentHeader.subtitle);

      const combinedCopy = [
        todayHeader.title,
        todayHeader.subtitle,
        agentHeader.title,
        agentHeader.subtitle,
        ...getSuperAgentIntentChips("today", locale).map(chip =>
          chip.kind === "prefill" ? `${chip.label} ${chip.prompt}` : chip.label,
        ),
        ...getSuperAgentIntentChips("agent", locale).map(chip =>
          chip.kind === "prefill" ? `${chip.label} ${chip.prompt}` : chip.label,
        ),
      ].join(" ");

      for (const jargon of FORBIDDEN_JARGON) {
        expect(combinedCopy).not.toContain(jargon);
      }
    }
  });

  it("elevates external AI blind-check as the leading agent intent chip in zh and en", () => {
    const zhFirst = getSuperAgentIntentChips("agent", "zh")[0];
    const enFirst = getSuperAgentIntentChips("agent", "en")[0];
    expect(zhFirst).toMatchObject({
      id: "agent-external-ai-blind-check",
      kind: "prefill",
      icon: "sparkles",
      label: "贴一段豆包/GPT 讲解，用 2 道无提示题验真懂",
    });
    expect(enFirst).toMatchObject({
      id: "agent-external-ai-blind-check",
      kind: "prefill",
      icon: "sparkles",
      label: "Paste a ChatGPT explanation — test with 2 hint-free questions",
    });
  });

  it("guards safe internal /opening/ routes and rejects unsafe or external hrefs", () => {
    expect(isSafeOpeningHref("/opening/map")).toBe(true);
    expect(isSafeOpeningHref("/opening/courses/cartridges/stack-408")).toBe(true);

    expect(isSafeOpeningHref("/opening/")).toBe(false);
    expect(isSafeOpeningHref("/opening")).toBe(false);
    expect(isSafeOpeningHref("/login")).toBe(false);
    expect(isSafeOpeningHref("https://example.com/opening/map")).toBe(false);
    expect(isSafeOpeningHref("//evil.example/opening/map")).toBe(false);
    expect(isSafeOpeningHref("/opening//map")).toBe(false);
    expect(isSafeOpeningHref("/opening/../settings")).toBe(false);
    expect(isSafeOpeningHref("/opening/%2e%2e/settings")).toBe(false);
    expect(isSafeOpeningHref("/opening/map%5cadmin")).toBe(false);
    expect(isSafeOpeningHref("/opening/map\\admin")).toBe(false);
    expect(isSafeOpeningHref("/opening/map?next=/evil")).toBe(false);
    expect(isSafeOpeningHref("/opening/map#frag")).toBe(false);
    expect(isSafeOpeningHref("/opening/map bad")).toBe(false);
    expect(isSafeOpeningHref("/opening/map\n")).toBe(false);
    expect(isSafeOpeningHref("/opening/map\r\n")).toBe(false);
    expect(isSafeOpeningHref("/opening/map\u0000")).toBe(false);
    expect(isSafeOpeningHref("/opening/map\u001f")).toBe(false);
  });
});
