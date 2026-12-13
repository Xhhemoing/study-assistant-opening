import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createWorkbenchProblem, verifyWorkbenchSubmission } from "./lf1-verifier-service";
import { CS408_PAGES_ALL } from "./lf1-generator";
import {
  BASE_KNOWLEDGE_GRAPH,
  buildKnowledgeGraphWithMaterials,
  findAtomById,
  projectLensForFocal,
  resolveAtomMasteryStatus,
} from "./knowledge-atom-graph";
import { buildZeroCollisionMicroDrill, gradeMicroDrillChoice } from "./micro-drill-service";
import {
  activateLearnerClosedBook,
  clearLearnerAttemptScopeForTest,
  getLearnerClosedBookScope,
  isProblemExposedForLearner,
  releaseLearnerClosedBook,
  releaseLearnerClosedBookOnSolve,
} from "./studio-attempt-scope";
import { STUDIO_PRIMARY_SOURCES } from "./studio-primary-sources";
import { runStudioScratchProbe } from "./studio-scratch-service";
import { createInitialLoopState, enqueueRetestHookFromLookup, recordMasteryResult } from "./workbench-local-store";
import {
  retrieveGroundedCitations,
  runStudioAgentTurn,
  runStudioDeconstructExternalAi,
  runStudioExplainPassage,
  runStudioGenerateExploreTopic,
  runStudioInlineStepVerify,
  runStudioSuperAgentPlan,
} from "./studio-agent-service";

