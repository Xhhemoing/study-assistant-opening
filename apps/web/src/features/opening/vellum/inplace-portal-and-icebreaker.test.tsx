// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceRecord } from "@aistudy/contracts";
import { InplacePortal } from "./inplace-portal";
import { MediumStage } from "./medium-stage";
import { OmniComposer, parseSlashCommand } from "./omni-composer";
import {
  buildIcebreakerPackFromPages,
  extractCandidateSymbolsFromPages,
} from "./pdf-icebreaker";
import type { ReadingSegmentBlock } from "./stage-types";

const SRC_ID = "44444444-4444-4444-8444-444444444444";
const WS_ID = "55555555-5555-4555-8555-555555555555";

const SAMPLE_SOURCE: SourceRecord = {
  id: SRC_ID,
  workspaceId: WS_ID,
  name: "attention-paper.pdf",
  mime: "application/pdf",
  bytes: 102400,
  sha256: "a".repeat(64),
  version: 2,
  uploadState: "uploaded",
  parseState: "ready",
  error: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("90s Icebreaker, InplacePortal, MediumStage & OmniComposer", () => {
  it("extracts <=3 symbol anchors from first 3 pages and renders the exact Kyoto Vellum 90s icebreaker micro-copy", async () => {
    const pages = [
      {
        page: 1,
        segId: "p1-s1",
        text: "其中 α 表示缩放步长；令 λ 为正则化权重系数。",
      },
      {
        page: 2,
        segId: "p2-s1",
        text: "where ε denotes the excised hole radius around the singularity, and σ denotes standard deviation.",
      },
      {
        page: 4,
        segId: "p4-s1",
        text: "其中 Ω 表示第 4 页才出现的大写符号，不应进入前 3 页破冰集。",
      },
    ];

    const extracted = extractCandidateSymbolsFromPages(pages);
    expect(extracted.length).toBeLessThanOrEqual(3);
    expect(extracted.map((s) => s.symbol)).not.toContain("Ω");

    const pack = buildIcebreakerPackFromPages({
      sourceId: SRC_ID,
      sourceVersion: 2,
      pages,
    });
    expect(pack.status).toBe("ready");
    expect(pack.symbols.length).toBeLessThanOrEqual(3);
    expect(pack.starterBlindCard).not.toBeNull();

    // Scan with 0 characters -> skipped
    const skippedPack = buildIcebreakerPackFromPages({
      sourceId: SRC_ID,
      sourceVersion: 2,
      pages: [{ page: 1, segId: "p1", text: "   \n  " }],
    });
    expect(skippedPack.status).toBe("skipped");
    expect(skippedPack.symbols).toHaveLength(0);
    expect(skippedPack.starterBlindCard).toBeNull();

    const onStartStarterBlindCard = vi.fn();
    const blocks: ReadingSegmentBlock[] = [
      {
        segId: "p1-s1",
        page: 1,
        kind: "paragraph",
        sourceText: "其中 α 表示缩放步长；令 λ 为正则化权重系数。",
        translatedText: "Here α is the step size and λ is the regularization weight.",
      },
    ];

    await act(async () =>
      root.render(
        createElement(MediumStage, {
          source: SAMPLE_SOURCE,
          subMode: "reading",
          bilingual: true,
          anchor: { srcId: SRC_ID, page: 1, segId: "p1-s1" },
          blocks,
          icebreaker: pack,
          onSubModeChange: vi.fn(),
          onBilingualChange: vi.fn(),
          onAnchorChange: vi.fn(),
          onStartStarterBlindCard,
        }),
      ),
    );

    const header = host.querySelector('[data-medium-stage-header="true"]')!;
    expect(header.className).toContain("h-9");
    expect(host.querySelector('[data-stage-submode-tab="original"]')?.textContent).toContain("原页");
    expect(host.querySelector('[data-stage-submode-tab="reading"]')?.textContent).toContain("精读");
    expect(host.querySelector('[data-stage-submode-tab="graph"]')?.textContent).toContain("图谱");

    const banner = host.querySelector('[data-icebreaker-banner="true"]')!;
    expect(banner.textContent).toContain(
      "前 3 页核心符号已织好透视锚点，点任意希腊字母即看前文定义。",
    );

    const blindBtn = host.querySelector<HTMLButtonElement>('[data-starter-blind-card-button="true"]')!;
    await act(async () => blindBtn.click());
    expect(onStartStarterBlindCard).toHaveBeenCalledWith(pack.starterBlindCard);
    expect(host.querySelectorAll("[style]").length).toBe(0);
  });

  it("enforces zero-hover portal activation, Tier-1 micro-lab switching, LaTeX copy fallback, IME protection, and single-step Esc focus restore", async () => {
    vi.useFakeTimers();

    const pack = buildIcebreakerPackFromPages({
      sourceId: SRC_ID,
      sourceVersion: 2,
      pages: [
        { page: 1, segId: "p1-s1", text: "其中 α 表示学习率缩放因子。" },
      ],
    });
    const blocks: ReadingSegmentBlock[] = [
      {
        segId: "p1-s1",
        page: 1,
        kind: "paragraph",
        sourceText: "其中 α 表示学习率缩放因子。",
      },
      {
        segId: "p1-eq1",
        page: 1,
        kind: "display_equation",
        eqHash: "aaaa1111",
        sourceText: "Attention(Q,K,V) = softmax(Q K^T / sqrt(d_k)) V",
        latex: "\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(QK^T/\\sqrt{d_k})V",
      },
      {
        segId: "p1-eq2",
        page: 1,
        kind: "display_equation",
        eqHash: "bbbb2222",
        sourceText: "E = m c^2",
        latex: "E = mc^2",
      },
    ];

    const outerEscapeListener = vi.fn();
    document.addEventListener("keydown", outerEscapeListener);

    await act(async () =>
      root.render(
        createElement(MediumStage, {
          source: SAMPLE_SOURCE,
          subMode: "reading",
          bilingual: false,
          anchor: { srcId: SRC_ID, page: 1, segId: "p1-s1" },
          blocks,
          icebreaker: pack,
          onSubModeChange: vi.fn(),
          onBilingualChange: vi.fn(),
          onAnchorChange: vi.fn(),
        }),
      ),
    );

    const symbolBtn = host.querySelector<HTMLButtonElement>('button[data-symbol-portal]')!;
    expect(symbolBtn).not.toBeNull();

    // Hovering for 500ms must open ZERO portal
    await act(async () => {
      symbolBtn.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      symbolBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(500);
    });
    expect(host.querySelector("[data-inplace-portal]")).toBeNull();

    // Click opens InplacePortal
    await act(async () => {
      symbolBtn.focus();
      symbolBtn.click();
    });
    expect(host.querySelector('[data-inplace-portal="symbol"]')).not.toBeNull();

    // IME composing Escape (isComposing: true or keyCode: 229) must NOT close portal
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }),
      );
      const evt229 = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      Object.defineProperty(evt229, "keyCode", { value: 229 });
      document.dispatchEvent(evt229);
    });
    expect(host.querySelector('[data-inplace-portal="symbol"]')).not.toBeNull();

    // Normal single Escape closes ONLY InplacePortal, stops propagation to outer shell, and restores focus
    outerEscapeListener.mockClear();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(host.querySelector("[data-inplace-portal]")).toBeNull();
    expect(document.activeElement).toBe(symbolBtn);
    expect(outerEscapeListener).not.toHaveBeenCalled();

    // Open Attention Tier-1 equation micro-lab and toggle d_k = 4 | 64 | 512
    const eq1Btn = host.querySelector<HTMLButtonElement>('[data-equation-portal-trigger="p1-eq1"]')!;
    await act(async () => eq1Btn.click());
    expect(host.querySelector('[data-tier1-lab="attention-eq1"]')).not.toBeNull();
    const dk512Btn = host.querySelector<HTMLButtonElement>('[data-dk-option="512"]')!;
    await act(async () => dk512Btn.click());
    expect(dk512Btn.getAttribute("aria-pressed")).toBe("true");

    // Non-preset equation falls back gracefully with Copy LaTeX button
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const eq2Btn = host.querySelector<HTMLButtonElement>('[data-equation-portal-trigger="p1-eq2"]')!;
    await act(async () => eq2Btn.click());
    expect(host.querySelector("[data-tier1-lab]")).toBeNull();
    const copyBtn = host.querySelector<HTMLButtonElement>('[data-copy-latex-button="true"]')!;
    expect(copyBtn.textContent).toContain("复制 LaTeX");
    await act(async () => copyBtn.click());
    expect(writeText).toHaveBeenCalledWith("E = mc^2");

    document.removeEventListener("keydown", outerEscapeListener);
  });

  it("triggers 5000ms bilingual dwell exposure heartbeat only when not in prefetchMode", async () => {
    vi.useFakeTimers();
    const onHeartbeat = vi.fn();

    // Prefetch mode -> skipped
    await act(async () =>
      root.render(
        createElement(MediumStage, {
          source: SAMPLE_SOURCE,
          subMode: "reading",
          bilingual: true,
          prefetchMode: true,
          anchor: { srcId: SRC_ID, page: 1 },
          blocks: [{ segId: "p1", page: 1, kind: "paragraph", sourceText: "A", translatedText: "甲" }],
          onSubModeChange: vi.fn(),
          onBilingualChange: vi.fn(),
          onAnchorChange: vi.fn(),
          onBilingualExposureHeartbeat: onHeartbeat,
        }),
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(onHeartbeat).not.toHaveBeenCalled();

    // Active bilingual reading -> fires once at 5000ms
    await act(async () =>
      root.render(
        createElement(MediumStage, {
          source: SAMPLE_SOURCE,
          subMode: "reading",
          bilingual: true,
          prefetchMode: false,
          anchor: { srcId: SRC_ID, page: 2 },
          blocks: [{ segId: "p2", page: 2, kind: "paragraph", sourceText: "B", translatedText: "乙" }],
          onSubModeChange: vi.fn(),
          onBilingualChange: vi.fn(),
          onAnchorChange: vi.fn(),
          onBilingualExposureHeartbeat: onHeartbeat,
        }),
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(4999);
    });
    expect(onHeartbeat).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(onHeartbeat).toHaveBeenCalledWith({
      sourceId: SRC_ID,
      version: 2,
      page: 2,
      dwellMs: 5000,
    });
  });

  it("renders Green's singularity Tier-1 lab in InplacePortal with radius switcher", async () => {
    await act(async () =>
      root.render(
        createElement(InplacePortal, {
          payload: {
            kind: "equation",
            eqHash: "cccc3333",
            latex: "\\oint_C P\\,dx + Q\\,dy = 2\\pi",
            anchor: { srcId: SRC_ID, page: 1 },
            presetLabId: "greens-singularity",
          },
          onClose: vi.fn(),
        }),
      ),
    );

    expect(host.querySelector('[data-tier1-lab="greens-singularity"]')).not.toBeNull();
    const rBtn = host.querySelector<HTMLButtonElement>('[data-greens-radius="0.25"]')!;
    await act(async () => rBtn.click());
    expect(rBtn.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("2π");
  });

  it("parses /steer and /skill commands, disables OmniComposer with explicit sealed micro-copy, and hides mobile capsule on soft keyboard", async () => {
    expect(parseSlashCommand("/steer 只看第 3 章")).toEqual({
      kind: "steer",
      name: "steer",
      body: "只看第 3 章",
    });
    expect(parseSlashCommand("/quiz 格林公式")).toEqual({
      kind: "skill",
      name: "quiz",
      body: "格林公式",
    });
    expect(parseSlashCommand("普通提问")).toEqual({
      kind: "none",
      body: "普通提问",
    });

    // Sealed mode explicit gray-out
    await act(async () =>
      root.render(
        createElement(OmniComposer, {
          variant: "margin",
          draftKey: "sealed-test",
          sealedMode: true,
          context: [],
          availableContext: [],
          onAddContext: vi.fn(),
          onRemoveContext: vi.fn(),
          onDispatch: vi.fn(async () => undefined),
        }),
      ),
    );

    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    const submitBtn = host.querySelector<HTMLButtonElement>('[data-omni-submit="true"]')!;
    expect(textarea.disabled).toBe(true);
    expect(submitBtn.disabled).toBe(true);
    expect(host.querySelector('[data-omni-sealed-notice="true"]')?.textContent).toContain(
      "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。",
    );
    expect(host.querySelectorAll("[style]").length).toBe(0);

    // Mobile variant yields on visualViewport soft keyboard shrink (200px)
    const listeners = new Map<string, Set<EventListener>>();
    const mockVisualViewport = {
      height: 844,
      width: 390,
      addEventListener: (type: string, cb: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: EventListener) => {
        listeners.get(type)?.delete(cb);
      },
    };
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
    Object.defineProperty(window, "visualViewport", {
      value: mockVisualViewport,
      configurable: true,
    });

    await act(async () =>
      root.render(
        createElement(OmniComposer, {
          variant: "mobile",
          draftKey: "mobile-test",
          sealedMode: false,
          context: [],
          availableContext: [],
          onAddContext: vi.fn(),
          onRemoveContext: vi.fn(),
          onDispatch: vi.fn(async () => undefined),
        }),
      ),
    );

    expect(host.querySelector('[data-omni-mobile-capsule="true"]')).not.toBeNull();

    // Shrink visualViewport height by 200px -> mobile capsule hides cleanly
    mockVisualViewport.height = 644;
    await act(async () => {
      for (const cb of listeners.get("resize") ?? []) {
        cb(new Event("resize"));
      }
    });
    expect(host.querySelector('[data-omni-mobile-capsule="true"]')).toBeNull();
  });
});
