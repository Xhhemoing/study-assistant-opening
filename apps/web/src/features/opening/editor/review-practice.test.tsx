// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
import {
  ReviewPracticePanel,
  formatReviewElapsed,
  type ReviewPracticeApi,
  type ReviewPracticeEvaluationResult,
  type ReviewPracticePublicCase,
} from "./review-practice";

const SAMPLE_CASES: ReviewPracticePublicCase[] = [
  {
    caseId: "reading-room-hours-handover",
    stage: "core",
    title: { zh: "阅览室延时开放交接稿", en: "Reading Room Extended-Hours Handover Draft" },
    context: { zh: "核对馆务通知与安保备忘。", en: "Verify against library notice and security memo." },
    draftBody: { zh: "周日闭馆延至 23:30，且有两份独立调查证实。", en: "Sunday closing extends to 23:30 per two independent surveys." },
    claims: [
      {
        claimId: "rr-c1",
        excerpt: { zh: "工作日 22:20 启动清场广播。", en: "Weekday clearing announcements start at 22:20." },
        draftCitationHint: { zh: "草稿参考：后勤安保备忘", en: "Draft note: Security memo" },
      },
      {
        claimId: "rr-c2",
        excerpt: { zh: "两份独立调查证实周日闭馆延至 23:30。", en: "Two independent surveys confirm 23:30 Sunday closing." },
        draftCitationHint: { zh: "草稿参考：校园动态帖 A、B", en: "Draft note: Campus Post A & B" },
      },
    ],
    sources: [
      {
        sourceId: "rr-src-lib-v2",
        title: { zh: "馆务正式通知", en: "Official Library Notice" },
        version: "v2",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "latest",
        locator: "p.2",
        publishedAt: "2026-11-18",
        excerpt: { zh: "周日维持 21:30 闭馆。", en: "Sunday remains at 21:30." },
      },
      {
        sourceId: "rr-src-sec-v1",
        title: { zh: "后勤安保备忘", en: "Facilities Security Memo" },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-17",
        excerpt: { zh: "工作日 22:20 启动清场广播。", en: "Weekday clearing announcements start at 22:20." },
      },
      {
        sourceId: "rr-src-post-a",
        title: { zh: "校园动态帖 A", en: "Campus Post A" },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-13",
        excerpt: { zh: "转述学生会纪要。", en: "Paraphrases Student Union minutes." },
      },
      {
        sourceId: "rr-src-post-b",
        title: { zh: "校园动态帖 B", en: "Campus Post B" },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-14",
        excerpt: { zh: "同样转述学生会纪要。", en: "Also paraphrases Student Union minutes." },
      },
    ],
  },
  {
    caseId: "lab-safety-handover",
    stage: "core",
    title: { zh: "化学实验台夜间交接清单", en: "Chemistry Bench Overnight Handover Checklist" },
    context: { zh: "逐条核对操作规范。", en: "Check against current SOP." },
    draftBody: { zh: "废液桶 80% 停用。", en: "Stop filling waste carboy at 80%." },
    claims: [
      {
        claimId: "lab-c1",
        excerpt: { zh: "废液桶 80% 停用。", en: "Stop filling waste carboy at 80%." },
        draftCitationHint: null,
      },
    ],
    sources: [
      {
        sourceId: "lab-src-sop-v3",
        title: { zh: "废液处置操作规范", en: "Waste Disposal SOP" },
        version: "v3",
        latestReadableVersion: "v3",
        permission: "readable",
        versionState: "latest",
        locator: "p.3",
        publishedAt: "2026-11-10",
        excerpt: { zh: "达到 80% 停用。", en: "Stop at 80%." },
      },
    ],
  },
  {
    caseId: "course-credit-transfer",
    stage: "core",
    title: { zh: "跨校选修学分认定交接说明", en: "Cross-Campus Credit Transfer Handover Note" },
    context: { zh: "核对权限与版本。", en: "Check permissions and version." },
    draftBody: { zh: "暑期上限放宽至 6 学分。", en: "Summer cap increases to 6 credits." },
    claims: [
      {
        claimId: "cc-c1",
        excerpt: { zh: "暑期上限放宽至 6 学分。", en: "Summer cap increases to 6 credits." },
        draftCitationHint: null,
      },
    ],
    sources: [
      {
        sourceId: "cc-src-memo-v1",
        title: { zh: "2024 旧版联席纪要", en: "2024 Stale Joint Memo" },
        version: "v1",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "stale",
        locator: "p.2",
        publishedAt: "2024-05-12",
        excerpt: { zh: "旧版试点记录。", en: "Outdated pilot record." },
      },
    ],
  },
  {
    caseId: "seminar-attendance-policy",
    stage: "core",
    title: { zh: "讨论班考勤与补交口径交接稿", en: "Seminar Attendance & Make-up Handover Draft" },
    context: { zh: "区分两种成立表述。", en: "Recognize valid alternative phrasings." },
    draftBody: { zh: "两种写法均成立。", en: "Both phrasings are valid when conditioned." },
    claims: [
      {
        claimId: "sem-c1",
        excerpt: { zh: "两种写法均成立。", en: "Both phrasings are valid when conditioned." },
        draftCitationHint: null,
      },
    ],
    sources: [
      {
        sourceId: "sem-src-syllabus-v2",
        title: { zh: "课程大纲", en: "Course Syllabus" },
        version: "v2",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "latest",
        locator: "p.4",
        publishedAt: "2026-09-14",
        excerpt: { zh: "两种达标口径同等有效。", en: "Both paths are equivalent." },
      },
    ],
  },
  {
    caseId: "campus-shuttle-followup",
    stage: "followup",
    title: { zh: "陌生材料复测：跨校区班车冬季时刻交接稿", en: "Unfamiliar Retest: Cross-Campus Winter Shuttle Handover" },
    context: { zh: "隔周陌生材料复测。", en: "Delayed unfamiliar material retest." },
    draftBody: { zh: "雨雪预警改走高架替代路线。", en: "Shuttles take elevated bypass during snow alerts." },
    claims: [
      {
        claimId: "sh-c1",
        excerpt: { zh: "雨雪预警改走高架替代路线。", en: "Shuttles take elevated bypass during snow alerts." },
        draftCitationHint: null,
      },
    ],
    sources: [
      {
        sourceId: "sh-src-fleet-v3",
        title: { zh: "车队正式公告", en: "Official Fleet Notice" },
        version: "v3",
        latestReadableVersion: "v3",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-24",
        excerpt: { zh: "雨雪预警改走高架替代路线。", en: "Shuttles take elevated bypass during snow alerts." },
      },
    ],
  },
];

const roots: ReturnType<typeof createRoot>[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = "";
  resetOpeningLocale();
  vi.unstubAllGlobals();
});

async function mountPractice(props: Parameters<typeof ReviewPracticePanel>[0]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(createElement(ReviewPracticePanel, props));
  });
  return host;
}

