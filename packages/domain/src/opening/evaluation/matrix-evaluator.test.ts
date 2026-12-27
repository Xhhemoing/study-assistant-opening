import { expect, it } from "vitest";
import { currentCalculationQuestion, coordinateReviewQuestion, requestsOneProjectionStep, createMatrixExerciseSpec, evaluateMatrixAnswer, matrixExerciseRequirement, matrixExerciseStem, parseCanonicalMatrixExercise } from "./matrix-evaluator";

it("answers the learner's current calculations instead of surfacing an earlier mistake", () => {
  const work = "a=(1,2)\nb=(3,4)\na·b=3+8=11\n3/4+1/4=2\n5-4=2";
  const reply = currentCalculationQuestion(work + "\n哪一行开始错了？只问我一句，不要给答案。");
  expect(reply).toContain("第 4 行");
  expect(reply?.match(/？/gu)).toHaveLength(1);
  expect(reply).not.toMatch(/第 5 行|3\/4/);
  expect(currentCalculationQuestion(work + "\n只问一步，不提示错因。")).toBeUndefined();
  expect(currentCalculationQuestion("2+3=4\n更正：\n2+3=5\n哪里错了？只问一句")).toBeUndefined();
  expect(requestsOneProjectionStep("正交投影，2+3=5，哪一步错了？只问一句")).toBe(false);
  expect(requestsOneProjectionStep("上次正交投影哪一行先错？只追问一步，不要给答案。")).toBe(true);
});

it("separates the first verifiable break from a correct final pair, retaining physical lines", () => {
  const grade = (text: string, n = 0) => evaluateMatrixAnswer(createMatrixExerciseSpec("nearest", n), text);
  const answer = "设投影点为 tv\nu·v = 5×1 + 1×3 = 8\nv·v = 1² + 3² = 4\nt = 8/4 = 2\n我再写出坐标\n结果：（4/5，12/5）";
  expect(grade(answer)).toMatchObject({ decision: "incorrect", work: { coordinatesCorrect: true, checked: 1,
    issue: { line: 3, equality: 2, kind: "norm" } } });
  expect(grade("设投影点为 tv\nu·v = 5×1 + 1×3 = 8\nv·v = 1² + 3² = 10\nt = 8/10 = 4/5\n我再写出坐标\n结果：（4/5，12/5）")).toMatchObject({ decision: "correct", work: { checked: 3 } });
  expect(grade(answer.replace("3² = 4", "3² = 10"))).toMatchObject({ work: {
    checked: 2, issue: { line: 4, equality: 1, kind: "scale" } } });
  expect(grade("设投影点为 tv\nv=(2,6)\nt=2/5\n(4/5,12/5)").decision).toBe("correct");
  expect(grade("u=(2,5)\nv=(3,-1)\nu·v=2×3+5=11\nv·v=4\n结果：(3/10,-1/10)", 6))
    .toMatchObject({ work: { issue: { line: 3, equality: 1, kind: "dot" } } });
  expect(grade("方向向量的长度平方=4\n(8,24)")).toMatchObject({ work: { coordinatesCorrect: false, issue: { line: 1, kind: "norm" } } });
  expect(grade("投影系数=8/5\n(4/5,12/5)")).toMatchObject({ work: { issue: { kind: "scale" } } });
  expect(grade("t=-7/5\n(0,0)", 2).decision).toBe("correct");
  expect(grade("v=(5,1)\nv·v=26\nu=(1,3)\nu·v=8\n(0.8,2.4)").decision).toBe("correct");
  expect(grade("试算 2+2=5？\n1 1/2=2\n1/0=4\nt=2\n(4/5,12/5)").work).toBeUndefined();
  expect(grade("我想换一种方法\r\n\r\n（-3）² + 2 = 11 = 12\r\n(0,0)")).toMatchObject({
    work: { issue: { line: 3, equality: 2, kind: "arithmetic" } } });
});

it("keeps an explicit projection review to a single question without guessing the method", () => {
  expect(requestsOneProjectionStep("我上次正交投影错在哪里？只追问一步。")).toBe(true);
  expect(requestsOneProjectionStep("矩阵加法错在哪里？只追问一步。")).toBe(false);
  expect(requestsOneProjectionStep("正交投影下次只问一句，不提示错因。")).toBe(false);
  expect(coordinateReviewQuestion("坐标等于点积乘方向向量")?.match(/？/gu)).toHaveLength(1);
  expect(coordinateReviewQuestion("坐标有误")).toBeUndefined();
});

it("grades the nearest feasible point on a line and its constrained transfer variants", () => {
  const grade = (n: number, answer: string) => evaluateMatrixAnswer(createMatrixExerciseSpec("nearest", n), answer).decision;
  expect(grade(0, '["4/5","12/5"]')).toBe("correct");
  expect(grade(0,"（4/5，12/5）")).toBe("correct");
  expect(grade(0,"0.8, 2.4")).toBe("correct");
  expect(grade(0,"(4/0,12/5)")).toBe("abstain");
  expect(grade(0, "[8,24]")).toBe("incorrect");
  expect(grade(7,"我把距离平方配方。\n(-4,2)")).toBe("correct");
  expect(grade(7,"中间向量 (2,1)\n结果：（-4，2）")).toBe("correct");
  for (const input of ["结果：(0,0)\n结果：(-4,2)", "(2,1)\n(-4,2)", "还在考虑 (-4,2)", "未算完\n结果：(-4,2/0)"]) {
    expect(grade(7,input)).toBe("abstain");
  }
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("nearest",8),"我把车当作能沿整条直线开。\n（-1/5，2/5）").reasonCodes).toEqual(["outside_ray"]);
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("nearest",0),"[8,24]").reasonCodes).toContain("unscaled_dot");
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("nearest",2),'["-14/5","-7/5"]').reasonCodes).toContain("outside_ray");
  expect(grade(1, "[6,3]")).toBe("correct");
  expect(grade(2, '["-14/5","-7/5"]')).toBe("incorrect");
  expect(grade(2, "[0,0]")).toBe("correct");
  expect(grade(2, "[0]")).toBe("abstain");
  expect(grade(5, "[0,0]")).toBe("incorrect");
  expect(matrixExerciseStem(createMatrixExerciseSpec("nearest", 1))).not.toMatch(/投影|垂足|点积/);
});

