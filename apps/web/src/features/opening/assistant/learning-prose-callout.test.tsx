import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReplyRevealEnabled } from "./ai-response";
import { LearningProse } from "./learning-prose";

describe("LearningProse multi-format Callouts & settled Jingwei blocks", () => {
  it("renders GFM Callouts as Zero-CLS academic cards while preserving KaTeX, inline code, and ReplyRevealEnabled", () => {
    const md = [
      "> [!类比] 爬山视角",
      "> 把梯度 $\\nabla f$ 想象成最陡上坡方向，就像用 `vector<int>` 追踪最大增量。",
      "",
      "> [!避坑]",
      "> 先核验 $0/0$ 前提，再决定是否使用洛必达法则。",
    ].join("\n");
    const html = renderToStaticMarkup(createElement(LearningProse, { text: md }));
    expect(html).toContain('data-callout-kind="analogy"');
    expect(html).toContain('data-callout-kind="pitfall"');
    expect(html).toContain("生活类比 · 爬山视角");
    expect(html).toContain("vector&lt;int&gt;");
    expect(html).toContain("katex");

    // Closing audit fix: Callouts must keep rendering cleanly under streaming progressive reveal
    const revealHtml = renderToStaticMarkup(
      createElement(ReplyRevealEnabled.Provider, { value: true }, createElement(LearningProse, { text: md })),
    );
    expect(revealHtml).toContain('data-callout-kind="analogy"');
    expect(revealHtml).toContain('data-callout-kind="pitfall"');
    expect(revealHtml).not.toContain("[!避坑]");
  });

  it("defers jingwei-flow SVG upgrade while streaming and renders interactive diagram once settled", () => {
    const md = "```jingwei-flow\n识别信号 → 核验前提 → 等价变换 → 检验边界\n```";
    const streamingHtml = renderToStaticMarkup(createElement(LearningProse, { text: md, isStreaming: true }));
    expect(streamingHtml).not.toContain('data-jingwei-inline="true"');

    const settledHtml = renderToStaticMarkup(createElement(LearningProse, { text: md, isStreaming: false }));
    expect(settledHtml).toContain('data-jingwei-inline="true"');
    expect(settledHtml).toContain("切回文本");
  });

  it("keeps ordinary inline arrow prose undisturbed and gracefully degrades malformed jingwei-scene without raw JSON", () => {
    const inlineArrow = renderToStaticMarkup(
      createElement(LearningProse, { text: "常用顺序：等价无穷小 → 洛必达 → 泰勒展开。", isStreaming: false }),
    );
    expect(inlineArrow).not.toContain('data-jingwei-inline="true"');
    expect(inlineArrow).toContain("等价无穷小 → 洛必达 → 泰勒展开");

    const badScene = renderToStaticMarkup(
      createElement(LearningProse, { text: "```jingwei-scene\n{\"kind\":\"grid_cancel\"}\n```", isStreaming: false }),
    );
    expect(badScene).toContain('data-jingwei-scene-fallback="true"');
    expect(badScene).not.toContain('"grid_cancel"');
  });

  it("renders settled jingwei-scene as lightweight animated SVG player and strips decorative emojis", () => {
    const sceneMd = [
      "先看一眼网格抵消的画面🔒：",
      "",
      "```jingwei-scene",
      JSON.stringify({
        kind: "grid_cancel",
        title: "格林公式：内部共享边抵消",
        grid_n: 3,
        steps: [
          { phase: "subdivide", caption: "把这块闭区域切成九宫格，每个小格都逆时针画一圈箭头。" },
          { phase: "boundary_only", caption: "肚子里所有内边消得干干净净，只剩最外圈边界。" },
        ],
      }),
      "```",
    ].join("\n");

    const streamingHtml = renderToStaticMarkup(createElement(LearningProse, { text: sceneMd, isStreaming: true }));
    expect(streamingHtml).toContain('data-jingwei-scene-pending="true"');
    expect(streamingHtml).not.toContain("🔒");

    const settledHtml = renderToStaticMarkup(createElement(LearningProse, { text: sceneMd, isStreaming: false }));
    expect(settledHtml).toContain('data-jingwei-scene="grid_cancel"');
    expect(settledHtml).toContain("01 / 02");
    expect(settledHtml).toContain("看文字总览");
    expect(settledHtml).not.toContain("🔒");
  });
});
