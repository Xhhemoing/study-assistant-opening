import { describe, expect, it, vi } from "vitest";
import type { ExplanationProfileV1, Scope } from "@aistudy/contracts";
import {
  enforceExplanationComplianceOnce,
  prepareTurnExplanationContract,
  type ExplanationProfileStore,
} from "./compliant-explanation-gate";

it("keeps a single requested question on submitted projection coordinates out of full-solution review", async () => {
  const question = "上次正交投影错在哪里？请围绕提交的坐标追问一步。";
  const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "json" });
  const draftText = "你写的结果正好是点积乘方向向量。把方向向量拉长一倍，最近点应该跟着变吗？";
  const result = await enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText });
  expect(result.text).toBe(draftText);
});

it("stops after the derivation when asked, without removing questions inside the reasoning", async () => {
  const question = "请直接给出完整推导，不要反问。";
  const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "json" });
  const answer = "为什么能约分？因为分母不为零，所以原式等于 3。";
  const result = await enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText: answer + "\n\n你想自己试试吗？",
    runRepairCall: async ({ user }) => {
      expect(JSON.parse(user).draft).toBe(answer);
      return JSON.stringify({ status: "ok" });
    } });
  expect(result.text).toBe(answer);
});

function createMemoryStore(): ExplanationProfileStore {
  const db = new Map<string, ExplanationProfileV1 | undefined>();
  return {
    async get(scope: Scope) {
      return db.get(scope.workspaceId);
    },
    async patch(scope: Scope, mutator) {
      const next = mutator(db.get(scope.workspaceId));
      db.set(scope.workspaceId, next);
      return next;
    },
  };
}

const SCOPE: Scope = {
  workspaceId: "00000000-0000-4000-8000-000000000001",
  ownerUserId: "00000000-0000-4000-8000-000000000002",
};