it.each([
  ["dimensions", "[2,3]"],
  ["addition", "[[3,2],[2,4]]"],
  ["scalar", '[["1/2",-1],["3/2",0]]'],
  ["multiplication", "[[-3,0],[3,7]]"],
] as const)("correctly evaluates the independently hand-calculated %s fixture", (key, answer) => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec(key), answer)).toMatchObject({ decision: "correct", outcome: "correct" });
});
it("accepts exact equivalent fractions, signs, whitespace and numeric zero", () => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("scalar"), ' [ ["2/4", "1/-1"], ["-3/-2", 0] ] ')).toMatchObject({ decision: "correct" });
});
it("separates an understood wrong answer from unsupported input", () => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("multiplication"), "[[3,0],[3,7]]").decision).toBe("incorrect");
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("addition"), "[[3,2,0],[2,4,0]]")).toMatchObject({ decision: "incorrect", reasonCodes: ["matrix_shape_mismatch"] });
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("dimensions"), "[3,2]").decision).toBe("incorrect");
});
it.each(["", "1+2", "[[1/2]]", '[["1/0"]]', "[[0.50000000000000000001]]", "[[1e999]]", "[[1],[2,3]]", "{}", "null", '[["Infinity"]]', "[[1000001]]", '[["123456789/1"]]', "[[0,0,0,0,0]]", '["2","3"]'])(
  "abstains on unsupported or ambiguous answer %s", answer => {
    expect(evaluateMatrixAnswer(createMatrixExerciseSpec("scalar"), answer)).toMatchObject({ decision: "abstain", outcome: "unverified" });
  });
it("rejects altered operands, missing specs, unknown versions and oversized answers", () => {
  const spec = createMatrixExerciseSpec("addition");
  expect(parseCanonicalMatrixExercise(spec)).toEqual(spec);
  expect(evaluateMatrixAnswer({ ...spec, matrixA: [[0]] }, "[[0]]").decision).toBe("abstain");
  expect(evaluateMatrixAnswer({ ...spec, specVersion: "unreviewed-v2" }, "[]").decision).toBe("abstain");
  expect(evaluateMatrixAnswer(null, "[]").decision).toBe("abstain");
  expect(evaluateMatrixAnswer(spec, " ".repeat(2001)).reasonCodes).toEqual(["resource_limit"]);
});
it("keeps catalogue variants finite and requirement identity consistent across variants", () => {
  const specs = Array.from({ length: 9 }, (_, variant) => createMatrixExerciseSpec("multiplication", variant));
  expect(new Set(specs.map(spec => JSON.stringify(spec.matrixA))).size).toBe(9);
  expect(new Set(specs.map(matrixExerciseRequirement)).size).toBe(1);
  expect(() => createMatrixExerciseSpec("multiplication", -1)).toThrow();
  expect(() => createMatrixExerciseSpec("multiplication", 9)).toThrow();
});

it.each([
  "[1.99999999999999999999, 3.0000000000000000001]",
  "[200000000000000000001e-20,3]",
  "[9007199254740993,3]",
])("abstains before rounded dimensions can be graded: %s", answer => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("dimensions"), answer)).toMatchObject({
    decision: "abstain", reasonCodes: ["unsupported_number"],
  });
});

it.each([
  ["[[0.5,-1.0],[1.5000,-0.0]]", "correct"],
  ["[[5e-1,-1],[15e-1,0e1000]]", "correct"],
  ["[[0.50000000000000000001,-1],[1.5,0]]", "abstain"],
  ["[[0.5,-1],[1.5,1e-400]]", "abstain"],
  ["[[0.1,-1],[1.5,0]]", "incorrect"],
] as const)("compares exact decimal entries: %s", (answer, decision) => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("scalar"), answer).decision).toBe(decision);
});

it("keeps equivalent integer exponents valid in dimensions", () => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("dimensions"), "[200e-2,0.3e1]").decision).toBe("correct");
});

it.each([
  ["[1e999,", "ambiguous_input"],
  ["[1e999]", "unsupported_number"],
  ["[[1.99999999999999999999]]", "unsupported_number"],
])("classifies JSON syntax before numeric precision for %s", (answer, reason) => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("scalar"), answer)).toMatchObject({
    decision: "abstain", reasonCodes: [reason],
  });
});

it("does not lex numeric text inside quoted or escaped JSON tokens", () => {
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("scalar"), String.raw`[["\u0032/4","1/-1"],["-3/-2",0]]`).decision).toBe("correct");
  expect(evaluateMatrixAnswer(createMatrixExerciseSpec("dimensions"), String.raw`["\"1e-400",3]`).reasonCodes).toEqual(["ambiguous_input"]);
});
