// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OPENING_LOCALE,
  OPENING_LOCALE_STORAGE_KEY,
  getOpeningCopy,
  openingHtmlLang,
  openingLocaleBootstrap,
  parseOpeningLocale,
  readOpeningLocale,
  resetOpeningLocale,
  setOpeningLocale,
  subscribeOpeningLocale,
  useOpeningLocale,
} from "./opening-copy";
import { TeachingGoalGuidance } from "./teaching/goal-guidance";
import { SaveSnippetDialog } from "./assistant/save-snippet-dialog";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetOpeningLocale();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetOpeningLocale();
  vi.restoreAllMocks();
});

describe("opening-copy bilingual dictionary & locale store", () => {
  it("unifies the six canonical product terms and four factual badges in zh and en", () => {
    const zh = getOpeningCopy("zh");
    const en = getOpeningCopy("en");
    expect(zh.terms).toEqual({
      practiceSets: "专项练习",
      explainItBack: "讲给我听",
      downloadForReview: "下载复习",
      currentGoal: "本次目标",
      viewSource: "查看原文",
      correctRecord: "更正记录",
    });
    expect(en.terms).toEqual({
      practiceSets: "Practice sets",
      explainItBack: "Explain it back",
      downloadForReview: "Download for review",
      currentGoal: "Current goal",
      viewSource: "View source",
      correctRecord: "Correct record",
    });
    expect(zh.learnerState.badges).toEqual({
      unverified: ["○", "尚未验证"],
      practiced: ["◔", "练过"],
      independent: ["◕", "独立做对"],
      retained: ["●", "隔后仍会"],
    });
    expect(en.learnerState.badges).toEqual({
      unverified: ["○", "Not yet verified"],
      practiced: ["◔", "Practiced"],
      independent: ["◕", "Solved solo"],
      retained: ["●", "Retained"],
    });
    expect([zh.learnerState.reviewDueReminder, zh.learnerState.materialsUpdatedReminder]).toEqual(["久未复习", "资料已更新"]);
    expect([en.learnerState.reviewDueReminder, en.learnerState.materialsUpdatedReminder]).toEqual(["Due for review", "Source updated"]);
  });

  it("defaults to zh, persists switches, syncs <html lang>, and notifies subscribers", () => {
    expect(DEFAULT_OPENING_LOCALE).toBe("zh");
    expect(readOpeningLocale()).toBe("zh");
    expect(openingHtmlLang("zh")).toBe("zh-CN");
    expect(openingHtmlLang("en")).toBe("en");
    expect(parseOpeningLocale("fr")).toBe("zh");
    expect(parseOpeningLocale("en")).toBe("en");
    expect(openingLocaleBootstrap).toContain(OPENING_LOCALE_STORAGE_KEY);

    const seen: string[] = [];
    const unsubscribe = subscribeOpeningLocale((locale) => seen.push(locale));
    try {
      expect(setOpeningLocale("en")).toEqual({ locale: "en", persisted: true });
      expect(localStorage.getItem(OPENING_LOCALE_STORAGE_KEY)).toBe("en");
      expect(document.documentElement.lang).toBe("en");
      expect(seen).toEqual(["en"]);

      window.dispatchEvent(new StorageEvent("storage", { key: OPENING_LOCALE_STORAGE_KEY, newValue: "zh" }));
      expect(readOpeningLocale()).toBe("zh");
      expect(document.documentElement.lang).toBe("zh-CN");
      expect(seen).toEqual(["en", "zh"]);
    } finally {
      unsubscribe();
    }
  });

  it("keeps live locale switching working when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota", "QuotaExceededError");
    });
    expect(setOpeningLocale("en")).toEqual({ locale: "en", persisted: false });
    expect(readOpeningLocale()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("renders zh during SSR to avoid hydration mismatch and updates live in mounted components", async () => {
    setOpeningLocale("en");
    function Probe() {
      const { locale, copy } = useOpeningLocale();
      return createElement("p", { "data-locale": locale }, `${copy.terms.practiceSets} / ${copy.terms.correctRecord}`);
    }
    expect(renderToStaticMarkup(createElement(Probe))).toContain("专项练习 / 更正记录");

    await act(async () => root.render(createElement(Probe)));
    expect(host.querySelector("p")?.getAttribute("data-locale")).toBe("en");
    expect(host.textContent).toBe("Practice sets / Correct record");

    await act(async () => {
      setOpeningLocale("zh");
    });
    expect(host.querySelector("p")?.getAttribute("data-locale")).toBe("zh");
    expect(host.textContent).toBe("专项练习 / 更正记录");
  });

  it("renders TeachingGoalGuidance and SaveSnippetDialog receipts in zh and en", async () => {
    for (const method of ["show", "showModal"]) {
      Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.setAttribute("open", ""); } });
    }
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });

    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(TeachingGoalGuidance, {
            focus: {
              skillLabel: "Eigenvalues",
              requirementKey: "req-1",
              activityKind: "targeted_explain",
              reasonCode: "verified_incorrect",
              focusObservationId: null,
              recentAssistance: [],
              strategyVersion: "course-route-1",
              goalContext: {
                mode: "exam",
                reasonCode: "deadline_near",
                targetDate: "2026-12-02",
                daysRemaining: 3,
                priority: 1,
                prerequisiteBudgetMinutes: 15,
              },
            },
          }),
          createElement(SaveSnippetDialog, {
            draft: {
              input: {
                title: "Eigenvalues",
                text: "Key derivation note.",
                provenanceId: "33333333-3333-4333-8333-333333333333",
              },
            },
            api: { createSnippet: vi.fn(async () => ({ documentId: "44444444-4444-4444-8444-444444444444" })) },
            onClose: () => undefined,
          }),
        ),
      );
    });

    expect(host.querySelector('aside[aria-label="本次目标"]')).not.toBeNull();
    expect(host.textContent).toContain("确认保存为笔记");

    await act(async () => {
      setOpeningLocale("en");
    });

    expect(host.querySelector('aside[aria-label="Current goal"]')).not.toBeNull();
    expect(host.textContent).toContain("This session focuses on practice and essential explanations");
    expect(host.textContent).toContain("Save conversation snippet");
    expect(host.textContent).toContain("Save as note");
  });
});