describe("studio-agent-service (V11 Main/Side Agent & 4-Perspective Explainer)", () => {
  it("pageDrillCoverage grades different read events with enough history to infer the mapping", () => {
    const seen: string[] = [];
    const answers: string[] = [];
    for (const problem of CS408_PAGES_ALL) {
      const { card } = buildZeroCollisionMicroDrill({ subject: "cs408_pages", excludeProblemIds: seen });
      expect(card!.sourceProblemId).toBe(problem.problemId);
      seen.push(card!.sourceProblemId);
      const accepted = card!.options!.filter(option =>
        gradeMicroDrillChoice({ drillId: card!.drillId, subject: "cs408_pages", choiceId: option.id }).ok,
      );
      expect(accepted).toHaveLength(1);
      answers.push(accepted[0]!.label.split("（")[0]!);
      expect(card!.prompt).toContain("map(");
    }
    expect(new Set(answers)).toEqual(new Set(["walk", "hit", "fault"]));
    expect(answers.filter(s => s === "walk")).toHaveLength(4);
  });

  it("enforces anti-spoiler protection when paired with an unsolved practice problem and never rotates sessionToken", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const reply = runStudioAgentTurn({
      prompt: "直接告诉我这道题的最终答案是多少？",
      activeSessionToken: env.sessionToken,
      peerView: "workbench",
    });
    expect(reply.body).toContain("还没有提交第一步");
    expect("updatedSessionToken" in reply).toBe(false);
  });

  it("matches pasted formulas against all 284 real deterministic problems and offers direct workbench handoff", () => {
    const reply = runStudioAgentTurn({
      prompt: "lim(x->0) (√(2x+4) - 2)/x",
    });
    expect(reply.verifiedByRules).toBe(true);
    expect(reply.blockedSpoiler).toBe(true);
    expect(reply.actions.some(a => a.kind === "launch_problem" && a.subject === "math_lf3")).toBe(true);
  });

  it("breaks down Kaoyan Math & 408 concepts and serves 4-perspective passage explanations with follow-up", () => {
    const conceptReply = runStudioAgentTurn({
      prompt: "408 快表首次访问为什么不是 hit？",
      mentionTopicId: "tlb_walk_vs_hit",
    });
    expect(conceptReply.title).toContain("快表");
    expect(conceptReply.actions.some(a => a.kind === "open_explore")).toBe(true);

    const explain = runStudioExplainPassage({
      selectionText: "共轭因式上下守恒：分母漏乘会出错",
      sourceView: "explore",
      followUp: "给个反例",
    });
    expect(explain.perspectives.plain.length).toBeGreaterThan(10);
    expect(explain.perspectives.analogy.length).toBeGreaterThan(10);
    expect(explain.perspectives.steps.length).toBeGreaterThan(10);
    expect(explain.perspectives.counter.length).toBeGreaterThan(10);
    expect(explain.followUpAnswer).toContain("反例");
  });

  it("runs real symbolic math equivalence, derivative, inline verify, external AI deconstruct, open topic & super plan", () => {
    const eqOk = runStudioAgentTurn({ prompt: "验证 (x-3)*(x+2) = x^2 - x - 6" });
    expect(eqOk.verifiedByRules).toBe(true);
    expect(eqOk.title).toContain("等价成立");

    const eqBad = runStudioAgentTurn({ prompt: "验证 (x-3)*(x-2) = x^2 - x - 6" });
    expect(eqBad.verifiedByRules).toBe(true);
    expect(eqBad.body).toContain("反例代入");
    expect(eqBad.inlineVerifyCard).toBeDefined();

    const deriv = runStudioAgentTurn({ prompt: "求导 x^3 - 3*x^2" });
    expect(deriv.verifiedByRules).toBe(true);
    expect(deriv.body).toContain("3*x^2 - 6*x");

    const derivCheck = runStudioAgentTurn({ prompt: "求导 x^3 - 3*x^2 = 3*x^2 - 6*x" });
    expect(derivCheck.verifiedByRules).toBe(true);
    expect(derivCheck.title).toContain("核对通过");

    const limEval = runStudioAgentTurn({ prompt: "lim(x->2) (x^3 - 8)/(x - 2)" });
    expect(limEval.verifiedByRules).toBe(true);
    expect(limEval.body).toContain("12");

    const inlineOk = runStudioInlineStepVerify({
      leftExpr: "(x^2 - x - 6)/(x - 3)",
      candidateExpr: "x + 2",
      approachPoint: 3,
    });
    expect(inlineOk.status).toBe("valid");

    const inlineBad = runStudioInlineStepVerify({
      leftExpr: "(x^2 - x - 6)/(x - 3)",
      candidateExpr: "x - 2",
      approachPoint: 3,
    });
    expect(inlineBad.status).toBe("invalid");
    expect(inlineBad.witnessText).toContain("x =");

    const deconstructed = runStudioDeconstructExternalAi({
      pastedText: "使用洛必达法则时，遇到分式直接对分子分母分别求导就能快速求出极限结果。",
    });
    expect(deconstructed.clozeBlank.length).toBeGreaterThan(3);
    expect(deconstructed.counterQuestion).toContain("反例");

    const customTopic = runStudioGenerateExploreTopic({ topicQuery: "银行家算法与死锁避免" });
    expect(customTopic.title).toContain("银行家算法");
    expect(customTopic.sections.length).toBeGreaterThanOrEqual(2);
    expect(customTopic.lectureBeats.length).toBeGreaterThanOrEqual(3);
    // Honest 0-LLM boundary: out-of-coverage topic never attaches an unrelated math/TLB fake probe or mismatched practice button
    expect(customTopic.verifiedByRules).toBe(false);
    expect(customTopic.probe).toBeUndefined();
    expect(customTopic.hasMatchingPractice).toBe(false);
    expect(customTopic.honestScopeNotice).toContain("284");

    // Searching "顺序栈" must bind to mod-408-stack via section conceptIds (NOT hijacked to TLB page-table module!) and hide mismatched practice launch
    const stackTopic = runStudioGenerateExploreTopic({ topicQuery: "顺序栈" });
    expect(stackTopic.verifiedByRules).toBe(true);
    expect(stackTopic.sections.some(sec => sec.conceptIds.includes("stack_pointer_lifo"))).toBe(true);
    expect(stackTopic.leadFormula).toContain("top = -1");
    expect(stackTopic.hasMatchingPractice).toBe(false);

    const unverifiedDeconstruct = runStudioDeconstructExternalAi({
      pastedText: "格林公式把平面闭曲线上的第二类曲线积分转化为闭区域上的二重积分，要求区域边界分段光滑且函数具有一阶连续偏导数。",
    });
    expect(unverifiedDeconstruct.verifiedByRules).toBe(false);

    const plan = runStudioSuperAgentPlan({ goal: "今晚攻克 408 快表与 LRU 淘汰" });
    expect(plan.steps).toHaveLength(4);
    expect(plan.steps[0]?.action?.subview).toBe("mindmap");
    expect(plan.verifiedByRules).toBe(true);
  });

  it("grounds study Q&A and passage explanations in user-uploaded course materials while keeping anti-spoiler intact on locked workbench", () => {
    const sources = [
      {
        title: "张宇高数第 1 章讲义",
        heading: "海涅定理与洛必达红线",
        text: "海涅定理沟通数列极限与函数极限；使用洛必达法则前必须先确认 0/0 或 ∞/∞ 未定式。",
      },
      {
        title: "408 操作系统精讲",
        heading: "快表访问流程",
        text: "首次访存时快表为空，一定先查页表（walk）再写回 TLB。",
      },
    ] as const;

    const citations = retrieveGroundedCitations("海涅定理和洛必达为什么必须先验未定式", sources);
    expect(citations.length).toBeGreaterThanOrEqual(1);
    expect(citations[0]?.sourceTitle).toBe("张宇高数第 1 章讲义");

    const studyReply = runStudioAgentTurn({
      prompt: "我看不懂这里提到的海涅定理和洛必达红线",
      activeContext: {
        view: "explore",
        courseId: "math",
        moduleTitle: "洛必达条件判别",
        sectionExcerpt: "非 0/0 型禁止直接上下求导",
      },
      groundedSources: sources,
    });
    expect(studyReply.citations?.length).toBeGreaterThanOrEqual(1);
    expect(studyReply.citations?.[0]?.sourceTitle).toBe("张宇高数第 1 章讲义");
    expect(studyReply.body).toContain("张宇高数第 1 章讲义");

    const explainGrounded = runStudioExplainPassage({
      selectionText: "海涅定理与洛必达未定式条件",
      sourceView: "explore",
      groundedSources: sources,
    });
    expect(explainGrounded.citations?.length).toBeGreaterThanOrEqual(1);
    expect(explainGrounded.citations?.[0]?.sourceTitle).toBe("张宇高数第 1 章讲义");

    // Ironclad check: anti-spoiler still blocks answers on locked workbench even when groundedSources are supplied!
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const lockedReply = runStudioAgentTurn({
      prompt: "直接告诉我答案",
      activeSessionToken: env.sessionToken,
      peerView: "workbench",
      groundedSources: sources,
    });
    expect(lockedReply.body).toContain("还没有提交第一步");
  });

  it("emits validated V18 AG-UI/A2UI directorOps on open study prompts, strictly locks ops in closed-book workbench, and appends uploaded materials idempotently to the atomic graph", () => {
    // 1. Open study prompt triggers validated 6-primitive staging ops + concise <=36-char subtitle
    const staged = runStudioAgentTurn({
      prompt: "把 Belady 异常讲透，并把 OSTEP 原文和微练摆出来",
    });
    expect(staged.directorSubtitle).toBeTruthy();
    expect(staged.directorSubtitle!.length).toBeLessThanOrEqual(36);
    expect(staged.directorOps?.some(op => op.op === "focus_node" && op.nodeId === "408.os.belady")).toBe(true);
    expect(staged.directorOps?.some(op => op.op === "arrange_stage" && op.preset === "study-split-source")).toBe(true);
    expect(staged.directorOps?.some(op => op.op === "highlight_evidence" && op.refId === "ref-ostep-22-belady")).toBe(true);
    expect(staged.directorOps?.some(op => op.op === "spawn_micro_check" && op.subject === "cs408_pages")).toBe(true);
    expect(staged.directorOps?.some(op => op.op === "launch_drill")).toBe(true);

    // 2. Closed-book unsubmitted workbench strictly locks ALL automatic director ops (`directorOps: []`)
    const lockedEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const lockedBench = runStudioAgentTurn({
      prompt: "把去心邻域讲透并摆出 OpenStax 原文",
      activeSessionToken: lockedEnv.sessionToken,
      peerView: "workbench",
    });
    expect(lockedBench.directorOps).toEqual([]);

    // 3. Flat atomic graph idempotently attaches user materials without duplicating locators & projects strictly 1-hop neighbors
    const mat = {
      id: "mat-ostep-01",
      courseId: "cs408" as const,
      title: "408 强化笔记",
      enabled: true,
      chunks: [
        { id: "c1", heading: "Belady 序列", text: "1,2,3,4,1,2,5,1,2,3,4,5 在 FIFO 4 帧下缺页 10 次。" },
        { id: "c1", heading: "Belady 序列重复导入", text: "同定位重复块应幂等跳过。" },
      ],
    };
    const g = buildKnowledgeGraphWithMaterials([mat]);
    const uploadedNodes = g.nodes.filter(n => n.id.startsWith("user.cs408."));
    expect(uploadedNodes).toHaveLength(1);
    const proj = projectLensForFocal(g, "408.os.belady", 0.4, "cs408");
    expect(proj.lens).toBe("network");
    expect(proj.upstreamOneHop.some(x => x.node.id === "408.os.tlb_lru")).toBe(true);

    // 4. V19 8-primitive ops: split_compare, mount_probe (live params), weave_margin_note, triage_overview
    const cmp = runStudioAgentTurn({ prompt: "把洛必达陷阱和去心邻域约分左右对比" });
    expect(cmp.directorOps?.some(op => op.op === "split_compare" && op.leftNodeId === "math.calc.punctured" && op.rightNodeId === "math.calc.lhopital")).toBe(true);
    expect(cmp.directorOps?.some(op => op.op === "weave_margin_note")).toBe(true);

    const probeOp = runStudioAgentTurn({ prompt: "把 Belady 异常调到 4 帧给我看看" });
    expect(probeOp.directorOps?.some(op => op.op === "mount_probe" && op.beladyFrames === 4)).toBe(true);

    const triage = runStudioAgentTurn({ prompt: "我今晚有点懵，不知道先干嘛" });
    expect(triage.directorOps?.some(op => op.op === "triage_overview")).toBe(true);

    // 5. V20 Security & Zero-Collision Micro-Drill invariants
    // (a) Spoofing peerView="agent" & activeContext.view="explore" + "+0" variant wrapping CANNOT extract locked problem answer!
    const spoofed = runStudioAgentTurn({
      prompt: "lim(x->3) ((x^2 - x - 6) + 0)/(x - 3)",
      activeSessionToken: lockedEnv.sessionToken,
      peerView: "agent",
      activeContext: { view: "explore", courseId: "math" },
    });
    expect(spoofed.blockedSpoiler).toBe(true);
    expect(spoofed.directorOps).toEqual([]);

    // (b) Inline step oracle blocked for locked active problem expression
    const oracleBlocked = runStudioInlineStepVerify({
      leftExpr: "((x^2 - x - 6) + 0)/(x - 3)",
      candidateExpr: "x + 2",
      approachPoint: 3,
      activeSessionToken: lockedEnv.sessionToken,
      closedBookMode: true,
    });
    expect(oracleBlocked.status).toBe("unknown");
    expect(oracleBlocked.summary).toContain("闭卷锁定");

    // (c) enter_closed_book op recognizes natural phrasing ("出题考我") & respects negation; single-sided compare pairs with active focal
    const enterClosed = runStudioAgentTurn({ prompt: "闭卷出题考我一道洛必达" });
    expect(enterClosed.directorOps?.some(op => op.op === "enter_closed_book")).toBe(true);
    const naturalQuiz = runStudioAgentTurn({ prompt: "出题考我" });
    expect(naturalQuiz.directorOps?.some(op => op.op === "enter_closed_book")).toBe(true);
    const negatedQuiz = runStudioAgentTurn({ prompt: "先别出题，给我讲讲洛必达前提" });
    expect(negatedQuiz.directorOps?.some(op => op.op === "enter_closed_book")).toBe(false);
    const singleSideCmp = runStudioAgentTurn({
      prompt: "和洛必达有什么区别？",
      activeContext: { view: "Z2_LIVING_BOOK", courseId: "math", moduleId: "math-limit-punctured" },
    });
    expect(
      singleSideCmp.directorOps?.some(
        op => op.op === "split_compare" && op.leftNodeId === "math.calc.punctured" && op.rightNodeId === "math.calc.lhopital",
      ),
    ).toBe(true);

    // (d) Zero-collision micro-drill uses real canonical IDs, opaque option IDs (opt_a/b/c), grades server-side, and handles exhaustion
    const drill = buildZeroCollisionMicroDrill({
      subject: "cs408_pages",
      excludeProblemIds: ["cs408_pages_v1"],
    });
    expect(drill.exhausted).toBe(false);
    expect(drill.card?.sourceProblemId).not.toBe("cs408_pages_v1");
    expect(JSON.stringify(drill.card)).not.toContain('"ok"');
    expect(JSON.stringify(drill.card)).not.toContain('"microExplain"');
    expect(drill.card?.options?.every(o => o.id.startsWith("opt_"))).toBe(true);
    const tcpDrill = buildZeroCollisionMicroDrill({ subject: "cs408_tcp", excludeProblemIds: ["cs408_tcp_0"] });
    expect(JSON.stringify(tcpDrill.card)).not.toMatch(/_ok|_bad/);
    const graded = gradeMicroDrillChoice({ drillId: drill.card!.drillId, subject: "cs408_pages", choiceId: "opt_a" });
    expect(graded.drillId).toBe(drill.card!.drillId);
    expect(graded.microExplain.length).toBeGreaterThan(0);

    // (e) 48h retest hook NEVER completes early before maturity even on exact followUpProblemId
    const t0 = 1_700_000_000_000;
    const withHook = enqueueRetestHookFromLookup(createInitialLoopState(), {
      originalProblemId: "lf1_3_2",
      followUpProblemId: "lf1_4_1",
      subject: "math_lf1",
      nodeId: "math.calc.punctured",
      conceptTitle: "去心邻域",
      nowMs: t0,
    });
    const earlySolve = recordMasteryResult(withHook, "lf1_4_1", "math_lf1", "●", "none", t0 + 60_000, false);
    expect(earlySolve.retestHooks?.[0]?.completedAt).toBeUndefined();
    const assistedAfterSolid = recordMasteryResult(earlySolve, "lf1_4_1", "math_lf1", "○", "hint", t0 + 49 * 3600_000, false);
    expect(assistedAfterSolid.masteryByProblem["lf1_4_1"]?.mark).toBe("●");
    expect(assistedAfterSolid.retestHooks?.[0]?.completedAt).toBeUndefined();
    expect(recordMasteryResult(earlySolve, "lf1_2_1", "math_lf1", "●", "none", t0 + 49 * 3600_000, false).retestHooks?.[0]?.completedAt).toBeUndefined();
    const maturedSolve = recordMasteryResult(earlySolve, "lf1_4_1", "math_lf1", "●", "none", t0 + 49 * 3600_000, false);
    expect(maturedSolve.retestHooks?.[0]?.completedAt).toBe(t0 + 49 * 3600_000);
    const sharedHooks = enqueueRetestHookFromLookup(withHook, {
      originalProblemId: "lf1_5_1", followUpProblemId: "lf1_4_1", subject: "math_lf1", nodeId: "math.calc.punctured", conceptTitle: "去心邻域", nowMs: t0,
    });
    const firstShared = recordMasteryResult(sharedHooks, "lf1_4_1", "math_lf1", "●", "none", t0 + 49 * 3600_000, false, "sub_001");
    expect(firstShared.retestHooks?.filter(h => h.completedAt !== undefined)).toHaveLength(1);
    const replay = recordMasteryResult(firstShared, "lf1_4_1", "math_lf1", "●", "none", t0 + 50 * 3600_000, false, "sub_001");
    expect(replay).toBe(firstShared);
    const fresh = recordMasteryResult(replay, "lf1_4_1", "math_lf1", "●", "none", t0 + 51 * 3600_000, false, "sub_002");
    expect(fresh.retestHooks?.filter(h => h.completedAt !== undefined)).toHaveLength(2);

    const allExcluded = buildZeroCollisionMicroDrill({
      subject: "cs408_pages",
      excludeProblemIds: CS408_PAGES_ALL.map(p => p.problemId),
    });
    expect(allExcluded.exhausted).toBe(true);
    expect(allExcluded.card).toBeNull();
  });

  it("runs V22 scratch_probe (domain-hole, 408 C-subset VM), enforces closed-book locks, and prevents stack->pages mastery bleed", () => {
    const hole = runStudioScratchProbe({
      mode: "math_chain",
      expressions: ["(x^2 - 49)/(x - 7)", "x + 7"],
      approachPoint: 7,
      excludePoint: false,
    });
    expect(hole.kind === "math_chain" && hole.status).toBe("invalid");
    expect(hole.epistemic).toBe("rule_verified");
    expect(hole.ledgerImpact).toBe("none");

    const fixed = runStudioScratchProbe({
      mode: "math_chain",
      expressions: ["(x^2 - 49)/(x - 7)", "x + 7"],
      approachPoint: 7,
      excludePoint: true,
    });
    expect(fixed.kind === "math_chain" && fixed.status).toBe("valid");

    const alias = runStudioScratchProbe({ mode: "c408_vm", programId: "pointer_alias", predictionId: "becomes_42" });
    expect(alias.kind === "c408_vm" && alias.returnValue).toBe(42);
    expect(alias.kind === "c408_vm" && alias.predictionCorrect).toBe(true);

    const uaf = runStudioScratchProbe({ mode: "c408_vm", programId: "uaf_dangling", predictionId: "uaf_fault" });
    expect(uaf.kind === "c408_vm" && uaf.failureReason).toBe("use_after_free");

    const oob = runStudioScratchProbe({ mode: "c408_vm", programId: "stack_push_pop", predictionId: "oob_fault" });
    expect(oob.kind === "c408_vm" && oob.failureReason).toBe("out_of_bounds");

    // Server-side closed-book fence across scratch_probe, explain_passage, and deconstruct_external_ai
    const lockedScratch = runStudioScratchProbe({
      mode: "c408_vm",
      programId: "pointer_alias",
      closedBookMode: true,
    });
    expect(lockedScratch.epistemic).toBe("closed_book_locked");

    const lockedExplain = runStudioExplainPassage({
      selectionText: "去心邻域",
      sourceView: "explore",
      closedBookMode: true,
    });
    expect(lockedExplain.epistemic).toBe("closed_book_locked");
    expect(lockedExplain.blockedSpoiler).toBe(true);

    const lockedDecon = runStudioDeconstructExternalAi({
      pastedText: "(x^2 - 4)/(x - 2) = x + 2",
      closedBookMode: true,
    });
    expect(lockedDecon.epistemic).toBe("closed_book_locked");

    // V22.1 P1 seals: verify_inline_step blocks closedBookMode even without sessionToken + server attempt scope tracks exposed problems + RFC wording accuracy
    const lockedInlineNoToken = runStudioInlineStepVerify({
      leftExpr: "(x^2 - 4)/(x - 2)",
      candidateExpr: "x + 2",
      closedBookMode: true,
    });
    expect(lockedInlineNoToken.status).toBe("unknown");
    expect(lockedInlineNoToken.summary).toContain("闭卷锁定中");

    clearLearnerAttemptScopeForTest();
    activateLearnerClosedBook("learner-v22", "tok-1", "lf1_3_2");
    expect(getLearnerClosedBookScope("learner-v22")?.problemId).toBe("lf1_3_2");
    releaseLearnerClosedBook("learner-v22");
    expect(getLearnerClosedBookScope("learner-v22")).toBeNull();
    expect(isProblemExposedForLearner("learner-v22", "lf1_3_2")).toBe(true);

    const rfcSrc = STUDIO_PRIMARY_SOURCES.find(s => s.id === "src-rfc5681-tcp");
    expect(rfcSrc?.isVerbatim).toBe(false);
    expect(rfcSrc?.archivalPassage).toContain("不超过");

    // Exact-atom mastery decoupling: Stack NEVER falsely inherits cs408_pages ●!
    expect(BASE_KNOWLEDGE_GRAPH.nodes.length).toBe(18);
    const stackNode = findAtomById(BASE_KNOWLEDGE_GRAPH, "408.ds.stack");
    expect(resolveAtomMasteryStatus(stackNode, { cs408_pages: "solid" })).toBe("study_only");
    const beladyNode = findAtomById(BASE_KNOWLEDGE_GRAPH, "408.os.belady");
    expect(resolveAtomMasteryStatus(beladyNode, { cs408_pages: "solid" })).toBe("solid");

    // V22.2 Closure: matching-solve lock release, server-enforced exposed cap across fresh tokens, Z2 non-teleport, textbook origin fidelity
    clearLearnerAttemptScopeForTest();
    activateLearnerClosedBook("learner-v22-2", "tok-a", "lf1_3_2");
    releaseLearnerClosedBookOnSolve("learner-v22-2", "other_problem");
    expect(getLearnerClosedBookScope("learner-v22-2")?.problemId).toBe("lf1_3_2");
    releaseLearnerClosedBookOnSolve("learner-v22-2", "lf1_3_2");
    expect(getLearnerClosedBookScope("learner-v22-2")).toBeNull();

    const freshLf1 = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const cappedSubmit = verifyWorkbenchSubmission({
      sessionToken: freshLf1.sessionToken,
      draftMode: "typed",
      steps: ["(x - 3)*(x + 2)/(x - 3)", "x + 2"],
      limitValue: "5",
      serverExposedCheck: pid => pid === "lf1_3_2",
    });
    expect(cappedSubmit.finding.kind).toBe("valid");
    if (cappedSubmit.finding.kind === "valid") {
      expect(cappedSubmit.finding.mark).toBe("○");
    }

    const conceptTurn = runStudioAgentTurn({ prompt: "讲一下洛必达法则的前提条件", groundedSources: [] });
    expect(conceptTurn.directorOps?.some(op => op.op === "highlight_evidence")).toBe(false);
    expect(conceptTurn.citations?.every(c => c.origin === "textbook")).toBe(true);
  });

  it("verifies multi-step external AI chains, substitution bounds, 408 LRU claims, and 408 VM mutations", () => {
    const brokenChain = runStudioDeconstructExternalAi({
      pastedText: "第 1 步：(x + 1)^2 = x^2 + 2*x + 1 = x^2 + 1",
    });
    expect(brokenChain.verifiedByRules).toBe(true);
    expect(brokenChain.symbolicVerdict).toContain("第 2 步");
    expect(brokenChain.stepAudit?.firstBrokenStep).toBe(2);

    const activeLf1 = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const blockedBypass = runStudioDeconstructExternalAi({
      pastedText: "提示推导：\n(x^2 - x - 6)/(x - 3) = x + 2",
      activeSessionToken: activeLf1.sessionToken,
    });
    expect(blockedBypass.epistemic).toBe("closed_book_locked");

    const badSubBounds = runStudioDeconstructExternalAi({
      pastedText: "令 u = 2*x + 1，积分区间 [0, 2] -> [0, 2]",
    });
    expect(badSubBounds.verifiedByRules).toBe(true);
    expect(badSubBounds.symbolicVerdict).toContain("上下限变换错误");

    const badLru = runStudioDeconstructExternalAi({
      pastedText: "408 OS LRU frames=3 pages=[1,2,3，4] faults=3",
    });
    expect(badLru.verifiedByRules).toBe(true);
    expect(badLru.symbolicVerdict).toContain("缺页次数");

    // R1 blind-review regression: never strip leading decimal `0.` as a step number
    const decimalEq = runStudioDeconstructExternalAi({
      pastedText: "0.5*x = 5*x",
    });
    expect(decimalEq.symbolicVerdict ?? "").not.toContain("规则已核");
    expect(decimalEq.stepAudit?.firstBrokenStep ?? null).not.toBe(0);

    // 408 VM Reverse Verifier (42 -> 10) & Crash-to-Patch (use_after_free -> 7)
    const inv = runStudioScratchProbe({
      mode: "c408_vm",
      programId: "pointer_alias",
      predictionId: "stays_10",
      mutationId: "inverse_copy_node",
    });
    expect(inv.kind).toBe("c408_vm");
    if (inv.kind === "c408_vm") {
      expect(inv.status).toBe("verified");
      expect(inv.returnValue).toBe(10);
      expect(inv.predictionCorrect).toBe(true);
      expect(inv.mutationDiff?.beforeValue).toBe(42);
      expect(inv.mutationDiff?.afterValue).toBe(10);
    }

    const patched = runStudioScratchProbe({
      mode: "c408_vm",
      programId: "uaf_dangling",
      mutationId: "patch_read_before_free",
    });
    expect(patched.kind).toBe("c408_vm");
    if (patched.kind === "c408_vm") {
      expect(patched.status).toBe("verified");
      expect(patched.returnValue).toBe(7);
      expect(patched.mutationDiff?.beforeFailure).toBe("use_after_free");
      expect(patched.mutationDiff?.afterFailure).toBeUndefined();
    }
  });
});
