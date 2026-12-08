import { describe, expect, it } from "vitest";
import {
  findForbiddenJargon,
  FORBIDDEN_DEFAULT_JARGON,
  getVellumCopy,
  isDevToolsEnabled,
  VELLUM_COPY,
} from "./vellum-copy";

function collectLeafStrings(value: unknown, path = ""): Array<{ path: string; text: string }> {
  if (typeof value === "string") {
    return [{ path, text: value }];
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) =>
      collectLeafStrings(child, path ? `${path}.${key}` : key),
    );
  }
  return [];
}

describe("vellum-copy", () => {
  it("matches Master Bible Ch. 8.3 zh-CN micro-copy verbatim", () => {
    const zh = getVellumCopy("zh-CN").micro;
    expect(zh).toEqual({
      coldStartNote:
        "暂未备好资料？3 秒打开内置精读，亲手拉动活体公式。",
      uploadIcebreaker90s:
        "前 3 页核心符号已织好透视锚点，点任意希腊字母即看前文定义。",
      hollowRingHint:
        "已记为受助速览；24 小时后换道冷变式，等你亲手落实印。",
      microProbe15s:
        "核心机制已抓准！只差一步边界前提：若此处奇点在域内还成立吗？",
      exam48hAmberSeal:
        "热态通关 · 考场作答把握已就绪（考后满 24h 复核转长期青瓷实印）。",
      sealedCompanionDisabled:
        "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。",
      honestFastDowngrade:
        "深度推演席位已满，当前为轻量速览模式；复杂证明建议加墨或明日再推。",
      shareCardFooter:
        "我已零提示独立印证此题 · 扫码免登录，挑战同源变式",
    });
  });

  it("matches Master Bible Ch. 8.3 en micro-copy verbatim", () => {
    const en = getVellumCopy("en").micro;
    expect(en).toEqual({
      coldStartNote:
        "No file handy? Open a 3-second interactive paper and move the math yourself.",
      uploadIcebreaker90s:
        "Key symbols in pages 1–3 are linked—tap any notation to see its definition in place.",
      hollowRingHint:
        "Marked as assisted · A fresh blind variant unlocks in 24h to seal it for real.",
      microProbe15s:
        "Core mechanism nailed! One quick boundary check: does it still hold if the singularity lies inside?",
      exam48hAmberSeal:
        "Exam-ready amber seal · Short-term mastery confirmed (re-verify in 24h for a permanent celadon seal).",
      sealedCompanionDisabled:
        "Sealed recall in progress — companion and sandbox pause until you submit.",
      honestFastDowngrade:
        "Deep-reasoning allowance reached. Now in fast-overview mode; top up for rigorous proofs.",
      shareCardFooter:
        "Sealed blind with zero hints · Scan to try a fresh variant (no login required)",
    });
  });

  it("contains zero forbidden engineering jargon in default zh-CN and en dictionaries", () => {
    expect(FORBIDDEN_DEFAULT_JARGON).toEqual([
      "0117",
      "0113",
      "JSONRPC",
      "privacy_epoch",
      "Checkpoint",
    ]);

    for (const locale of ["zh-CN", "en"] as const) {
      const entries = collectLeafStrings(VELLUM_COPY[locale], locale);
      expect(entries.length).toBeGreaterThan(20);
      for (const { path, text } of entries) {
        const hits = findForbiddenJargon(text);
        expect(hits, `Forbidden jargon found at ${path}: ${text}`).toEqual([]);
      }
    }
  });

  it("provides GB 45438 AI disclosure labels in both locales", () => {
    expect(getVellumCopy("zh-CN").disclosure.gb45438Badge).toBe("AI 辅助生成");
    expect(getVellumCopy("zh-CN").disclosure.gb45438AriaLabel).toContain("GB 45438");
    expect(getVellumCopy("en").disclosure.gb45438Badge).toBe("AI-assisted content");
    expect(getVellumCopy("en").disclosure.gb45438AriaLabel).toContain("GB 45438");
  });

  it("enables dev tools strictly when ?dev=1 is present", () => {
    expect(isDevToolsEnabled("?dev=1")).toBe(true);
    expect(isDevToolsEnabled("foo=bar&dev=1")).toBe(true);
    expect(isDevToolsEnabled(new URLSearchParams("dev=1"))).toBe(true);
    expect(isDevToolsEnabled({ dev: "1" })).toBe(true);
    expect(isDevToolsEnabled({ dev: ["0", "1"] })).toBe(true);

    expect(isDevToolsEnabled(undefined)).toBe(false);
    expect(isDevToolsEnabled(null)).toBe(false);
    expect(isDevToolsEnabled("")).toBe(false);
    expect(isDevToolsEnabled("?dev=0")).toBe(false);
    expect(isDevToolsEnabled("?dev=true")).toBe(false);
    expect(isDevToolsEnabled("?dev=2")).toBe(false);
    expect(isDevToolsEnabled({ dev: "0" })).toBe(false);
  });
});
