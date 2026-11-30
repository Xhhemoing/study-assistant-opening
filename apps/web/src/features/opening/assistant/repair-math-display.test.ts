import { describe, expect, it } from "vitest";
import { repairMathForDisplay } from "./repair-math-display";

describe("repairMathForDisplay", () => {
  it("converts LaTeX \\[...\\] and \\(...\\) delimiters without double-wrapping", () => {
    expect(repairMathForDisplay("由 \\(E = mc^2\\) 与 \\(a + b = c\\) 可得结论。")).toEqual({
      text: "由 $E = mc^2$ 与 $a + b = c$ 可得结论。",
      repaired: true,
    });
    expect(repairMathForDisplay("推导结果：\\[x^2 + y^2 = r^2\\] 证毕。")).toEqual({
      text: "推导结果：\n$$\nx^2 + y^2 = r^2\n$$\n证毕。",
      repaired: true,
    });
    const alreadyWrapped = "$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$";
    expect(repairMathForDisplay(alreadyWrapped)).toEqual({ text: alreadyWrapped, repaired: false });
    expect(repairMathForDisplay("$$\\[a + b\\]$$")).toEqual({ text: "$$\na + b\n$$", repaired: true });
  });

  it("wraps bare block math environments while skipping environments already inside math", () => {
    expect(repairMathForDisplay("化简得：\n\\begin{aligned}\na &= 1 \\\\\nb &= 2\n\\end{aligned}")).toEqual({
      text: "化简得：\n$$\n\\begin{aligned}\na &= 1 \\\\\nb &= 2\n\\end{aligned}\n$$",
      repaired: true,
    });
    expect(repairMathForDisplay("\\begin{cases}\nx, & x \\ge 0 \\\\\n-x, & x < 0\n\\end{cases}")).toEqual({
      text: "$$\n\\begin{cases}\nx, & x \\ge 0 \\\\\n-x, & x < 0\n\\end{cases}\n$$",
      repaired: true,
    });
    const inDisplay = "$$\n\\begin{aligned}\nx &= 1\n\\end{aligned}\n$$";
    expect(repairMathForDisplay(inDisplay)).toEqual({ text: inDisplay, repaired: false });
    const inInline = "设矩阵 $M = \\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}$。";
    expect(repairMathForDisplay(inInline)).toEqual({ text: inInline, repaired: false });
    expect(repairMathForDisplay("\\[\n\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}\n\\]")).toEqual({
      text: "$$\n\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}\n$$",
      repaired: true,
    });
  });

  it("leaves fenced code blocks and inline backtick code completely untouched", () => {
    const fenced = "```tex\n\\[x^2\\]\n\\begin{aligned}\na &= 1\n\\end{aligned}\n$$\nunclosed\n```";
    expect(repairMathForDisplay(fenced)).toEqual({ text: fenced, repaired: false });
    const tilde = "~~~latex\n\\(a + b\\)\n\\[c + d\\]\n~~~";
    expect(repairMathForDisplay(tilde)).toEqual({ text: tilde, repaired: false });
    const inlineCode = "使用 `\\[x\\]`、`\\(y\\)`、`` `\\begin{cases}1\\end{cases}` `` 和 `$$z` 示例。";
    expect(repairMathForDisplay(inlineCode)).toEqual({ text: inlineCode, repaired: false });
    expect(repairMathForDisplay("代码 `\\[x\\]` 不变，但公式 \\(y^2\\) 会修复。")).toEqual({
      text: "代码 `\\[x\\]` 不变，但公式 $y^2$ 会修复。",
      repaired: true,
    });
  });

  it("preserves currency and ordinary numbers without wrapping or misparsing", () => {
    const prices = "The items cost $19.99 and $29.99 today.";
    expect(repairMathForDisplay(prices)).toEqual({ text: prices, repaired: false });
    const smallPrices = "Budget is between $5 and $10, max $100.";
    expect(repairMathForDisplay(smallPrices)).toEqual({ text: smallPrices, repaired: false });
    expect(repairMathForDisplay("Price is $19.99 and formula is \\(x + 1\\) versus $29.99.")).toEqual({
      text: "Price is $19.99 and formula is $x + 1$ versus $29.99.",
      repaired: true,
    });
  });

  it("converges streaming unclosed $$ and malformed closings safely", () => {
    expect(repairMathForDisplay("推导如下：\n$$\nx^2 + y^2")).toEqual({ text: "推导如下：\n$$\nx^2 + y^2\n$$", repaired: true });
    expect(repairMathForDisplay("推导如下：\n$$\nx^2 + y^2\n$")).toEqual({ text: "推导如下：\n$$\nx^2 + y^2\n$$", repaired: true });
    expect(repairMathForDisplay("推导如下：\n$$")).toEqual({ text: "推导如下：", repaired: true });
    expect(repairMathForDisplay("$$\nx + y\n\n下一段正文。")).toEqual({ text: "$$\nx + y\n$$\n\n下一段正文。", repaired: true });
    expect(repairMathForDisplay("$$\\begin{aligned}\na &= 1\n\\end{aligned}$$")).toEqual({
      text: "$$\n\\begin{aligned}\na &= 1\n\\end{aligned}\n$$",
      repaired: true,
    });
  });

  it("is strictly idempotent and runs in linear time on pathological inputs", () => {
    const samples = [
      "普通中文段落与 $E = mc^2$。",
      "\\(x + y\\) 与 \\[a^2 + b^2 = c^2\\]",
      "\\begin{aligned}\nx &= 1 \\\\\ny &= 2\n\\end{aligned}",
      "The tickets cost $19.99 and $29.99, plus \\(t = 1\\).",
      "流式未闭合：\n$$\n\\frac{a}{b}",
      "$$\\[x + 1\\]",
      "\\(\\begin{aligned} a &= 1 \\end{aligned}\\)10",
      "半闭合：\n$$x + 1$",
      "尾随空块：\n$$   ",
      "```latex\n\\[x\\]\n```\n正文 \\[y\\] 与 `\\(z\\)`",
      "\\(".repeat(2000) + "`".repeat(500) + "$".repeat(500) + "\\[".repeat(500),
    ];
    for (const sample of samples) {
      const first = repairMathForDisplay(sample);
      const second = repairMathForDisplay(first.text);
      expect(second.text).toBe(first.text);
      expect(second.repaired).toBe(false);
    }
  });
});