describe("End-to-end multi-turn explanation preference enforcement & 1-shot compliance gate", () => {
  it("inherits domain rules and releases concise pacing on step follow-ups only", async () => {
    const store = createMemoryStore();
    await prepareTurnExplanationContract({ store, scope: SCOPE, userMessage: "以后线代都不要跳步", mode: "explain", format: "markdown" });
    await prepareTurnExplanationContract({ store, scope: SCOPE, userMessage: "以后默认简洁一点", mode: "explain", format: "markdown" });
    const prev = "线性代数二次型怎么化标准形？";
    const geo = await prepareTurnExplanationContract({ store, scope: SCOPE, previousQuestion: prev, userMessage: "这里的交叉项怎么就没了？用图形说，别跳步", mode: "explain", format: "markdown" });
    expect(geo.contract).toMatchObject({ openingLead: "intuition_first", density: "balanced", requiresFullBufferBeforeFlush: true });
    expect(geo.contract.mustNotCodes).toContain("no_skip_steps");
    expect(geo.contract.mustForms).not.toContain("analogy");
    const stuck = await prepareTurnExplanationContract({ store, scope: SCOPE, previousQuestion: prev, userMessage: "我还没懂这一步", mode: "explain", format: "markdown" });
    expect(stuck.contract.mustNotCodes).toContain("no_skip_steps");
    expect(stuck.contract.density).toBe("balanced");
    expect(stuck.contract.turnRecencyAnchor.length).toBeGreaterThan(0);
    const unrelated = await prepareTurnExplanationContract({ store, scope: SCOPE, previousQuestion: prev, userMessage: "什么是边际效用？", mode: "explain", format: "markdown" });
    expect(unrelated.contract.mustNotCodes).not.toContain("no_skip_steps");
  });

  it("repairs an explicitly skipped derivation even when the model numbered its paragraphs", async () => {
    const question = "这里的交叉项怎么就没了？用图形说，别跳步";
    const { contract } = await prepareTurnExplanationContract({
      previousQuestion: "线性代数二次型如何化成标准形？", userMessage: question, mode: "explain", format: "markdown",
    });
    const draftText = "1. 旋转坐标轴，让方向和两条主轴对齐。\n2. 过程从略，交叉项直接消失。";
    const steps = "把坐标轴转到椭圆的两条主轴上。\n\n1. 设实对称矩阵 $A$ 的单位正交特征向量为 $u,v$，写成 $x=su+tv$。\n2. 展开 $x^TAx$ 得到混合项 $2st u^TAv$。\n3. 由 $Av=\\lambda v$ 和正交性可知 $u^TAv=\\lambda u^Tv=0$。";
    const runRepairCall = vi.fn(async () => steps);
    const outcome = await enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText, runRepairCall });
    expect(runRepairCall).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ text: steps, repaired: true, verdict: { mustRepair: false } });
  });

  it("rejects a false reason for a mixed term even when a second answer endorses it", async () => {
    const previousQuestion = "用正交变换化简二次型，说明几何含义。";
    const question = "这里的交叉项为什么消失？";
    const { contract } = await prepareTurnExplanationContract({ previousQuestion, userMessage: question, mode: "explain", format: "markdown" });
    expect(contract.requiresFullBufferBeforeFlush).toBe(true);
    const check = async (draftText: string) => (await enforceExplanationComplianceOnce({
      contract, question, mode: "explain", history: [{ role: "user", text: previousQuestion }], draftText,
      runRepairCall: async () => '{"status":"ok"}',
    })).text;
    const wrong = "椭圆倾斜，因为交叉项 $2xy$ 表示坐标轴不正交。";
    const right = "混合项并不说明坐标轴不垂直。主轴与原坐标方向没有对齐。";
    expect(await check(wrong)).not.toContain("坐标轴不正交");
    expect(await check("交叉项代表坐标轴不正交，图形“斜着的”。")).not.toContain("坐标轴不正交");
    expect(await check(right)).toBe(right);
    const correction = "“交叉项说明坐标轴不正交”是误解。";
    expect(await check(correction)).toBe(correction);
  });

  it("expands an explicit orthogonal substitution without trusting the draft or assuming it diagonalizes", async () => {
    const first = "二次型 Q=3x²+2xy+3y²。令 x=(s+t)/√2，y=(s−t)/√2。请用这组换元求标准形，给出展开过程，控制在六行内。";
    const check = async (question: string, previousQuestion?: string) => {
      const { contract } = await prepareTurnExplanationContract({ previousQuestion, userMessage: question, mode: "explain", format: "markdown" });
      return (await enforceExplanationComplianceOnce({
        contract, question, mode: "explain", history: previousQuestion ? [{ role: "user", text: previousQuestion }] : [],
        draftText: "换元有误，不能化简。", runRepairCall: async () => '{"status":"ok"}',
      })).text;
    };
    const expanded = await check(first);
    expect(expanded).toContain("4s^2+2t^2");
    expect(expanded.split("\n").length).toBeLessThanOrEqual(6);
    const detail = await check("这里的交叉项怎么就没了？用图形说，别跳步。", first);
    expect(detail).toContain("3+0-3=0");
    expect(detail).toContain("椭圆");
    expect(await check("二次型 Q=5x²-4xy+2y²。令 x=(u+v)/√2，y=(u-v)/√2。请展开并化简。"))
      .toContain("\\frac{3}{2}u^2+3uv+\\frac{11}{2}v^2");
    expect(await check("这里的交叉项呢？改用 x=u+v，y=u-v。", first)).not.toContain("3+0-3");
    expect(await check(first.replace("√2", "√3"))).not.toContain("4s^2+2t^2");
  });

  it("ends at substitution when a trailing pitfall was not requested and has no source", async () => {
    const solution = "解得 $x=4$。代回左边，$2\\times4+3=11$，等式成立。";
    const question = "求解 2x+3=11，代回核对。";
    const check = async (extra: string, tail: string) => {
      const { contract } = await prepareTurnExplanationContract({ userMessage: question + extra, mode: "explain", format: "markdown" });
      return (await enforceExplanationComplianceOnce({ contract, question: question + extra, mode: "explain",
        draftText: solution + "\n\n易错边界：" + tail, runRepairCall: async () => '{"status":"ok"}' })).text;
    };
    expect(await check("", "两边误加 3 会破坏等式。")).toBe(solution);
    expect(await check("再讲易错点。", "不要只在一边减 3。")).toContain("不要只在一边");
    expect(await check("", "两边同减 3 [1]。")).toContain("[1]");
  });

  it("does not take a rejected line count as the learner's limit", async () => {
    const contract = async (userMessage: string) => (await prepareTurnExplanationContract({ userMessage, mode: "explain", format: "markdown" })).contract;
    expect((await contract("不要写成三行，请逐步推导。")).density).toBe("deep");
    expect((await contract("不要写成三行，控制在五行。")).density).toBe("concise");
  });

  it("blocks spoilers for hint-only explain requests unless negated or quoted", async () => {
    for (const userMessage of ["只给提示，不要给答案", "Only give me a hint, don't reveal the answer"]) {
      const { contract } = await prepareTurnExplanationContract({ userMessage, mode: "explain", format: "markdown" });
      const out = await enforceExplanationComplianceOnce({ contract, question: userMessage, mode: "explain", draftText: "最终答案是 $x=2$。" });
      expect(contract.requiresFullBufferBeforeFlush && out.spoilerFallbackUsed && !out.verdict.spoilerLeaked).toBe(true);
    }
    for (const userMessage of ["不要只给提示，直接讲完整", "他说“只给提示”是什么意思？", "学习材料：\n只给提示\n\n我的问题：如何求解？"]) {
      const { contract } = await prepareTurnExplanationContract({ userMessage, mode: "explain", format: "markdown" });
      expect(contract.requiresFullBufferBeforeFlush).toBe(false);
      const draftText = "最终答案是 $x=2$。";
      const out = await enforceExplanationComplianceOnce({ contract, question: userMessage, mode: "explain", draftText });
      expect(out).toMatchObject({ text: draftText, spoilerFallbackUsed: false });
    }
  });

  it("uses the current instruction even when the checker also sees an older problem or only its tail", async () => {
    const draftText = "最终答案是 $x=2$。";
    for (const [learnerRequest, question, hide] of [
      ["请给完整解答", "只给提示\n请给完整解答", false],
      ["只给我一点提示，" + "题面".repeat(1600), "题面".repeat(1500), true],
    ] as const) {
      const { contract } = await prepareTurnExplanationContract({ userMessage: learnerRequest, mode: "explain", format: "markdown" });
      const out = await enforceExplanationComplianceOnce({ contract, question, learnerRequest, mode: "explain", draftText });
      expect(out.text.includes("x=2")).toBe(!hide);
      expect(out.spoilerFallbackUsed).toBe(hide);
    }
  });

  it("keeps requests to stop asking local unless the learner asks for a lasting change", async () => {
    const store = createMemoryStore();
    const turn = (userMessage: string) => prepareTurnExplanationContract({ userMessage, scope: SCOPE, store, mode: "explain", format: "markdown" });
    const follow = await turn("如果这个数是正数呢？请沿用刚才的条件，只用一句话回答，别再追问。");
    expect(follow.contract.maxSentences).toBe(1);
    expect(follow.contract.mustNotCodes).toContain("no_rhetorical_questions");
    expect(follow.receiptSummary).toBeUndefined();
    for (const request of ["本轮不要再追问", "别再问我", "直接讲完，不要继续提问"]) {
      expect((await turn(request)).contract.mustNotCodes).toContain("no_rhetorical_questions");
    }
    expect(await store.get(SCOPE)).toBeUndefined();
    expect((await turn("下一题")).contract.mustNotCodes).not.toContain("no_rhetorical_questions");
    await turn("以后都别再追问。");
    expect((await turn("下一题")).contract.mustNotCodes).toContain("no_rhetorical_questions");
  });

  it("uses the learner's pace for this turn and checks sentence limits before streaming", async () => {
    const prepare = async (userMessage: string) => (await prepareTurnExplanationContract({ userMessage, mode: "explain", format: "markdown" })).contract;
    expect((await prepare("请讲快一点，略去已说明的基础，直接说下一步和关键结论。")).density).toBe("concise");
    expect((await prepare("请更详细地讲解刚才的内容，补充中间步骤和每一步的理由。")).density).toBe("deep");
    const contract = await prepare("改成考试能写的表述，最多两句话。");
    expect(contract.requiresFullBufferBeforeFlush).toBe(true);
    const text = "车先减速。人仍有向前的速度。";
    const result = await enforceExplanationComplianceOnce({ contract, mode: "explain", draftText: text + "再做一道题。", runRepairCall: async () => text });
    expect(result.text).toBe(text);
    expect((await prepare("这两句话有什么区别？")).density).toBe("balanced");
    expect((await prepare("改主意了，直接讲完，不要继续提问。把原题步骤和验证写清。")).density).toBe("balanced");
  });

  it("reviews a wrong justification even if the final numbers are right, and never publishes a rejected rewrite", async () => {
    const { contract } = await prepareTurnExplanationContract({ userMessage: "请推导正交投影公式并用点积验证。", mode: "explain", format: "markdown" });
    const quote = "分母取内积只是为了避免开方。";
    const draftText = "投影系数是 $x=2$。" + quote;
    const fixed = "投影系数是 $x=2$。残差必须垂直于投影方向，两边与方向向量点乘后就得到分母。";
    const review = (text: string) => enforceExplanationComplianceOnce({ contract, draftText, mode: "explain",
      runRepairCall: async () => JSON.stringify({ status: "corrected", quote: draftText, replacement: text }) });
    expect((await review(fixed)).text).toBe(fixed);
    expect(contract.requiresFullBufferBeforeFlush).toBe(true);
    const unsafe = await review(fixed.replace("x=2", "x=3"));
    expect(unsafe.text).not.toContain("x=");
    expect(unsafe.text).not.toContain(quote);
  });
  it("keeps the original givens across a pace change and patches only the quoted reason", async () => {
    const question = "请推导方向向量变成三倍后投影会变吗？";
    const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
    const quote = "因为分母只是为了避免开方。";
    const replacement = "分母来自残差与方向正交，方向变长后系数按反比缩小。";
    const repair = vi.fn(async (_prompt: { user: string }) => JSON.stringify({ status: "corrected", quote, replacement }));
    const out = await enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText: "系数 $x=2$。" + quote,
      history: [{ role: "user", text: "u=(2,3)，v=(2,0)" }, { role: "assistant", text: "旧的推断" }, { role: "user", text: "讲快点" }], runRepairCall: repair });
    expect(JSON.parse(repair.mock.calls[0]![0].user)).toMatchObject({ question, priorQuestions: ["u=(2,3)，v=(2,0)", "讲快点"] });
    expect(repair.mock.calls[0]![0]).toMatchObject({ outputFormat: "json" });
    expect(out.text).toBe("系数 $x=2$。" + replacement);
  });

  it("distinguishes a stationary first derivative from a constant distance", async () => {
    const question = "我没懂，换个讲法。";
    const { contract } = await prepareTurnExplanationContract({userMessage:question, mode:"hint", format:"markdown"});
    const check = async (draftText:string) => (await enforceExplanationComplianceOnce({contract,question,mode:"hint",draftText})).text;
    expect(await check("看残差，垂直正是让距离在附近不改变的信号。")).toContain("距离就会变长");
    expect(await check("在垂足附近沿直线移动，距离保持不变。")).toContain("勾股定理");
    const denial = "残差垂直，不代表在垂足附近挪动时距离不变。";
    expect(await check(denial)).toBe(denial);
    const valid = "残差垂直时，距离平方的一阶变化率为零。";
    expect(await check(valid)).toBe(valid);
  });

  it("rejects an inconsistent scale claim even when the reviewer accepts a correct final vector", async () => {
    const question = "请推导非零方向向量缩放后正交投影怎么变。";
    const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
    const review = (draftText: string) => enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText,
      runRepairCall: async () => '{"status":"ok"}' });
    for (const claim of ["若把 $v$ 换成 $kv$，这个比值不变。", "计算系数时，分子和分母同时放大 9 倍后相互抵消。"]) {
      const out = await review("正交投影不变。" + claim + "系数从 1 变成三分之一。");
      expect(out.text).not.toContain(claim);
    }
    const valid = "正交投影不变。方向变成三倍，系数变成原来的三分之一。整个投影式的分子和分母同时放大 9 倍。";
    expect((await review(valid)).text).toBe(valid);
  });

  it("checks the restraint assumption in both the draft and its correction", async () => {
    const question = "急刹车时，系着三点式安全带的人为什么还会前倾？";
    const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
    const bad = "安全带给人向后的作用力，但人的上半身并不直接受到这个向后的力，它仍因惯性保持原来的前进速度。";
    const valid = "肩带绷紧时直接拉住上身。相对地面上身也在减速，若它一度比车减速慢，相对车厢仍会前倾。";
    const run = (draftText: string, replacement?: string) => enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText,
      runRepairCall: async () => JSON.stringify(replacement ? { status: "corrected", quote: draftText, replacement } : { status: "ok" }) });
    expect((await run(bad)).text).not.toContain("并不直接受到");
    expect((await run("没系肩带时，上身因惯性仍保持原速前进。")).text).not.toContain("保持原速");
    expect((await run(bad, "肩带已经拉紧，上身不受力。")).text).not.toContain("上身不受力");
    expect((await run(bad, valid)).text).toBe(valid);
    const conditional = "如果没有系安全带，上身不受肩带拉力，但躯干仍可传力。";
    expect((await run(conditional)).text).toBe(conditional);
    const ideal = "假设忽略所有水平力，上身保持原速前进。";
    expect((await run(ideal)).text).toBe(ideal);
    const distinction = "人有保持原来运动状态的趋势，肩带绷紧后上身也在减速。";
    expect((await run(distinction)).text).toBe(distinction);
    expect((await run(bad, distinction)).text).toBe(distinction);
    expect((await run("上身因惯性不一定保持原速，但肩带绷紧后上身不受力。")).text).not.toContain("上身不受力");
  });

  it("derives passenger motion from the relative velocity, including an opposite acceleration", async () => {
    const first = "请只用一个生活类比解释：汽车急刹车时，人为什么前倾？请以「惯性」开头并保留这对括号，不要给我出题。";
    const run = async (question: string, previousQuestion?: string) => {
      const { contract } = await prepareTurnExplanationContract({ userMessage: question, previousQuestion, mode: "explain", format: "markdown" });
      return (await enforceExplanationComplianceOnce({ question, contract, mode: "explain", draftText: "上身仍保持原速前进。",
        history: previousQuestion ? [{ role: "user", text: previousQuestion }] : [], runRepairCall: async () => '{"status":"uncertain"}' })).text;
    };
    expect(await run(first)).toMatch(/^「惯性」[\s\S]*\[!类比\]/u);
    const exam = await run("换成考试能写的表述，沿用这个情景。以「惯性」开头，最多两句话。", first);
    expect(exam).toMatch(/^「惯性」[^。]+。[^。]+。$/u);
    expect(await run("肩带已绷紧，区分上身相对地面和车厢的运动。")).toMatch(/肩带.*上身/u);
    expect(await run("地铁向前启动时人为什么后仰？")).toContain("向后");
    expect(await run("刹车时车速为 10 m/s，人为什么前倾，求具体位移？")).toContain("还没核实");
  });

  it("preserves the requested opening punctuation after review without relabelling other terms", async () => {
    const question = "以「惯性」开头并保留这对括号，最多两句。";
    const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
    const run = (draftText: string) => enforceExplanationComplianceOnce({ question, contract, draftText, mode: "explain",
      runRepairCall: async () => '{"status":"ok"}' });
    expect((await run("【惯性】人还在向前运动。")).text).toBe("「惯性」人还在向前运动。");
    expect((await run("惯性是保持运动状态的性质。")).text).toBe("「惯性」是保持运动状态的性质。");
    expect((await run("【摩擦】有实际受力。")).text).toBe("【摩擦】有实际受力。");
    expect((await run("汽车减速，乘客因惯性仍可能相对车厢前移。")).text).toBe("「惯性」汽车减速，乘客因惯性仍可能相对车厢前移。");
  });

  it("stops after the requested step without appending a worked example", async () => {
    const question = "我没懂，换个讲法。沿用刚才的问题，用一个具体例子只讲最容易卡住的那一步，先别给完整答案。";
    const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "hint", format: "markdown" });
    const step = "只看剩下的向量。它在原方向上还应该有分量吗？";
    const result = await enforceExplanationComplianceOnce({ contract, question, mode: "hint", draftText: step + "\n\n> [!类比]\n> 另一个例子。\n\n完整计算如下。" });
    expect(result.text).toBe(step);
  });

  it("checks a non-axis vector by computation and leaves ambiguous or zero directions alone", async () => {
    const checked = async (question: string) => {
      const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
      const check = vi.fn(async (_prompt: { user: string }) => '{"status":"ok"}');
      await enforceExplanationComplianceOnce({ contract, question, mode: "explain", draftText: "请核对正交投影。", runRepairCall: check });
      return JSON.parse(check.mock.calls[0]![0].user).projection;
    };
    expect(await checked("u=(6,2)，v=(2,2)，求正交投影。")).toMatchObject({ numerator: 16, denominator: 8, coefficient: 2, projected: [4,4] });
    expect(await checked("u=(1,-2,3)，v=(-2,0,1)，求正交投影。")).toMatchObject({ numerator: 1, denominator: 5 });
    expect(await checked("u=(6,2)，v=(0,0)，求正交投影。")).toBeUndefined();
    expect(await checked("u=(6,2)，v=(1,2)，改为 v=(2,2)，求正交投影。")).toBeUndefined();
  });

  it("keeps a paced follow-up on its problem even if the draft switches subjects", async () => {
    const history = [{ role: "user", text: "把 u=(6,2) 投影到 v=(2,2) 上。" }, { role: "assistant", text: "投影向量为 (4,4)。" }];
    const run = async (question: string, draftText: string) => {
      const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
      return enforceExplanationComplianceOnce({ history, contract, question, draftText, mode: "explain", runRepairCall: async () => "invalid" });
    };
    const short = await run("请讲快一点，最多两句话。", "换成积分计算单位圆盘的面积。");
    const complete = await run("直接讲完，沿用刚才的向量，求正交投影和残差并用点积验证。", "没有原题。");
    expect(complete.text).toContain("(2,-2)");
    expect(short.text).toContain("(4,4)");
    expect(short.text).not.toContain("积分");
    const detailed = await run("方向向量改为原来的四倍，投影会变吗？请推导。", "系数和投影都不变。");
    expect(detailed.text).toContain("1/2");
    expect(detailed.text).toContain("(4,4)");
    expect((await run("请讲快一点，改讲积分。", "积分可以表示面积。")).text).toContain("积分");
    const changed = await run("u=(6,2)，v=(2,2)。v 放大两倍，比较正交投影和系数，最多三句话。", "放大后系数变为 1/2。");
    expect(changed.text).toContain("32/32=1");
    expect(changed.text).toContain("(4,4)");
  });

  it("withholds the ready-made coefficient when the student asks for just one guiding question", async () => {
    const question = "把 u=(1,3) 投影到 v=(2,1) 上。只问我一个引导问题，不要给答案。";
    const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "hint", format: "markdown" });
    const out = await enforceExplanationComplianceOnce({ question, contract, mode: "hint",
      draftText: "直接套 $c=(u·v)/(v·v)$，你得到多少？" });
    expect(out.text).not.toContain("c=");
    expect(out.text.match(/？/gu)).toHaveLength(1);
    expect(contract.requiresFullBufferBeforeFlush).toBe(true);
  });

  it("limits a guiding turn to one question and reviews algorithm boundaries before streaming", async () => {
    const question = "用左闭右开区间。先问我一个引导问题，别报答案。";
    const store = createMemoryStore();
    await prepareTurnExplanationContract({ store, scope: SCOPE, userMessage: "以后不要反问我。", mode: "explain", format: "markdown" });
    const { contract } = await prepareTurnExplanationContract({ store, scope: SCOPE, userMessage: question, mode: "explain", format: "markdown" });
    expect(contract.reviewReasoning).not.toBe(true);
    expect(contract.mustNotCodes).not.toContain("no_rhetorical_questions");
    const out = await enforceExplanationComplianceOnce({ contract, question, mode: "explain",
      draftText: "若中点已满足条件，该移动哪一端？为什么不会漏掉答案？" });
    expect(out.text).toBe("若中点已满足条件，该移动哪一端？");
    const coded = await enforceExplanationComplianceOnce({ contract, question, mode: "explain",
      draftText: "若 `a[mid] == 3`，左侧还可能有答案吗？接着该怎么更新上界？" });
    expect(coded.text).toBe("若 `a[mid] == 3`，左侧还可能有答案吗？");
    for (const userMessage of ["给出区间如何变化和最后下标。", "给出最后位置和为什么不会越界。"]) {
      const prepared = await prepareTurnExplanationContract({ userMessage, mode: "explain", format: "markdown" });
      expect(prepared.contract).toMatchObject({ requiresFullBufferBeforeFlush: true, reviewReasoning: true });
    }
  });

  it("separates the insertion boundary from the elements left to inspect", async () => {
    const run = async (question: string, values = "-2,0,0,4") => {
      const { contract } = await prepareTurnExplanationContract({ userMessage: question, mode: "explain", format: "markdown" });
      return enforceExplanationComplianceOnce({ contract, mode: "explain", question,
        history: [{ role: "user", text: "二分查找，数组 [" + values + "] 下标从 0 开始，找第一个不小于 0 的位置。左闭右开。" },
          { role: "assistant", text: "你会怎么选初始区间？" }],
        draftText: "未检查的区间内一定有答案。", runRepairCall: async () => "invalid" });
    };
    expect((await run("直接讲完，给出区间变化和最后下标。")).text).toContain("[1,1)");
    expect((await run("换目标为 8，为什么不会越界？最多两句话。")).text).toContain("返回 4");
    expect((await run("换目标为 -5，为什么不会越界？最多两句话。")).text).toContain("返回 0");
    expect((await run("换目标为 8，为什么不会越界？最多两句话。", "5,2,4")).text).not.toContain("返回 3");
  });

  it("persists emphasized habit in Turn 1, enforces it on plain Turn 2 question, and repairs a disobeying LLM draft", async () => {
    const store = createMemoryStore();

    // Turn 1: learner emphasizes preferences in natural Chinese
    const turn1 = await prepareTurnExplanationContract({
      store,
      scope: SCOPE,
      userMessage: "我之前跟你说过，别一上来就抛公式！以后讲东西都通俗一点多举例子，别问我反问句！",
      mode: "explain",
      format: "markdown",
    });
    expect(turn1.receiptSummary).toContain("已强锁讲解习惯");
    expect(turn1.contract.turnRecencyAnchor).toContain("LOCKED_NOW:");
    expect(turn1.contract.requiresFullBufferBeforeFlush).toBe(true);

    // Turn 2: completely plain follow-up question with zero style words
    const turn2 = await prepareTurnExplanationContract({
      store,
      scope: SCOPE,
      userMessage: "讲一下格林公式",
      mode: "explain",
      format: "markdown",
    });
    expect(turn2.contract.mustForms).toEqual(expect.arrayContaining(["analogy", "tiny_example"]));
    expect(turn2.contract.mustNotCodes).toEqual(expect.arrayContaining(["no_formula_first", "no_rhetorical_questions"]));
    expect(turn2.contract.requiresFullBufferBeforeFlush).toBe(true);

    // Simulate a disobeying LLM draft that ignores all 4 rules
    const badDraft = "$$\\oint_C Pdx+Qdy = \\iint_D (Q_x - P_y)dxdy$$ 这就是格林公式 [1]，你觉得神奇吗？";
    const repairCall = vi.fn(async () =>
      [
        "> [!类比]",
        "> 把大区域切成九宫格，每个小格都逆时针转一圈 [1]。",
        "> 相邻小格共用的内边一上一下正好抵消，最后只剩最外圈边界。",
        "",
        "展开成正式形式就是 $\\oint_C Pdx+Qdy = \\iint_D (Q_x - P_y)dxdy$。",
        "",
        "> [!算例]",
        "> 取单位正方形 $D=[0,1]^2$，设 $P=0, Q=x$。",
        "> 此时 $Q_x-P_y=1$，面积积分等于 $1$，和绕边界算出的结果完全一致。",
      ].join("\n"),
    );

    const outcome = await enforceExplanationComplianceOnce({
      draftText: badDraft,
      contract: turn2.contract,
      mode: "explain",
      runRepairCall: repairCall,
    });

    expect(repairCall).toHaveBeenCalledTimes(1);
    expect(outcome.repaired).toBe(true);
    expect(outcome.verdict.adherenceScore).toBe(100);
    expect(outcome.verdict.expressionScore).toBe(100);
    expect(outcome.verdict.hardViolations).toHaveLength(0);
    expect(outcome.text).toContain("[1]");
    expect(outcome.text).toContain("> [!类比]");
    expect(outcome.text).toContain("> [!算例]");
  });

  it("extracts everyday frustrated Chinese phrasings (不是让你/怎么又忘了/分点讲/抓重点/通俗易懂)", async () => {
    const store = createMemoryStore();
    const res = await prepareTurnExplanationContract({
      store,
      scope: SCOPE,
      userMessage: "不是让你分点讲吗？怎么又忘了，给我抓重点讲得通俗易懂点",
      mode: "explain",
      format: "markdown",
    });
    expect(res.contract.mustForms).toContain("analogy");
    expect(res.contract.mustNotCodes).toContain("no_wall_of_text");
    expect(res.contract.density).toBe("concise");
    expect(res.contract.requiresFullBufferBeforeFlush).toBe(true);
  });

  it("guarantees 0% spoiler leakage in hint mode via deterministic fallback even when repair call fails or budget blocks", async () => {
    const store = createMemoryStore();
    const prepared = await prepareTurnExplanationContract({
      store,
      scope: SCOPE,
      userMessage: "这道 1^∞ 极限题我卡住了，给点提示",
      mode: "hint",
      format: "markdown",
      spoilerGuard: { enabled: true, forbiddenTokens: ["e^6"] },
    });

    const outcome = await enforceExplanationComplianceOnce({
      draftText: "最终答案是 e^6，直接用重要极限套一下就行。",
      contract: prepared.contract,
      mode: "hint",
      hintLeadFallback: "先把底数写成 1 + (u-1) 形式并核验指数部分是否趋于无穷",
      runRepairCall: async () => {
        throw new Error("DAILY_BUDGET_EXCEEDED");
      },
    });

    expect(outcome.spoilerFallbackUsed).toBe(true);
    expect(outcome.verdict.spoilerLeaked).toBe(false);
    expect(outcome.text).not.toContain("e^6");
    expect(outcome.text).not.toContain("最终答案");
  });

  it("never persists directives or emits permanent-lock receipts when allowPersist is false (ephemeral mode)", async () => {
    const patchSpy = vi.fn();
    const store: ExplanationProfileStore = {
      get: async () => undefined,
      patch: patchSpy,
    };
    const prepared = await prepareTurnExplanationContract({
      store,
      scope: SCOPE,
      userMessage: "记住以后都按我代号X-99的风格讲",
      mode: "explain",
      format: "markdown",
      allowPersist: false,
    });
    expect(patchSpy).not.toHaveBeenCalled();
    expect(prepared.receiptSummary).toBeUndefined();
    expect(prepared.newlyLockedLabels).toHaveLength(0);
    expect(prepared.contract.turnRecencyAnchor).not.toContain("LOCKED_NOW");
  });

  it("omits permanent receipt when DB patch throws, propagates auth revocation on repair, strips malformed scene, and double-guards hint fallback", async () => {
    // P1-7: failing store.patch must NOT emit permanent lock receipt
    const failingStore: ExplanationProfileStore = {
      get: async () => undefined,
      patch: async () => {
        throw new Error("DB_WRITE_FAILED");
      },
    };
    const prep = await prepareTurnExplanationContract({
      store: failingStore,
      scope: SCOPE,
      userMessage: "以后都给我画个动画",
      mode: "explain",
      format: "markdown",
    });
    expect(prep.receiptSummary).toBeUndefined();
    expect(prep.newlyLockedLabels).toHaveLength(0);
    expect(prep.contract.turnRecencyAnchor).not.toContain("LOCKED_NOW");

    // P0-4: authorization / revocation error during repair MUST propagate (never silently swallowed)
    const authErr = Object.assign(new Error("material revoked"), { code: "PRIVACY_CHANGED" });
    await expect(
      enforceExplanationComplianceOnce({
        draftText: "没有动画的普通文字。",
        contract: prep.contract,
        mode: "explain",
        runRepairCall: async () => {
          throw authErr;
        },
      }),
    ).rejects.toThrow("material revoked");

    // P1-1: malformed jingwei-scene stripped when repair degrades on budget
    const stripped = await enforceExplanationComplianceOnce({
      draftText: "先看结论。\n```jingwei-scene\n{\"kind\":\"grid_cancel\"}\n```",
      contract: prep.contract,
      mode: "explain",
      runRepairCall: async () => {
        throw Object.assign(new Error("budget"), { code: "BUDGET_EXCEEDED" });
      },
    });
    expect(stripped.text).not.toContain("jingwei-scene");
    expect(stripped.text).toContain("先看结论");

    // P0-2: hintLeadFallback containing forbidden answer falls back to guaranteed-safe static prompt
    const hintPrep = await prepareTurnExplanationContract({
      store: createMemoryStore(),
      scope: SCOPE,
      userMessage: "给提示",
      mode: "hint",
      format: "markdown",
      spoilerGuard: { enabled: true, forbiddenTokens: ["4"] },
    });
    const safeHint = await enforceExplanationComplianceOnce({
      draftText: "结果为 $4$。",
      contract: hintPrep.contract,
      mode: "hint",
      hintLeadFallback: "直接看出结果为 4",
      runRepairCall: async () => null,
    });
    expect(safeHint.spoilerFallbackUsed).toBe(true);
    expect(safeHint.verdict.spoilerLeaked).toBe(false);
    expect(safeHint.text).not.toContain("4");
  });
});