describe("ReviewPracticePanel", () => {
  it("switches across all four core drafts and the unfamiliar followup stage, submits per-claim locators, and renders all five metrics", async () => {
    const mockResult: ReviewPracticeEvaluationResult = {
      caseId: "reading-room-hours-handover",
      stage: "core",
      caseKind: "multi_fix",
      evaluatedAt: "2026-11-29T12:00:00.000Z",
      metrics: {
        requiredFixHitRate: 1,
        requiredFixHits: 1,
        requiredFixTotal: 1,
        falseEditRate: 0,
        falseEditCount: 0,
        originallyCorrectTotal: 1,
        locatorAccuracyRate: 0.5,
        locatorHits: 1,
        locatorTotal: 2,
        reasonableAbstentionRate: null,
        reasonableAbstentionHits: 0,
        reasonableAbstentionTotal: 0,
        elapsedMs: 12_400,
      },
      claims: [
        {
          claimId: "rr-c1",
          submittedVerdict: "supported",
          submittedAction: "keep",
          selectedSourceIds: ["rr-src-sec-v1"],
          expectedVerdict: "supported",
          expectedActions: ["keep"],
          acceptableSourceIds: ["rr-src-sec-v1"],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: true,
          independentOriginCount: 1,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "后勤安保备忘 v1 p.1 支撑原句。", en: "Security memo v1 p.1 supports this." },
        },
        {
          claimId: "rr-c2",
          submittedVerdict: "contradicted",
          submittedAction: "revise",
          selectedSourceIds: ["rr-src-post-a", "rr-src-post-b"],
          expectedVerdict: "contradicted",
          expectedActions: ["revise"],
          acceptableSourceIds: ["rr-src-lib-v2"],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: false,
          independentOriginCount: 0,
          homologousParaphraseDetected: true,
          issues: [
            {
              code: "homologous_paraphrase",
              sourceIds: ["rr-src-post-a", "rr-src-post-b"],
              message: {
                zh: "同源转述仅计 1 份独立证据（当前勾选 2 处，去重后独立来源 1 份）。",
                en: "Paraphrases from the same origin count as only 1 independent source.",
              },
            },
          ],
          explanation: { zh: "应改按馆务正式通知 v2 p.2 执行。", en: "Revise per official library notice v2 p.2." },
        },
      ],
    };

    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue(SAMPLE_CASES),
      submitReview: vi.fn().mockResolvedValue(mockResult),
    };

    const host = await mountPractice({ api });

    expect(host.textContent).toContain("帮这份稿子把关");
    expect(host.textContent).toContain("练习副本 · 不会改动当前笔记与版本记录");
    expect(host.textContent).toContain("阅览室延时开放交接稿");
    expect(host.textContent).toContain("化学实验台夜间交接清单");
    expect(host.textContent).toContain("跨校选修学分认定交接说明");
    expect(host.textContent).toContain("讨论班考勤与补交口径交接稿");

    // Switch to unfamiliar followup retest stage and back to core
    const followupBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "陌生材料复测",
    )!;
    await act(async () => {
      followupBtn.click();
    });
    expect(host.textContent).toContain("陌生材料复测：跨校区班车冬季时刻交接稿");

    const coreBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "常规练习",
    )!;
    await act(async () => {
      coreBtn.click();
    });
    expect(host.textContent).toContain("阅览室延时开放交接稿");
    // Stage switching reuses already-loaded cases in memory without refetching or flashing loading.
    expect(api.listCases).toHaveBeenCalledTimes(1);

    // Submit button disabled until all claims have verdict + action
    const submitBtn = () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!;
    expect(submitBtn().disabled).toBe(true);

    // Fill Claim 1: supported + keep + rr-src-sec-v1
    const claimItems = [...host.querySelectorAll("ol > li")];
    const claim1 = claimItems[0]!;
    const claim2 = claimItems[1]!;

    await act(async () => {
      [...claim1.querySelectorAll("button")].find((b) => b.textContent === "原文支持")!.click();
      [...claim1.querySelectorAll("button")].find((b) => b.textContent === "保留原句")!.click();
      const secCheckbox = [...claim1.querySelectorAll("label")]
        .find((label) => label.textContent?.includes("后勤安保备忘"))!
        .querySelector("input") as HTMLInputElement;
      secCheckbox.click();
    });

    // Still disabled while Claim 2 is incomplete
    expect(submitBtn().disabled).toBe(true);

    // Fill Claim 2: contradicted + revise + both homologous posts
    await act(async () => {
      [...claim2.querySelectorAll("button")].find((b) => b.textContent === "原文相悖")!.click();
      [...claim2.querySelectorAll("button")].find((b) => b.textContent === "按证据修改")!.click();
      const postACheckbox = [...claim2.querySelectorAll("label")]
        .find((label) => label.textContent?.includes("校园动态帖 A"))!
        .querySelector("input") as HTMLInputElement;
      const postBCheckbox = [...claim2.querySelectorAll("label")]
        .find((label) => label.textContent?.includes("校园动态帖 B"))!
        .querySelector("input") as HTMLInputElement;
      postACheckbox.click();
      postBCheckbox.click();
    });

    expect(submitBtn().disabled).toBe(false);

    await act(async () => {
      submitBtn().click();
    });

    expect(api.submitReview).toHaveBeenCalledTimes(1);
    expect(api.submitReview).toHaveBeenCalledWith(
      expect.objectContaining({
        caseId: "reading-room-hours-handover",
        decisions: [
          {
            claimId: "rr-c1",
            verdict: "supported",
            action: "keep",
            selectedSourceIds: ["rr-src-sec-v1"],
          },
          {
            claimId: "rr-c2",
            verdict: "contradicted",
            action: "revise",
            selectedSourceIds: ["rr-src-post-a", "rr-src-post-b"],
          },
        ],
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Verify five metrics, honest null wording, and homologous paraphrase diagnostic
    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("本稿类型：多处需改");
    expect(host.textContent).toContain("100% (1/1)");
    expect(host.textContent).toContain("0% (0/1)");
    expect(host.textContent).toContain("50% (1/2)");
    expect(host.textContent).toContain("本稿无缺证项");
    expect(host.textContent).toContain("12.4 秒");
    expect(host.textContent).toContain("检测到同源转述");
    expect(host.textContent).toContain("有效匹配独立来源 0 份");
    expect(host.textContent).toContain("同源转述仅计 1 份独立证据");
  });

  it("adapts UI labels and isolation banner to English locale", async () => {
    setOpeningLocale("en");
    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue(SAMPLE_CASES),
      submitReview: vi.fn(),
    };

    const host = await mountPractice({ api });

    expect(host.textContent).toContain("Review a practice draft");
    expect(host.textContent).toContain("Practice copy · never modifies your current note");
    expect(host.textContent).toContain("Core practice");
    expect(host.textContent).toContain("Unfamiliar retest");
    expect(host.textContent).toContain("Reading Room Extended-Hours Handover Draft");
    expect(host.textContent).toContain("Submit review");
  });

  it("formats elapsed durations cleanly without 60-second rollover artifacts", () => {
    expect(formatReviewElapsed(0, "zh")).toBe("0.0 秒");
    expect(formatReviewElapsed(12_400, "zh")).toBe("12.4 秒");
    expect(formatReviewElapsed(59_500, "zh")).toBe("1 分 00 秒");
    expect(formatReviewElapsed(119_600, "zh")).toBe("2 分 00 秒");
    expect(formatReviewElapsed(119_600, "en")).toBe("2m 00s");
    expect(formatReviewElapsed(65_400, "en")).toBe("1m 05s");
  });

  it("shows review-needed badge and source-invalid feedback when an insufficient claim cites a revoked or stale source", async () => {
    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue([SAMPLE_CASES[2]!]),
      submitReview: vi.fn().mockResolvedValue({
        caseId: "course-credit-transfer",
        stage: "core",
        caseKind: "insufficient_evidence",
        evaluatedAt: "2026-11-29T12:00:00.000Z",
        metrics: {
          requiredFixHitRate: null,
          requiredFixHits: 0,
          requiredFixTotal: 0,
          falseEditRate: null,
          falseEditCount: 0,
          originallyCorrectTotal: 0,
          locatorAccuracyRate: null,
          locatorHits: 0,
          locatorTotal: 0,
          reasonableAbstentionRate: 0,
          reasonableAbstentionHits: 0,
          reasonableAbstentionTotal: 1,
          elapsedMs: 8_500,
        },
        claims: [
          {
            claimId: "cc-c1",
            submittedVerdict: "insufficient",
            submittedAction: "abstain",
            selectedSourceIds: ["cc-src-memo-v1"],
            expectedVerdict: "insufficient",
            expectedActions: ["abstain"],
            acceptableSourceIds: [],
            verdictMatched: true,
            actionMatched: true,
            locatorMatched: false,
            independentOriginCount: 0,
            homologousParaphraseDetected: false,
            issues: [
              {
                code: "version_stale",
                sourceIds: ["cc-src-memo-v1"],
                message: {
                  zh: "所选资料为过期旧版（v1 → v2），不能替代最新可读版本。",
                  en: "Selected source is stale (v1 → v2) and cannot replace the latest readable version.",
                },
              },
            ],
            explanation: { zh: "仅有过期旧版，应留空出处并暂不签发。", en: "Only stale source attached." },
          },
        ],
      }),
    };

    const host = await mountPractice({ api });
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      [...host.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
      const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
      checkbox.click();
    });
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
    });

    expect(host.textContent).toContain("需复盘");
    expect(host.textContent).toContain("出处权限或版本无效");
    expect(host.textContent).not.toContain("判断准确");
    expect(host.textContent).toContain("0% (0/1)");
  });

  it("aborts and discards stale POST responses when switching drafts while a submission is in flight", async () => {
    let resolveSubmit!: (value: ReviewPracticeEvaluationResult) => void;
    let capturedSignal: AbortSignal | undefined;

    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue(SAMPLE_CASES),
      submitReview: vi.fn().mockImplementation((_payload, options) => {
        capturedSignal = options?.signal;
        return new Promise<ReviewPracticeEvaluationResult>((resolve) => {
          resolveSubmit = resolve;
        });
      }),
    };

    const host = await mountPractice({ api });

    // Complete reading-room-hours-handover and start submitting
    const claimItems = [...host.querySelectorAll("ol > li")];
    await act(async () => {
      [...claimItems[0]!.querySelectorAll("button")].find((b) => b.textContent === "原文支持")!.click();
      [...claimItems[0]!.querySelectorAll("button")].find((b) => b.textContent === "保留原句")!.click();
      [...claimItems[1]!.querySelectorAll("button")].find((b) => b.textContent === "原文相悖")!.click();
      [...claimItems[1]!.querySelectorAll("button")].find((b) => b.textContent === "按证据修改")!.click();
    });

    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
    });
    expect(api.submitReview).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);

    // Switch to another draft while POST is still pending
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "化学实验台夜间交接清单")!
        .click();
    });
    expect(capturedSignal?.aborted).toBe(true);

    // Late response from the previous draft resolves — must be ignored cleanly
    await act(async () => {
      resolveSubmit({
        caseId: "reading-room-hours-handover",
        stage: "core",
        caseKind: "multi_fix",
        evaluatedAt: "2026-11-29T12:00:00.000Z",
        metrics: {
          requiredFixHitRate: 1,
          requiredFixHits: 1,
          requiredFixTotal: 1,
          falseEditRate: 0,
          falseEditCount: 0,
          originallyCorrectTotal: 1,
          locatorAccuracyRate: 0,
          locatorHits: 0,
          locatorTotal: 2,
          reasonableAbstentionRate: null,
          reasonableAbstentionHits: 0,
          reasonableAbstentionTotal: 0,
          elapsedMs: 5_000,
        },
        claims: [],
      });
    });

    expect(host.textContent).not.toContain("本次审校结果");
    expect(host.textContent).toContain("废液桶 80% 停用。");
  });

  it("clears previous claim badges and summary metrics immediately when editing answers after submission, then shows updated evaluation on resubmit", async () => {
    const passingResult: ReviewPracticeEvaluationResult = {
      caseId: "course-credit-transfer",
      stage: "core",
      caseKind: "insufficient_evidence",
      evaluatedAt: "2026-11-29T12:00:00.000Z",
      metrics: {
        requiredFixHitRate: null,
        requiredFixHits: 0,
        requiredFixTotal: 0,
        falseEditRate: null,
        falseEditCount: 0,
        originallyCorrectTotal: 0,
        locatorAccuracyRate: null,
        locatorHits: 0,
        locatorTotal: 0,
        reasonableAbstentionRate: 1,
        reasonableAbstentionHits: 1,
        reasonableAbstentionTotal: 1,
        elapsedMs: 6_200,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: [],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: null,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "留空出处并暂不签发，弃判合理。", en: "Reasonable abstention with no stale source." },
        },
      ],
    };

    const staleSourceResult: ReviewPracticeEvaluationResult = {
      ...passingResult,
      evaluatedAt: "2026-11-29T12:01:00.000Z",
      metrics: {
        ...passingResult.metrics,
        reasonableAbstentionRate: 0,
        reasonableAbstentionHits: 0,
        elapsedMs: 9_800,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: ["cc-src-memo-v1"],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: false,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [
            {
              code: "version_stale",
              sourceIds: ["cc-src-memo-v1"],
              message: {
                zh: "所选资料为过期旧版（v1 → v2），不能替代最新可读版本。",
                en: "Selected source is stale (v1 → v2) and cannot replace the latest readable version.",
              },
            },
          ],
          explanation: { zh: "仅有过期旧版，应留空出处并暂不签发。", en: "Only stale source attached." },
        },
      ],
    };

    const changedVerdictResult: ReviewPracticeEvaluationResult = {
      ...staleSourceResult,
      evaluatedAt: "2026-11-29T12:02:00.000Z",
      claims: [
        {
          ...staleSourceResult.claims[0]!,
          submittedVerdict: "supported",
          verdictMatched: false,
        },
      ],
    };

    const submitReview = vi
      .fn<ReviewPracticeApi["submitReview"]>()
      .mockResolvedValueOnce(passingResult)
      .mockResolvedValueOnce(staleSourceResult)
      .mockResolvedValueOnce(changedVerdictResult);

    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue([SAMPLE_CASES[2]!]),
      submitReview,
    };

    const host = await mountPractice({ api });

    const submitBtn = () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!;

    // First attempt: correct abstention with empty sources
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      [...host.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
    });
    await act(async () => {
      submitBtn().click();
    });

    expect(host.textContent).toContain("判断准确");
    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("100% (1/1)");

    // Editing source checkbox must immediately clear stale badge and summary panel
    await act(async () => {
      const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
      checkbox.click();
    });

    expect(host.textContent).not.toContain("判断准确");
    expect(host.textContent).not.toContain("本次审校结果");
    expect(host.textContent).not.toContain("100% (1/1)");

    // Resubmitting shows updated evaluation based on the newly checked stale source
    await act(async () => {
      submitBtn().click();
    });

    expect(submitReview).toHaveBeenCalledTimes(2);
    expect(submitReview).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        caseId: "course-credit-transfer",
        decisions: [
          {
            claimId: "cc-c1",
            verdict: "insufficient",
            action: "abstain",
            selectedSourceIds: ["cc-src-memo-v1"],
          },
        ],
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(host.textContent).toContain("需复盘");
    expect(host.textContent).toContain("出处权限或版本无效");
    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("0% (0/1)");
    expect(host.textContent).not.toContain("判断准确");

    // Editing verdict also immediately clears previous feedback and summary
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "原文支持")!.click();
    });

    expect(host.textContent).not.toContain("需复盘");
    expect(host.textContent).not.toContain("本次审校结果");

    // Resubmitting again shows the new evaluation, and editing action clears it immediately too
    await act(async () => {
      submitBtn().click();
    });
    expect(submitReview).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain("本次审校结果");

    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "保留原句")!.click();
    });
    expect(host.textContent).not.toContain("本次审校结果");
    expect(host.textContent).not.toContain("需复盘");
  });

  it("keeps claim edit controls interactive while submitting so editing an answer aborts the in-flight request and ignores its late response", async () => {
    let resolveInFlight!: (value: ReviewPracticeEvaluationResult) => void;
    let capturedSignal: AbortSignal | undefined;

    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue([SAMPLE_CASES[2]!]),
      submitReview: vi.fn().mockImplementation((_payload, options) => {
        capturedSignal = options?.signal;
        return new Promise<ReviewPracticeEvaluationResult>((resolve) => {
          resolveInFlight = resolve;
        });
      }),
    };

    const host = await mountPractice({ api });

    const verdictBtn = (label: string) =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
    const actionBtn = (label: string) =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
    const checkbox = () => host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const submitBtn = () =>
      [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "提交审校判断" || b.textContent === "正在评阅…",
      )!;

    await act(async () => {
      verdictBtn("依据不足").click();
      actionBtn("暂不签发（缺依据）").click();
    });

    await act(async () => {
      submitBtn().click();
    });

    // Submit button locks to prevent duplicate POSTs, while all three answer edit controls stay interactive.
    expect(api.submitReview).toHaveBeenCalledTimes(1);
    expect(submitBtn().disabled).toBe(true);
    expect(verdictBtn("原文支持").disabled).toBe(false);
    expect(actionBtn("保留原句").disabled).toBe(false);
    expect(checkbox().disabled).toBe(false);
    expect(capturedSignal?.aborted).toBe(false);

    // Re-clicking the already-selected verdict or action is an idempotent no-op and must not abort the in-flight POST.
    await act(async () => {
      verdictBtn("依据不足").click();
      actionBtn("暂不签发（缺依据）").click();
    });
    expect(capturedSignal?.aborted).toBe(false);
    expect(submitBtn().disabled).toBe(true);

    // Edit claim answer while POST is in flight -> immediately aborts the in-flight request and unlocks submit.
    await act(async () => {
      verdictBtn("原文支持").click();
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(submitBtn().disabled).toBe(false);
    expect(verdictBtn("原文支持").getAttribute("aria-pressed")).toBe("true");

    // Late resolution from the cancelled POST must not populate stale results onto the UI.
    await act(async () => {
      resolveInFlight({
        caseId: "course-credit-transfer",
        stage: "core",
        caseKind: "insufficient_evidence",
        evaluatedAt: "2026-11-29T12:05:00.000Z",
        metrics: {
          requiredFixHitRate: null,
          requiredFixHits: 0,
          requiredFixTotal: 0,
          falseEditRate: null,
          falseEditCount: 0,
          originallyCorrectTotal: 0,
          locatorAccuracyRate: null,
          locatorHits: 0,
          locatorTotal: 0,
          reasonableAbstentionRate: 1,
          reasonableAbstentionHits: 1,
          reasonableAbstentionTotal: 1,
          elapsedMs: 4_000,
        },
        claims: [
          {
            claimId: "cc-c1",
            submittedVerdict: "insufficient",
            submittedAction: "abstain",
            selectedSourceIds: [],
            expectedVerdict: "insufficient",
            expectedActions: ["abstain"],
            acceptableSourceIds: [],
            verdictMatched: true,
            actionMatched: true,
            locatorMatched: null,
            independentOriginCount: 0,
            homologousParaphraseDetected: false,
            issues: [],
            explanation: { zh: "旧请求结果不应回填。", en: "Stale response must not render." },
          },
        ],
      });
    });

    expect(host.textContent).not.toContain("本次审校结果");
    expect(host.textContent).not.toContain("判断准确");
    expect(host.textContent).not.toContain("旧请求结果不应回填。");
    expect(verdictBtn("原文支持").getAttribute("aria-pressed")).toBe("true");
  });

  it("treats clicking the already-selected draft or stage as a no-op while preserving explicit retry reset", async () => {
    const mockResult: ReviewPracticeEvaluationResult = {
      caseId: "course-credit-transfer",
      stage: "core",
      caseKind: "insufficient_evidence",
      evaluatedAt: "2026-11-29T12:10:00.000Z",
      metrics: {
        requiredFixHitRate: null,
        requiredFixHits: 0,
        requiredFixTotal: 0,
        falseEditRate: null,
        falseEditCount: 0,
        originallyCorrectTotal: 0,
        locatorAccuracyRate: null,
        locatorHits: 0,
        locatorTotal: 0,
        reasonableAbstentionRate: 1,
        reasonableAbstentionHits: 1,
        reasonableAbstentionTotal: 1,
        elapsedMs: 5_100,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: [],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: null,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "留空出处并暂不签发，弃判合理。", en: "Reasonable abstention." },
        },
      ],
    };

    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue(SAMPLE_CASES),
      submitReview: vi.fn().mockResolvedValue(mockResult),
    };

    const host = await mountPractice({ api });

    // Switch to the single-claim credit transfer draft, fill answers, and submit.
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "跨校选修学分认定交接说明")!
        .click();
    });

    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      [...host.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
    });

    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
    });

    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("判断准确");

    // Re-clicking the currently selected draft button must be a no-op.
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "跨校选修学分认定交接说明")!
        .click();
    });

    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("判断准确");
    expect(
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "依据不足")!
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "暂不签发（缺依据）")!
        .getAttribute("aria-pressed"),
    ).toBe("true");

    // Re-clicking the currently selected stage button must also be a no-op.
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "常规练习")!.click();
    });

    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("判断准确");
    expect(
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "依据不足")!
        .getAttribute("aria-pressed"),
    ).toBe("true");

    // Re-clicking the already-selected verdict and action buttons must also preserve evaluation feedback.
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      [...host.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
    });

    expect(host.textContent).toContain("本次审校结果");
    expect(host.textContent).toContain("判断准确");
    expect(
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "依据不足")!
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "暂不签发（缺依据）")!
        .getAttribute("aria-pressed"),
    ).toBe("true");

    // Explicit "重新练习此稿" button still clears decisions and evaluation cleanly.
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "重新练习此稿")!.click();
    });

    expect(host.textContent).not.toContain("本次审校结果");
    expect(host.textContent).not.toContain("判断准确");
    expect(
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "依据不足")!
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("locks the unfamiliar retest tab until followupGate unlocks, updates unlock date after core submit, and caps client elapsedMs at 24h", async () => {
    const baseNow = Date.parse("2026-11-29T10:00:00.000Z");
    let currentNow = baseNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);

    const coreCases = SAMPLE_CASES.filter((item) => item.stage === "core");
    const unlockAtIso = "2026-12-06T10:00:00.000Z";
    const submitReview = vi.fn<ReviewPracticeApi["submitReview"]>().mockResolvedValue({
      caseId: "course-credit-transfer",
      stage: "core",
      caseKind: "insufficient_evidence",
      evaluatedAt: "2026-11-29T10:05:00.000Z",
      metrics: {
        requiredFixHitRate: null,
        requiredFixHits: 0,
        requiredFixTotal: 0,
        falseEditRate: null,
        falseEditCount: 0,
        originallyCorrectTotal: 0,
        locatorAccuracyRate: null,
        locatorHits: 0,
        locatorTotal: 0,
        reasonableAbstentionRate: 1,
        reasonableAbstentionHits: 1,
        reasonableAbstentionTotal: 1,
        elapsedMs: 3_600_000,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: [],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: null,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "弃判合理。", en: "Reasonable abstention." },
        },
      ],
      followupGate: {
        unlocked: false,
        unlockAt: unlockAtIso,
      },
    });

    const api: ReviewPracticeApi = {
      listCases: vi.fn().mockResolvedValue({
        cases: [coreCases[2]!],
        followupGate: { unlocked: false, unlockAt: null },
      }),
      submitReview,
    };

    try {
      const host = await mountPractice({ api });

      const followupBtn = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("陌生材料复测"),
      )!;
      expect(followupBtn.disabled).toBe(true);
      expect(host.textContent).toContain("完成任一核心练习满 7 天后解锁陌生材料复测。");
      expect(host.textContent).not.toContain("跨校区班车冬季时刻交接稿");

      // Advance clock past 24 hours (30h) before submitting to verify client-side elapsedMs cap at 86,400,000.
      currentNow = baseNow + 30 * 60 * 60 * 1000;
      await act(async () => {
        [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
        [...host.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
      });
      await act(async () => {
        [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
      });

      expect(submitReview).toHaveBeenCalledWith(
        expect.objectContaining({
          caseId: "course-credit-transfer",
          elapsedMs: 86_400_000,
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(followupBtn.disabled).toBe(true);
      expect(host.textContent).toContain("隔周陌生材料复测将于 2026-12-06 解锁。");
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("auto-refreshes unlocked followup drafts across unlockAt and on POST unlock without losing active core work", async () => {
    const unlockAtMs = Date.parse("2026-12-06T10:00:00.000Z");
    const unlockAtIso = new Date(unlockAtMs).toISOString();
    const coreOnlyCases = SAMPLE_CASES.filter((item) => item.stage === "core");

    vi.useFakeTimers();
    try {
      // Case A: Panel opens 1 second before unlockAt with only core cases; user selects a core verdict.
      vi.setSystemTime(unlockAtMs - 1_000);
      const listCases = vi
        .fn<ReviewPracticeApi["listCases"]>()
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: unlockAtIso },
        })
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
          followupGate: { unlocked: true, unlockAt: unlockAtIso },
        });
      const api: ReviewPracticeApi = {
        listCases,
        submitReview: vi.fn(),
      };

      const host = await mountPractice({ api });

      const followupBtn = () =>
        [...host.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("陌生材料复测"),
        )!;
      expect(followupBtn().disabled).toBe(true);
      expect(listCases).toHaveBeenCalledTimes(1);

      // Select a partial answer on the active core draft before unlockAt arrives.
      await act(async () => {
        [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      });
      expect(
        [...host.querySelectorAll("button")]
          .find((b) => b.textContent === "依据不足")!
          .getAttribute("aria-pressed"),
      ).toBe("true");

      // Advance fake timers past unlockAt -> lossless GET refreshes followup cases while preserving core answers.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });

      expect(listCases).toHaveBeenCalledTimes(2);
      expect(followupBtn().disabled).toBe(false);
      expect(
        [...host.querySelectorAll("button")]
          .find((b) => b.textContent === "依据不足")!
          .getAttribute("aria-pressed"),
      ).toBe("true");

      // Clicking the now-unlocked followup tab renders the unfamiliar retest draft ready to answer.
      await act(async () => {
        followupBtn().click();
      });
      expect(host.textContent).toContain("陌生材料复测：跨校区班车冬季时刻交接稿");
      expect(host.textContent).toContain("雨雪预警改走高架替代路线。");
    } finally {
      vi.useRealTimers();
    }

    // Case B: Core POST response reports followupGate.unlocked === true while local cases lack followup drafts.
    const postUnlockListCases = vi
      .fn<ReviewPracticeApi["listCases"]>()
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: null },
      })
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
        followupGate: { unlocked: true, unlockAt: unlockAtIso },
      });
    const postUnlockSubmit = vi.fn<ReviewPracticeApi["submitReview"]>().mockResolvedValue({
      caseId: "course-credit-transfer",
      stage: "core",
      caseKind: "insufficient_evidence",
      evaluatedAt: "2026-12-06T10:05:00.000Z",
      metrics: {
        requiredFixHitRate: null,
        requiredFixHits: 0,
        requiredFixTotal: 0,
        falseEditRate: null,
        falseEditCount: 0,
        originallyCorrectTotal: 0,
        locatorAccuracyRate: null,
        locatorHits: 0,
        locatorTotal: 0,
        reasonableAbstentionRate: 1,
        reasonableAbstentionHits: 1,
        reasonableAbstentionTotal: 1,
        elapsedMs: 4_200,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: [],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: null,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "弃判合理。", en: "Reasonable abstention." },
        },
      ],
      followupGate: { unlocked: true, unlockAt: unlockAtIso },
    });

    const host2 = await mountPractice({
      api: { listCases: postUnlockListCases, submitReview: postUnlockSubmit },
    });

    await act(async () => {
      [...host2.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      [...host2.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
    });
    await act(async () => {
      [...host2.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
    });

    // POST unlock triggered lossless sync while keeping the core evaluation summary intact.
    expect(postUnlockListCases).toHaveBeenCalledTimes(2);
    expect(host2.textContent).toContain("本次审校结果");
    const followupBtn2 = [...host2.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("陌生材料复测"),
    )!;
    expect(followupBtn2.disabled).toBe(false);

    await act(async () => {
      followupBtn2.click();
    });
    expect(host2.textContent).toContain("陌生材料复测：跨校区班车冬季时刻交接稿");
  });

  it("syncs unlockAt across tabs via BroadcastChannel/focus, retries clock-skew premature GET, and keeps followup disabled with non-destructive retry while loading or failing", async () => {
    const coreOnlyCases = SAMPLE_CASES.filter((item) => item.stage === "core");
    const unlockAtMs = Date.parse("2026-12-06T10:00:00.000Z");
    const unlockAtIso = new Date(unlockAtMs).toISOString();

    // 1. Cross-tab BroadcastChannel + window focus sync on a pre-opened tab holding unlockAt: null.
    const listeners = new Set<(event: MessageEvent) => void>();
    class MockBroadcastChannel {
      readonly name: string;
      onmessage: ((event: MessageEvent) => void) | null = null;
      private readonly bound: (event: MessageEvent) => void;

      constructor(name: string) {
        this.name = name;
        this.bound = (event: MessageEvent) => {
          this.onmessage?.(event);
        };
        listeners.add(this.bound);
      }

      postMessage(data: unknown) {
        for (const listener of listeners) {
          if (listener !== this.bound) {
            listener({ data } as MessageEvent);
          }
        }
      }

      close() {
        listeners.delete(this.bound);
      }
    }
    vi.stubGlobal("BroadcastChannel", MockBroadcastChannel);

    vi.useFakeTimers();
    try {
      vi.setSystemTime(unlockAtMs - 1_000);
      const tabBListCases = vi
        .fn<ReviewPracticeApi["listCases"]>()
        // Initial load: Tab B opened before Tab A submitted -> unlockAt: null.
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: null },
        })
        // Window focus before Tab A submits still reports unlockAt: null without losing Tab B's answer.
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: null },
        })
        // After BroadcastChannel notification from Tab A -> discovers unlockAt without losing Tab B's answer.
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: unlockAtIso },
        })
        // Timer fires at client unlockAt, but server clock lags behind -> still unlocked: false (clock skew).
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: unlockAtIso },
        })
        // Automatic skew backoff retry succeeds -> unlocked: true + followup case loaded.
        .mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
          followupGate: { unlocked: true, unlockAt: unlockAtIso },
        });

      const hostB = await mountPractice({
        api: { listCases: tabBListCases, submitReview: vi.fn() },
      });

      const verdictBtnB = () =>
        [...hostB.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!;
      const followupBtnB = () =>
        [...hostB.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("陌生材料复测"),
        )!;

      // User fills an answer in Tab B while locked with unlockAt: null.
      await act(async () => {
        verdictBtnB().click();
      });
      expect(hostB.textContent).toContain("完成任一核心练习满 7 天后解锁陌生材料复测。");

      // Window focus triggers a lossless gate refresh while preserving Tab B's in-progress answer.
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      expect(tabBListCases).toHaveBeenCalledTimes(2);
      expect(verdictBtnB().getAttribute("aria-pressed")).toBe("true");

      // Tab A finishes core and broadcasts a realistic full payload with a distinct tab UUID -> Tab B syncs unlockAt losslessly.
      await act(async () => {
        const sender = new MockBroadcastChannel("aistudy:review-practice-gate");
        sender.postMessage({
          type: "core_submitted",
          senderId: "11111111-2222-4333-8444-555555555555",
          followupGate: { unlocked: false, unlockAt: unlockAtIso },
        });
        sender.close();
      });
      expect(tabBListCases).toHaveBeenCalledTimes(3);
      expect(hostB.textContent).toContain("隔周陌生材料复测将于 2026-12-06 解锁。");
      expect(verdictBtnB().getAttribute("aria-pressed")).toBe("true");

      // Advance 1s to unlockAt -> 4th call hits clock skew (server still unlocked: false), stays disabled.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_050);
      });
      expect(tabBListCases).toHaveBeenCalledTimes(4);
      expect(followupBtnB().disabled).toBe(true);
      expect(verdictBtnB().getAttribute("aria-pressed")).toBe("true");

      // Advance 1s more -> automatic clock-skew backoff retry runs (5th call) and unlocks with followup case!
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_050);
      });
      expect(tabBListCases).toHaveBeenCalledTimes(5);
      expect(followupBtnB().disabled).toBe(false);
      expect(verdictBtnB().getAttribute("aria-pressed")).toBe("true");
    } finally {
      vi.useRealTimers();
    }

    // 2. POST returns unlocked: true while background GET is pending, then fails, then succeeds on manual retry.
    let rejectBgGet!: (reason?: unknown) => void;
    const bgListCases = vi
      .fn<ReviewPracticeApi["listCases"]>()
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: null },
      })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectBgGet = reject;
          }),
      )
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
        followupGate: { unlocked: true, unlockAt: unlockAtIso },
      });

    const bgSubmit = vi.fn<ReviewPracticeApi["submitReview"]>().mockResolvedValue({
      caseId: "course-credit-transfer",
      stage: "core",
      caseKind: "insufficient_evidence",
      evaluatedAt: "2026-12-06T10:05:00.000Z",
      metrics: {
        requiredFixHitRate: null,
        requiredFixHits: 0,
        requiredFixTotal: 0,
        falseEditRate: null,
        falseEditCount: 0,
        originallyCorrectTotal: 0,
        locatorAccuracyRate: null,
        locatorHits: 0,
        locatorTotal: 0,
        reasonableAbstentionRate: 1,
        reasonableAbstentionHits: 1,
        reasonableAbstentionTotal: 1,
        elapsedMs: 3_500,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: [],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: null,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "弃判合理。", en: "Reasonable abstention." },
        },
      ],
      followupGate: { unlocked: true, unlockAt: unlockAtIso },
    });

    const hostC = await mountPractice({
      api: { listCases: bgListCases, submitReview: bgSubmit },
    });

    const followupBtnC = () =>
      [...hostC.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("陌生材料复测"),
      )!;

    await act(async () => {
      [...hostC.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      [...hostC.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
    });
    await act(async () => {
      [...hostC.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
    });

    // While background GET is still in flight, followup button stays disabled and shows loading hint; core result intact.
    expect(followupBtnC().disabled).toBe(true);
    expect(hostC.textContent).toContain("正在加载复测稿件…");
    expect(hostC.textContent).toContain("本次审校结果");

    // Background GET fails -> shows non-destructive retry button while keeping core result & answers intact.
    await act(async () => {
      rejectBgGet(new Error("transient network error"));
    });
    expect(followupBtnC().disabled).toBe(true);
    expect(hostC.textContent).toContain("复测稿件加载失败，当前作答已保留。");
    expect(hostC.textContent).toContain("本次审校结果");
    const retryFollowupBtn = [...hostC.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("重试加载复测稿"),
    )!;
    expect(retryFollowupBtn).toBeTruthy();

    // Clicking manual retry loads followup cases without losing core result, then switching opens the followup draft.
    await act(async () => {
      retryFollowupBtn.click();
    });
    expect(bgListCases).toHaveBeenCalledTimes(3);
    expect(followupBtnC().disabled).toBe(false);
    expect(hostC.textContent).toContain("本次审校结果");

    await act(async () => {
      followupBtnC().click();
    });
    expect(hostC.textContent).toContain("陌生材料复测：跨校区班车冬季时刻交接稿");
  });

  it("prevents a stale pre-POST GET from clobbering POST unlockAt and offers a manual status check after clock-skew retries exhaust", async () => {
    const coreOnlyCases = SAMPLE_CASES.filter((item) => item.stage === "core");
    const unlockAtMs = Date.parse("2026-12-06T10:00:00.000Z");
    const unlockAtIso = new Date(unlockAtMs).toISOString();

    // 1. Stale background GET (started on focus before POST) resolves with unlockAt: null AFTER POST returns unlockAt.
    let resolveStaleGet!: (value: {
      cases: ReviewPracticePublicCase[];
      followupGate: { unlocked: boolean; unlockAt: string | null };
    }) => void;
    const raceListCases = vi
      .fn<ReviewPracticeApi["listCases"]>()
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: null },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStaleGet = resolve;
          }),
      )
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
        followupGate: { unlocked: true, unlockAt: unlockAtIso },
      });

    const raceSubmit = vi.fn<ReviewPracticeApi["submitReview"]>().mockResolvedValue({
      caseId: "course-credit-transfer",
      stage: "core",
      caseKind: "insufficient_evidence",
      evaluatedAt: "2026-12-06T09:59:59.000Z",
      metrics: {
        requiredFixHitRate: null,
        requiredFixHits: 0,
        requiredFixTotal: 0,
        falseEditRate: null,
        falseEditCount: 0,
        originallyCorrectTotal: 0,
        locatorAccuracyRate: null,
        locatorHits: 0,
        locatorTotal: 0,
        reasonableAbstentionRate: 1,
        reasonableAbstentionHits: 1,
        reasonableAbstentionTotal: 1,
        elapsedMs: 3_000,
      },
      claims: [
        {
          claimId: "cc-c1",
          submittedVerdict: "insufficient",
          submittedAction: "abstain",
          selectedSourceIds: [],
          expectedVerdict: "insufficient",
          expectedActions: ["abstain"],
          acceptableSourceIds: [],
          verdictMatched: true,
          actionMatched: true,
          locatorMatched: null,
          independentOriginCount: 0,
          homologousParaphraseDetected: false,
          issues: [],
          explanation: { zh: "弃判合理。", en: "Reasonable abstention." },
        },
      ],
      followupGate: { unlocked: false, unlockAt: unlockAtIso },
    });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(unlockAtMs - 1_000);
      const host = await mountPractice({
        api: { listCases: raceListCases, submitReview: raceSubmit },
      });

      // Trigger focus GET before POST so it hangs in flight.
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      expect(raceListCases).toHaveBeenCalledTimes(2);

      // Complete and submit core -> POST returns unlockAt!
      await act(async () => {
        [...host.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
        [...host.querySelectorAll("button")].find((b) => b.textContent === "暂不签发（缺依据）")!.click();
      });
      await act(async () => {
        [...host.querySelectorAll("button")].find((b) => b.textContent === "提交审校判断")!.click();
      });
      expect(host.textContent).toContain("隔周陌生材料复测将于 2026-12-06 解锁。");

      // Now the stale pre-POST GET resolves with unlockAt: null -> must NOT regress unlockAt or cancel the timer!
      await act(async () => {
        resolveStaleGet({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: null },
        });
      });
      expect(host.textContent).toContain("隔周陌生材料复测将于 2026-12-06 解锁。");

      // Advancing past unlockAt still triggers the timer and unlocks followup!
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_050);
      });
      expect(raceListCases).toHaveBeenCalledTimes(3);
      const followupBtn = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("陌生材料复测"),
      )!;
      expect(followupBtn.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    // 2. When client clock is >30s fast without serverNowMs and all 6 auto retries still get unlocked: false,
    //    a non-destructive manual "刷新复测状态" button appears and unlocks when clicked.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(unlockAtMs - 500);
      const skewListCases = vi.fn<ReviewPracticeApi["listCases"]>();
      // Initial load + 7 locked timer probes (initial fire + 6 retries)
      for (let i = 0; i < 8; i += 1) {
        skewListCases.mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: unlockAtIso },
        });
      }
      // Manual check finally returns unlocked: true
      skewListCases.mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
        followupGate: { unlocked: true, unlockAt: unlockAtIso },
      });

      const hostSkew = await mountPractice({
        api: { listCases: skewListCases, submitReview: vi.fn() },
      });

      await act(async () => {
        [...hostSkew.querySelectorAll("button")].find((b) => b.textContent === "依据不足")!.click();
      });

      // Advance past initial timer + all 6 backoff retries (1+2+5+5+5+5 = 23s)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });
      expect(skewListCases).toHaveBeenCalledTimes(8);
      const manualCheckBtn = [...hostSkew.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("刷新复测状态"),
      )!;
      expect(manualCheckBtn).toBeTruthy();

      await act(async () => {
        manualCheckBtn.click();
      });
      expect(skewListCases).toHaveBeenCalledTimes(9);
      const followupBtnSkew = [...hostSkew.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("陌生材料复测"),
      )!;
      expect(followupBtnSkew.disabled).toBe(false);
      // Preserved core verdict across all retries and manual refresh!
      expect(
        [...hostSkew.querySelectorAll("button")]
          .find((b) => b.textContent === "依据不足")!
          .getAttribute("aria-pressed"),
      ).toBe("true");
    } finally {
      vi.useRealTimers();
    }
  });

  it("queues broadcast behind in-flight focus GET, keeps followup loaded when slow initial GET resolves late, and keeps recovery/reschedule on premature manual check", async () => {
    const coreOnlyCases = SAMPLE_CASES.filter((item) => item.stage === "core");
    const unlockAtMs = Date.parse("2026-12-06T10:00:00.000Z");
    const unlockAtIso = new Date(unlockAtMs).toISOString();
    const preTimerNowSpy = vi.spyOn(Date, "now").mockReturnValue(unlockAtMs - 60_000);
    try {

    const listeners = new Set<(event: MessageEvent) => void>();
    class MockBroadcastChannel {
      readonly name: string;
      onmessage: ((event: MessageEvent) => void) | null = null;
      private readonly bound: (event: MessageEvent) => void;

      constructor(name: string) {
        this.name = name;
        this.bound = (event: MessageEvent) => {
          this.onmessage?.(event);
        };
        listeners.add(this.bound);
      }

      postMessage(data: unknown) {
        for (const listener of listeners) {
          if (listener !== this.bound) {
            listener({ data } as MessageEvent);
          }
        }
      }

      close() {
        listeners.delete(this.bound);
      }
    }
    vi.stubGlobal("BroadcastChannel", MockBroadcastChannel);

    // 1. In-flight focus GET (returning unlockAt: null) receives BroadcastChannel mid-flight -> automatically re-runs on settle and discovers unlockAt.
    let resolveFocusGet!: (value: {
      cases: ReviewPracticePublicCase[];
      followupGate: { unlocked: boolean; unlockAt: string | null };
    }) => void;
    const queuedListCases = vi
      .fn<ReviewPracticeApi["listCases"]>()
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: null },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFocusGet = resolve;
          }),
      )
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: unlockAtIso },
      });

    const hostQueued = await mountPractice({
      api: { listCases: queuedListCases, submitReview: vi.fn() },
    });

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(queuedListCases).toHaveBeenCalledTimes(2);

    // Broadcast arrives while focus GET is still in flight -> must NOT be dropped.
    await act(async () => {
      const sender = new MockBroadcastChannel("aistudy:review-practice-gate");
      sender.postMessage({
        type: "core_submitted",
        senderId: "22222222-3333-4444-8555-666666666666",
        followupGate: { unlocked: false, unlockAt: unlockAtIso },
      });
      sender.close();
    });

    // Focus GET finishes with stale unlockAt: null -> queued broadcast resync fires immediately and discovers unlockAt!
    await act(async () => {
      resolveFocusGet({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: null },
      });
    });
    expect(queuedListCases).toHaveBeenCalledTimes(3);
    expect(hostQueued.textContent).toContain("隔周陌生材料复测将于 2026-12-06 解锁。");

    // 2. Slow initial GET (core-only) resolves AFTER a newer focus GET (core + followup, unlocked: true) -> must NOT erase followup cases!
    let resolveSlowInitialGet!: (value: {
      cases: ReviewPracticePublicCase[];
      followupGate: { unlocked: boolean; unlockAt: string | null };
    }) => void;
    const outOfOrderListCases = vi
      .fn<ReviewPracticeApi["listCases"]>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlowInitialGet = resolve;
          }),
      )
      .mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
        followupGate: { unlocked: true, unlockAt: unlockAtIso },
      });

    const hostOrder = await mountPractice({
      api: { listCases: outOfOrderListCases, submitReview: vi.fn() },
    });
    expect(outOfOrderListCases).toHaveBeenCalledTimes(1);

    // Focus triggers a newer GET that resolves BEFORE the slow initial GET with unlocked followup cases.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(outOfOrderListCases).toHaveBeenCalledTimes(2);

    // Now the slow initial GET resolves with stale core-only list -> followup draft must remain intact and switchable!
    await act(async () => {
      resolveSlowInitialGet({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: unlockAtIso },
      });
    });

    const followupBtnOrder = [...hostOrder.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("陌生材料复测"),
    )!;
    expect(followupBtnOrder.disabled).toBe(false);
    await act(async () => {
      followupBtnOrder.click();
    });
    expect(hostOrder.textContent).toContain("陌生材料复测：跨校区班车冬季时刻交接稿");
    } finally {
      preTimerNowSpy.mockRestore();
    }

    // 3. After backoff exhaustion, clicking "刷新复测状态" early keeps the button when still locked without serverNowMs,
    //    and reschedules an exact timer when serverNowMs shows remaining time until unlockAt.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(unlockAtMs - 500);
      const manualListCases = vi.fn<ReviewPracticeApi["listCases"]>();
      // Initial load + 7 timer checks (initial + 6 backoff retries)
      for (let i = 0; i < 8; i += 1) {
        manualListCases.mockResolvedValueOnce({
          cases: [coreOnlyCases[2]!],
          followupGate: { unlocked: false, unlockAt: unlockAtIso },
        });
      }
      // First manual click: still locked, no serverNowMs -> must keep "刷新复测状态" button visible!
      manualListCases.mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: { unlocked: false, unlockAt: unlockAtIso },
      });
      // Second manual click: server returns serverNowMs showing 2s remaining -> re-arms exact 2s timer!
      manualListCases.mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!],
        followupGate: {
          unlocked: false,
          unlockAt: unlockAtIso,
          serverNowMs: unlockAtMs - 2_000,
        },
      });
      // Rescheduled timer fires 2s later -> unlocks with followup draft!
      manualListCases.mockResolvedValueOnce({
        cases: [coreOnlyCases[2]!, SAMPLE_CASES[4]!],
        followupGate: {
          unlocked: true,
          unlockAt: unlockAtIso,
          serverNowMs: unlockAtMs + 50,
        },
      });

      const hostManual = await mountPractice({
        api: { listCases: manualListCases, submitReview: vi.fn() },
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });
      expect(manualListCases).toHaveBeenCalledTimes(8);

      const getCheckBtn = () =>
        [...hostManual.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("刷新复测状态"),
        );
      expect(getCheckBtn()).toBeTruthy();

      // Premature manual click without serverNowMs -> button stays visible!
      await act(async () => {
        getCheckBtn()!.click();
      });
      expect(manualListCases).toHaveBeenCalledTimes(9);
      expect(getCheckBtn()).toBeTruthy();

      // Second manual click gets serverNowMs with 2s left -> schedules exact 2s timer and unlocks automatically!
      await act(async () => {
        getCheckBtn()!.click();
      });
      expect(manualListCases).toHaveBeenCalledTimes(10);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_050);
      });
      expect(manualListCases).toHaveBeenCalledTimes(11);
      const followupBtnManual = [...hostManual.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("陌生材料复测"),
      )!;
      expect(followupBtnManual.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
