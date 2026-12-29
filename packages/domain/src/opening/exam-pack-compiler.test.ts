import { describe, expect, it } from "vitest";
import { checkExamFields, compileArbitraryExamPack, ExamTableError } from "./exam-pack-compiler";

describe("compileArbitraryExamPack (Wave 3A universal exam-pack compiler)", () => {
  it("carries shared givens to every short question without disclosing the key", () => {
    const rawText = "已知 A=[1,0;0,2]，回答下列问题。\n1. 求秩\n2. 求迹\n3. 求行列式\n参考答案\n1. 2\n2. 3\n3. 2";
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText });
    expect(publicPack.items.map(i => i.prompt)).toEqual(["1. 求秩", "2. 求迹", "3. 求行列式"]
      .map(question => "已知 A=[1,0;0,2]，回答下列问题。 " + question));
    expect(Object.values(sealedVault).map(v => v.acceptedExprs)).toEqual([["2"], ["3"], ["2"]]);
    const noKey = rawText.split("参考答案")[0]!.replace("[1,0;0,2]", "[1,2;2,4]");
    const other = compileArbitraryExamPack({ rawText: noKey });
    expect(Object.values(other.sealedVault).map(v => v.acceptedExprs)).toEqual([["1"], ["5"], ["0"]]);
    const stale = compileArbitraryExamPack({ rawText: rawText.replace("[1,0;0,2]", "[1,2;2,4]") });
    expect(stale.publicPack.items.every(i => i.variantStatus === "conflict")).toBe(true);
    expect(() => compileArbitraryExamPack({ rawText: "答案：private\n" + rawText })).toThrow();
  });

  it("reserves a change of direction and a different definiteness class for delayed work", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: [
      "Question\tAnswer",
      "Classify q(x,y) = 4x² + 12xy + 9y² over the reals. A. Positive definite B. Negative definite C. Positive semidefinite but not positive definite D. Indefinite\tC",
      "v(t) = (3t^2 - 6t) m/s, 0 ≤ t ≤ 3.5 s. Find distance traveled, average velocity and average speed.\t",
    ].join("\n") });
    const [q, m] = Object.values(sealedVault);
    expect(q!.explanation).toContain("q(-3/2, 1) = 0");
    expect(m!.explanation).toMatch(/s\(3\.5\)=49\/8 m[\s\S]*-4 m[\s\S]*113\/8 m/);
    expect(q!.variants![0].answer).toMatch(/;0;PSD$/);
    expect(q!.variants![1].answer).toMatch(/;(PD|IND)$/);
    expect(m!.variants![1]).toMatchObject({ check: "turns", answer: expect.stringMatching(/;0$/) });
    for (const entry of [q!, m!]) expect(JSON.stringify(publicPack)).not.toContain(entry.variants![1].prompt);
  });

  it("keeps printed labels and nonconsecutive answer keys when pairing form practice", () => {
    const q = (b: number) => `Classify q(x,y) = 4x² + ${b}xy + 9y² over the reals. A. Indefinite B. Positive semidefinite but not positive definite`;
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: `Question 3. ${q(12)}\n题7：${q(14)}\n参考答案\n3. B\n7. A` });
    expect(publicPack.items.map(i => [i.prompt.split("Classify")[0], sealedVault[i.id]?.choiceOption, sealedVault[i.id]?.variants?.length]))
      .toEqual([["Question 3. ", "B", 2], ["题7：", "A", 2]]);
  });

  it("does not serve another question on this handout as the unseen check", () => {
    const prompt = "Classify q(x,y) = 4x² + 12xy + 9y² over the reals. A. Positive definite B. Indefinite C. Positive semidefinite but not positive definite";
    const other = "Classify q(x,y) = x² + 4xy + 2y² over the reals.";
    const { sealedVault } = compileArbitraryExamPack({ rawText: "1. " + prompt + "\n2. " + other });
    expect(sealedVault["exam-1"]!.variants![1].prompt).not.toBe(other);
    for (const prefix of ["", "第3题："]) {
      const stale = compileArbitraryExamPack({ rawText: prefix + prompt + "\nAnswer: B" });
      expect(stale.publicPack.items[0]?.variantStatus).toBe("conflict");
    }
  });
  it("works out an endpoint stop, a half-integer mixed coefficient and a negative mixed term", () => {
    const form = (cross: string) => "Classify q(x,y) = 4x² " + cross + "xy + 9y² over the reals. A. Positive definite B. Indefinite C. Positive semidefinite but not positive definite";
    const { sealedVault, publicPack } = compileArbitraryExamPack({ rawText: [
      "1. v(t) = (6t² - 12t) m/s, 0 ≤ t ≤ 2 s. Find distance traveled, average velocity and average speed.",
      "2. " + form("+ 13"), "3. " + form("- 12"),
    ].join("\n") });
    const [turn, odd, negative] = Object.values(sealedVault);
    expect(turn!.acceptedExprs).toEqual(["8; -4; 4"]);
    expect(turn!.explanation).toContain("s(2)=-8 m");
    expect(odd!.explanation).toContain("q(-13/8, 1) = −25/16");
    expect(negative!.explanation).toContain("q(3/2, 1) = 0");
    expect(JSON.stringify(publicPack)).not.toContain("25/16");
  });
  it.each([
    ["求矩阵的平方", "I₃，即 [1,0,0;0,1,0;0,0,1]", "diag(1,1,1)", "[1,0;0,1]"],
    ["参数的正定范围", "x>4", "4 < x", "x≥4"],
    ["求 ker T", "span{(3,-6)ᵀ}", "(1,-2)", "(0,0)"],
    ["求 SVD 矩阵尺寸", "3×4", "3 x 4", "12"],
    ["给定右向量，求左向量", "(1,2)ᵀ/√5", "(1,2)/sqrt(5)", "(-1,-2)/√5"],
    ["求奇异值", "2√3", "sqrt(12)", "12"],
  ])("checks the answer cell, never the explanation, for %s", (prompt, key, right, wrong) => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({
      rawText: "题面\t答案\t解析\n" + prompt + "\t" + key + "\tprivate " + wrong,
    });
    const entry = sealedVault["exam-1"]!;
    expect(publicPack.items[0]?.fields).toHaveLength(1);
    expect(JSON.stringify(publicPack)).not.toContain("private");
    expect(checkExamFields(entry.structuredPrompt!, entry.rawSpoiler, right)).toEqual([]);
    expect(checkExamFields(entry.structuredPrompt!, entry.rawSpoiler, wrong)).toEqual([0]);
  });

  it("checks polar components against the requested time, orientation and units", () => {
    const q = "θ=2t³ rad，r=0.005t² m。求 t=2 s 时径向向外和角度增加方向的分量。";
    const key = "v=(20,480) mm/s，a=(-11510,1440) mm/s²。";
    expect(checkExamFields(q, key, "20\n0.48 m/s\n-11510\n1440")).toEqual([]);
    for (const changed of [q.replace("t=2", "t=1"), q.replace("向外", "向内"), q.replace("² m", "² mm")]) {
      expect(checkExamFields(changed, key, "20\n480\n-11510\n1440")).toBeUndefined();
    }
    expect(checkExamFields(q, key.replace("1440", "480"), "20\n480\n-11510\n480")).toBeUndefined();
  });

  it("checks paired factors, not the author's particular basis or just the product", () => {
    const q = "完整 SVD，A=[7,0;0,7]，求 AᵀA 及分解";
    const key = "U=[1,0;0,1]，Σ=diag(7,7)，V=[1,0;0,1]。";
    const grade = (u: string, v: string) => checkExamFields(q, key, ["diag(49,49)", "diag(7,7)", u, v].join("\n"));
    const rotation = "[3,-4;4,3]/5";
    expect(grade(rotation, rotation)).toEqual([]);
    expect(grade(rotation, "I₂")).toEqual([2, 3]);
    expect(grade("diag(2,2)", "diag(1/2,1/2)")).toEqual([2, 3]);
    expect(grade("I₂", "")).toEqual([3]);
    expect(checkExamFields(q, key.replace("7,7", "8,7"), "anything")).toBeUndefined();
    expect(checkExamFields("证明矩阵恒等式", "[3,0;0,3]", "[3,0;0,3]")).toBeUndefined();
  });

  it("allows a rescaled, permuted eigenbasis only with its matching eigenvalues", () => {
    const prompt = "对角化 A=[4,0;0,8] 并求逆";
    const key = "P=[1,0;0,1]，D=diag(4,8)。A⁻¹=[2,0;0,1]/8。";
    const grade = (p: string, d: string) => checkExamFields(prompt, key, [p, d, "diag(1/4,1/8)"].join("\n"));
    expect(grade("[0,-3;2,0]", "diag(8,4)")).toEqual([]);
    expect(grade("[0,-3;2,0]", "diag(4,8)")).toEqual([0, 1]);
    expect(grade("[1,1;0,0]", "diag(4,4)")).toEqual([0]);
  });

  it("does not score a stale answer column after the rank, spectrum, or given direction changed", () => {
    const { publicPack } = compileArbitraryExamPack({ rawText: [
      "题面\t答案",
      "A 是6×9矩阵，秩为4。约化 SVD 中 Vᵣᵀ 的尺寸？\t3×9",
      "AᵀA 的特征值为1、4、25。给出奇异值。\t(5,2,0)",
      "左奇异向量，A=[3,0;0,2]，v₁=(-1,0)ᵀ，σ₁=3。求 u₁。\t(1,0)ᵀ",
      "求矩阵的平方\t[1,0;0,1]",
    ].join("\n") });
    expect(publicPack.items.map(x => x.interactionKind)).toEqual(["self_check", "self_check", "self_check", "step_slots"]);
    for (const malformed of ["[[1,0;0,1]", "[1,0;0,1]/1+0", "[1,0;0,1]/0"]) {
      expect(checkExamFields("求矩阵的平方", "[1,0;0,1]", malformed)).toEqual([0]);
    }
  });

  it("keeps short numbered questions with their own keys and refuses a partial preview", () => {
    const rawText = Array.from({ length: 12 }, (_, i) => `Question ${i + 1}. Solve x + 1 = ${i + 4}.`).join("\n");
    expect(compileArbitraryExamPack({ rawText }).publicPack.items).toHaveLength(12);
    expect(() => compileArbitraryExamPack({ rawText: rawText + "\n13. Solve x + 1 = 16." })).toThrow(ExamTableError);
    expect(() => compileArbitraryExamPack({ rawText: "1. 求行列式\n2." })).toThrow(ExamTableError);
    const pack = compileArbitraryExamPack({ rawText: "1. 求秩\n2. 求迹\n3. 求行列式\n参考答案\n1. 2\n2. 5\n3. 6" });
    expect(pack.publicPack.items.map(q => pack.sealedVault[q.id]?.acceptedExprs)).toEqual([["2"], ["5"], ["6"]]);
  });

  it("keeps table columns private and uses row order across repeated chapter numbers", () => {
    const rawText = ["\uFEFF 题面\t答案\t解析",
      ...Array.from({ length: 20 }, (_, i) => (i % 10 + 1) + ". Pick p" + i + ". A. yes B. no\t" + (i < 10 ? "B" : "A") + "\tprivate " + i),
      "1. What is its shape?\t2×7\tprivate 20", "2. Give a ratio.\t−3/7\tprivate 21",
      "3. Solve 3x + y = 10, x - y = 2. Find x.\t\tprivate 22",
    ].join("\r\n");
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText });
    expect(publicPack.items).toHaveLength(23);
    expect(JSON.stringify(publicPack)).not.toMatch(/private|2×7|3\/7/);
    expect(sealedVault["exam-1"]?.choiceOption).toBe("B");
    expect(sealedVault["exam-11"]).toMatchObject({ choiceOption: "A", rawSpoiler: "A\nprivate 10" });
    expect(publicPack.items[20]?.interactionKind).toBe("self_check");
    expect(sealedVault["exam-22"]?.acceptedExprs).toEqual(["-3/7"]);
    expect(publicPack.items[22]?.variantStatus).toBe("ready");
    for (const rows of ["P\t2\nP\t3", "P\t2\textra", "P", "\t2"]) {
      expect(() => compileArbitraryExamPack({ rawText: "Question\tAnswer\n" + rows })).toThrow(ExamTableError);
    }
  });

  it("keeps punctuation after a matrix name inside the option and rejects ambiguous numeric keys", () => {
    const v = "A linear transformation of R³ has standard matrix M with det M = -5. A solid has volume 8 before the transformation. What is its volume afterwards?";
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: [
      "1. Pick a description of matrix A. A. Red B. Square C. The columns of A. D. None\nAnswer: D",
      "2. " + v + " A. -40 B. 8 C. 40 D. 8/5",
      "3. " + v + " A. 40 B. 8 C. 40 D. 8/5",
      "4. " + v + " A. -40 B. 8 C. 40 D. 8/5\nAnswer: A",
      "5. " + v + " Round to tens. A. -40 B. 8 C. 40 D. 8/5",
    ].join("\n") });
    expect(publicPack.items[0]?.options?.map(o => o.text)).toEqual(["Red", "Square", "The columns of A.", "None"]);
    expect(sealedVault["exam-1"]?.choiceOption).toBe("D");
    expect(sealedVault["exam-2"]?.choiceOption).toBe("C");
    expect(publicPack.items.map(i => i.variantStatus)).toEqual([undefined, "ready", "conflict", "conflict", undefined]);
    expect(publicPack.items.slice(2).every(i => i.interactionKind === "self_check")).toBe(true);
  });

  it("keeps the time interval and second equation when reserving same-method variants", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: [
      "1. Solve 4x + y = 8, x - y = -2. Find x.",
      "2. Solve 4x + y = 8, x - y = -2. Find y.",
      "3. v(t) = (2t² - 8t) m/s, 0 ≤ t ≤ 3 s. Find distance traveled, average velocity and average speed.",
      "4. v(t) = (2t2 - 8t) m/s, 0 ≤ t ≤ 3 s. Find distance traveled, average velocity and average speed.",
    ].join("\n") });
    expect(sealedVault["exam-1"]?.acceptedExprs).toEqual(["6/5"]);
    expect(sealedVault["exam-3"]?.acceptedExprs).toEqual(["18; -6; 6"]);
    for (const index of [1, 3]) expect(publicPack.items[index]?.interactionKind).toBe("self_check");
    for (const variant of sealedVault["exam-3"]!.variants!) {
      expect(variant.prompt).toMatch(/≤ [124] s/);
      expect(JSON.stringify(publicPack)).not.toContain(variant.prompt);
    }
  });

  it("seals two new problems per matched stem, including answerless exercises, without recycling other stems", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: [
      "第7题 求极限 $\\lim_{x\\to 3}\\frac{x^2-9}{x-3}$。\n答案：6",
      "第8题 求 lim x→2 (x²−4)/(x−2)",
      "第9题 计算 det([[2,3],[4,5]])。",
      "Problem 10. Solve 3x + 5 = 17.\nAnswer: x=4",
      "11. 求极限 lim_{x->0} sin(3x)/x。\n答案：3",
      "12. 计算 ∫_0^2 3x^2 dx。",
      "13. 设 f(x)=2x^3+3x，求 f′(2)。",
      "14. Compute 11 times 13.\nAnswer: 143",
    ].join("\n") });
    const solve = [
      (a: number, b: number, c: number) => b === a * a && c === a ? a + c : NaN,
      (a: number, b: number, c: number) => b === a * a && c === a ? a + c : NaN,
      (a: number, b: number, c: number, d: number) => a * d - b * c,
      (a: number, b: number, c: number) => (c - b) / a,
      (a: number) => a,
      (b: number, a: number, n: number) => a * b ** (n + 1) / (n + 1),
      (a: number, n: number, b: number, t: number) => a * n * t ** (n - 1) + b,
      (a: number, b: number) => a * b,
    ];
    expect(publicPack.items).toHaveLength(solve.length);
    const used = new Set<string>();
    publicPack.items.forEach((item, i) => {
      const source = sealedVault[item.id]!;
      expect(item, item.prompt).toMatchObject({ variantStatus: "ready", capability: "final_only" });
      expect(source.acceptedExprs).toEqual([[6, 4, -2, 4, 3, 8, 27, 143][i]!.toString()]);
      expect(source.variants).toHaveLength(2);
      const answers = new Set(source.acceptedExprs);
      for (const { prompt, answer } of source.variants!) {
        expect(JSON.stringify(publicPack)).not.toContain(prompt);
        expect(used.has(prompt)).toBe(false);
        used.add(prompt);
        const args = prompt.replace("x^2-", "x²-").replace("→0", "→").replace("_0", "_").match(/\d+/g)!.map(Number);
        expect((solve[i] as (...xs: number[]) => number)(...args)).toBe(Number(answer));
        if (i < 2) expect(["4", "6"]).not.toContain(answer);
        answers.add(answer);
      }
      expect(answers.size).toBe(3);
    });
  });

  it("does not guess past extra conditions, contradictory keys, degenerate matrices or proofs", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: [
      "1. 求极限 lim_{x→4} (x²-16)/(x-4)。\n答案：99",
      "2. 求极限 lim_{x→4} (x²-15)/(x-4)。",
      "3. Solve 3x+5=17 over the even integers.",
      "4. 计算 det([[1,2],[2,4]])。",
      "5. 证明 lim_{x→3} (x²-9)/(x-3)=6。",
      "6. Compute 11 times 13.\nAnswer: 143\nAnswer Key\n6. 144",
    ].join("\n") });
    expect(publicPack.items).toHaveLength(6);
    for (const i of [0, 5]) {
      expect(publicPack.items[i]).toMatchObject({ variantStatus: "conflict", interactionKind: "self_check" });
    }
    expect(Object.values(sealedVault).some(entry => entry.variants)).toBe(false);
  });

  it("preserves fractional scaling in sine limits, rejecting an ambiguous denominator or upper bound", () => {
    const equation = compileArbitraryExamPack({ rawText: "解方程：3x + 5 = 17。\n答案：4。" });
    expect(equation.publicPack.items[0]).toMatchObject({ prompt: "解方程：3x + 5 = 17。", variantStatus: "ready" });
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: [
      "1. 求极限 $\\lim_{x\\to 0}\\frac{\\sin(3x)}{2x}$。\n答案：3/2",
      "2. 求极限 lim_{x→0} sin(3x)/2x。",
      "3. 计算 ∫_0^23x^2 dx。",
      "4. 求极限 $\\lim_{x\\to 0}\\frac{\\sin(4x)}{x}$。",
    ].join("\n") });
    expect(publicPack.items.map(item => item.variantStatus)).toEqual(["ready", undefined, undefined, "ready"]);
    expect(sealedVault["exam-1"]?.variants).toHaveLength(2);
    for (const { prompt, answer } of sealedVault["exam-1"]!.variants!) {
      const [, a, b] = prompt.match(/sin\((\d)x\)\/\((\d)x\)/)!;
      const [p, q] = answer.split("/").map(Number);
      expect(p! * Number(b)).toBe(q! * Number(a));
      expect(p!).toBeGreaterThan(q!);
      expect(p! / q!).not.toBe(1.5);
    }
  });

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

  it("distinguishes semaphore operations from velocity, probability and exponential notation", () => {
    const family = (rawText: string) => compileArbitraryExamPack({ rawText }).publicPack.items[0]!.oracleFamily;
    expect(["Find v(t) in m/s", "Find P(A) given B", "Evaluate exp(t)"].map(family)).toEqual([null, null, null]);
    expect(family("Compare P(A) and V(B)")).toBeNull();
    expect(["P1: P(S), P2: V(S)", "信号量 S=0，执行 P(S)"].map(family)).toEqual(["pv", "pv"]);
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

  it("pairs keys by original question number and refuses conflicting or undefined answers", () => {
    const rawText = "第2题 计算 3+5。\n1. 求 1+2。\nProblem 9. Compute 8+1.\n【5】计算 2+2。\n"
      + "第六题 计算 2+4。\n第7题 计算 7÷0。\n参考答案\n1. 3\n第2题：8\n9. 9\n5. 4\n5. 5\n6. 6\n7. 1/0";
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText });
    expect(publicPack.items.map(item => sealedVault[item.id]?.acceptedExprs[0])).toEqual(["8", "3", "9", undefined, "6", undefined]);
    expect(publicPack.items.filter(i => i.capability === "unverified_refused").map(i => i.id)).toEqual(["exam-4", "exam-6"]);
  });

  it("retains symbolic and numerical keys but never assigns a repeated number twice", () => {
    const rawText = "2. 计算函数的导数。\n2. 计算另一函数的导数。\n3. 计算 f(x)。\n4. 求极限。\n5. 计算 3/4。\n"
      + "Answer Key\n2. 7\n3. x^2+1\n4. +∞\n5. 3/4\n5. 3/4";
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText });
    expect(publicPack.items.map(i => sealedVault[i.id]?.acceptedExprs[0])).toEqual([undefined, undefined, "x^2+1", "oo", "3/4"]);
  });

  it.each(["sqrt(x-100)", "1/(x^2-0.25)", "(n+1)*n/2"])("reads %s without choosing values for variables", key => {
    const { publicPack } = compileArbitraryExamPack({ rawText: "第1题 计算下式的值。\n解：答案：" + key });
    expect(publicPack.items[0]?.capability).toBe("final_only");
  });
  it.each(["1/0", "1/(1/0)", "sqrt(-1)", "3 \\frac{1}{20}", "Use substitution", "1+", "x/0", "x+1/0"])(
    "keeps %s for self-check only", key => {
      const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText: "第1题 计算下式的值。\n解：答案：" + key });
      expect(publicPack.items[0]?.capability).toBe("unverified_refused");
      expect(sealedVault["exam-1"]?.rawSpoiler).toContain(key);
    });

  it.each([
    "1. 求两数的平均值。\n参考答案\n1.5",
    "第1题 计算 2+3。\n解：答案：5\n参考答案\n1. 3",
    "1. 结果是（ A ） A. 3 B. 5\n参考答案\n1. B",
    "1. 选出正确值。 A. 3 B. 5\n参考答案\n1. D",
    "1. 计算 2+1。\n参考答案\n1. 3\n1. 1/0",
  ])("does not guess a target from ambiguous or conflicting keys: %s", rawText => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({ rawText });
    expect(publicPack.items[0]?.capability).toBe("unverified_refused");
    expect(sealedVault["exam-1"]?.rawSpoiler).toBeTruthy();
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

  it("binds tail keys by original problem number, keeps per-item Solution blocks, parses A-D leading options without corrupting det(A), and strips nested/English inline spoilers", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({
      rawText: [
        "Problem 2. Compute 1 + 1. Answer: 2",
        "Problem 3. Evaluate sin(0)（答案：sin(0) = 0）",
        "### 例 5：设方阵满足 det(A) = 0，下列结论正确的是（ D ）",
        "A. All eigenvalues are nonzero",
        "B. B = A is invertible",
        "C. Cramers rule gives unique x",
        "D. det(A^T) = 0",
        "Problem 6. Find x/2 + 1 at x = 2.",
        "Solution:",
        "Answer: 2",
        "Problem 8. Compute 3 + 3.",
        "Answer Key",
        "2. 99",
        "8. 6",
      ].join("\n"),
    });
    expect(publicPack.items).toHaveLength(5);
    expect(publicPack.items[0]!.prompt).not.toContain("Answer");
    expect(sealedVault[publicPack.items[0]!.id]?.acceptedExprs).toContain("2");
    expect(publicPack.items[1]!.prompt).not.toContain("= 0）");
    expect(publicPack.items[2]!.prompt).toContain("det(A) = 0");
    expect(publicPack.items[2]!.options?.map((o) => o.id)).toEqual(["A", "B", "C", "D"]);
    expect(sealedVault[publicPack.items[2]!.id]?.choiceOption).toBe("D");
    expect(sealedVault[publicPack.items[3]!.id]?.acceptedExprs).toContain("2");
    expect(sealedVault[publicPack.items[4]!.id]?.acceptedExprs).toContain("6");
  });

  it("preserves full equation/multi-var answers, strips colon-less & multi-nested/bold spoilers, and falls back from prose Solution to tail Answer Key", () => {
    const { publicPack, sealedVault } = compileArbitraryExamPack({
      rawText: [
        "1. Tangent line equation. **Answer:** 2x+y=5",
        "2. System solution. Answer: x=1, y=2",
        "3. Find 1+1 (Answer 2)",
        "例题4：求 2+3（答案 5）",
        "5. Evaluate cos(sin(0)) (Answer: cos(sin(0)) = 1)",
        "6. Compute 3+4.\nSolution: Use addition.",
        "Answer Key",
        "第6题：7",
      ].join("\n"),
    });
    expect(publicPack.items).toHaveLength(6);
    expect(sealedVault["exam-1"]?.acceptedExprs).toEqual(["2x+y=5"]);
    expect(sealedVault["exam-2"]?.acceptedExprs).not.toContain("2");
    expect(publicPack.items[2]!.prompt).not.toContain("Answer");
    expect(sealedVault["exam-3"]?.acceptedExprs).toEqual(["2"]);
    expect(publicPack.items[3]!.prompt).not.toContain("答案");
    expect(sealedVault["exam-4"]?.acceptedExprs).toEqual(["5"]);
    expect(publicPack.items[4]!.prompt).not.toContain("Answer");
    expect(sealedVault["exam-5"]?.acceptedExprs).toEqual(["1"]);
    expect(sealedVault["exam-6"]?.acceptedExprs).toEqual(["7"]);

    const round2 = compileArbitraryExamPack({
      rawText: [
        "1. Greek equation. Answer: 2α+β=5",
        "2. LaTeX Greek equation. Answer: 2\\alpha+\\beta=5",
        "3. 求解 2+3（答案5）",
        "4. Find domain (Answer: [0,1))",
        "5. Compute 1+1.\nSolution: Add 1",
        "6. Suppose det (A) = 0, pick one.\nA. 1\nB. 2\nAnswer: B",
        "7. 求切线方程。【答案】2x+y=5",
        "Solution",
        "5. 2",
      ].join("\n"),
    });
    expect(round2.publicPack.items).toHaveLength(7);
    expect(round2.sealedVault["exam-1"]?.acceptedExprs).toEqual(["2α+β=5"]);
    expect(round2.sealedVault["exam-2"]?.acceptedExprs).toEqual(["2\\alpha+\\beta=5"]);
    expect(round2.publicPack.items[2]!.prompt).not.toContain("答案");
    expect(round2.sealedVault["exam-3"]?.acceptedExprs).toEqual(["5"]);
    expect(round2.publicPack.items[3]!.prompt).toBe("4. Find domain");
    expect(round2.sealedVault["exam-4"]?.acceptedExprs).toEqual(["[0,1)"]);
    expect(round2.sealedVault["exam-5"]?.acceptedExprs).toEqual(["2"]);
    expect(round2.publicPack.items[5]!.prompt).toContain("det (A) = 0");
    expect(round2.sealedVault["exam-6"]?.choiceOption).toBe("B");
    expect(round2.publicPack.items[6]!.prompt).toBe("7. 求切线方程。");
    expect(round2.sealedVault["exam-7"]?.acceptedExprs).toEqual(["2x+y=5"]);
  });
});
