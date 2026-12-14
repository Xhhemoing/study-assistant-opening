import { describe, expect, it } from "vitest";
import { compileArbitraryExamPack } from "./exam-pack-compiler";

describe("compileArbitraryExamPack (Wave 3A universal exam-pack compiler)", () => {
  it("seals Kaoyan Math solution spoilers and honestly classifies final-only vs unverified items", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({
      title: "考研高数模拟",
      rawText: "第1题 设 f(x,y)=x^2*y - y^3，求 f 在 (1,1) 处沿 l=(3,4) 的方向导数。\n解：∇f(1,1)=(2,-2)，单位向量 e=(3/5,4/5)，答案：-2/5",
      daysUntilExam: 5,
    });
    expect(publicPack.items).toHaveLength(1);
    const item = publicPack.items[0]!;
    expect(item).toMatchObject({
      capability: "final_only",
      oracleFamily: "math_mv",
      hasSealedSpoiler: true,
    });
    expect(item.matchedAtomIds).toContain("A02");
    expect(item.prompt).not.toContain("∇f");
    expect(item.prompt).not.toContain("-2/5");
    expect(sealedVault[item.id]?.acceptedExprs).toContain("-2/5");

    const noAnswer = compileArbitraryExamPack({ rawText: "1. 求 lim_{x->0} sin(x)/x" });
    expect(noAnswer.publicPack.items[0]).toMatchObject({ capability: "unverified_refused", interactionKind: "self_check" });
  });

  it("splits CS 408 paging + stack MCQ, scrubs filled choice blanks, and seals answers", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({
      title: "408 冲刺",
      rawText:
        "1. 某32位按字节编址系统页大小4KB，页表项4B，求逻辑地址 0x00402A10 的页号。【答案】0x00402\n"
        + "2. 元素 a,b,c,d 依次入栈，不可能的出栈序列是（ C ） A. d,c,b,a B. c,d,b,a C. d,a,b,c D. a,b,c,d",
    });
    expect(publicPack.items).toHaveLength(2);
    const [paging, stack] = publicPack.items;
    expect(paging).toMatchObject({ capability: "final_only", oracleFamily: "page_bits", hasSealedSpoiler: true });
    expect(paging!.prompt).toBe("1. 某32位按字节编址系统页大小4KB，页表项4B，求逻辑地址 0x00402A10 的页号。");
    expect(sealedVault[paging!.id]?.acceptedExprs).toContain("0x00402");

    expect(stack).toMatchObject({ capability: "final_only", interactionKind: "mcq", hasSealedSpoiler: true });
    expect(stack!.prompt).toContain("（ ）");
    expect(stack!.prompt).not.toContain("（ C ）");
    expect(sealedVault[stack!.id]?.choiceOption).toBe("C");
  });

  it("honestly refuses open proof grading while stripping inline Solution spoilers", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({
      rawText: "Problem 3. 设 f 在 [0,1] 连续、(0,1) 可导，f(0)=0, f(1)=1。求证：存在 ξ∈(0,1) 使 f'(ξ)=2ξ。\nSolution: 令 F(x)=f(x)-x^2，由罗尔定理得 F'(ξ)=0。",
    });
    const item = publicPack.items[0]!;
    expect(item).toMatchObject({
      capability: "unverified_refused",
      verifierTier: "V3_SELF_CHECK",
      interactionKind: "self_check",
      hasSealedSpoiler: true,
    });
    expect(item.prompt).not.toContain("罗尔定理");
    expect(item.prompt).not.toContain("F(x)");
    expect(sealedVault[item.id]?.rawSpoiler).toContain("罗尔定理");
    expect(publicPack.adaptation.coverageManifest?.refusedCount).toBe(1);
  });
});
