import { describe, expect, it, vi } from "vitest";
import type { ExplanationProfileV1, Scope } from "@aistudy/contracts";
import {
  enforceExplanationComplianceOnce,
  prepareTurnExplanationContract,
  type ExplanationProfileStore,
} from "./compliant-explanation-gate";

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
