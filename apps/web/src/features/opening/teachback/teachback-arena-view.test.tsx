// @vitest-environment jsdom
import { act, type AnchorHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ObjectConversationContext } from "../assistant/conversation-object-context";
import {
  TeachbackConflictError,
  TeachbackHttpError,
  createTeachbackClient,
  type TeachbackClient,
} from "./teachback-client";
import { TeachbackArenaView } from "./teachback-arena-view";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
import {
  DEFAULT_TEACHBACK_REQUIREMENT_KEY,
  buildTeachbackFeedback,
  type TeachbackAssistance,
  type TeachbackDiagnosisResponse,
  type TeachbackLaunchResponse,
  type TeachbackVerdict,
} from "./teachback-types";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({ children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock("../design/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../design/ui")>();
  return {
    ...actual,
    PageHeader: ({ title, action }: { title: React.ReactNode; action?: React.ReactNode }) => (
      <header>
        <h1>{title}</h1>
        {action}
      </header>
    ),
  };
});

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "99999999-9999-4999-8999-999999999999";
const OBSERVATION_ID = "55555555-5555-4555-8555-555555555555";
const NODE_ID = "66666666-6666-4666-8666-666666666666";

const SAMPLE_LAUNCH: TeachbackLaunchResponse = {
  courseId: COURSE_ID,
  courseTitle: "数据结构与算法",
  challenge: {
    version: "teachback-arena-v1",
    challengeId: "closed-interval-binary-search-v1",
    prompt: "笨学弟想在有序数组 [2, 5] 里找 5。请指出推导第一次出错的步骤，选出修复方法，并说明理由。",
    steps: [
      { stepId: "bounds", text: "我用闭区间 [lo, hi] 表示候选范围，初始为 [0, 1]。" },
      { stepId: "compare", text: "中点向下取整得到 mid = 0。数组里的 2 小于目标 5。" },
      { stepId: "advance", text: "目标在右边，所以我令 lo = mid，继续搜索 [0, 1]。" },
      { stepId: "conclude", text: "又得到相同的中点。我认为这说明数组里没有 5。" },
    ],
    repairs: [
      { id: "limit", text: "给循环加上次数限制，到达上限就报告找不到。" },
      { id: "exclude-mid", text: "令 lo = mid + 1，接着检查区间 [1, 1]。" },
    ],
    invariantRules: [
      { id: "shrinking-candidates", text: "目标若存在，始终留在候选区间；每次未命中的比较都必须缩小区间。" },
      { id: "bounded-runtime", text: "只要循环能在有限步内停止，返回的答案就正确。" },
    ],
  },
  latestDiagnosis: null,
};

function diagnosisFor(
  verdict: TeachbackVerdict,
  assistance: TeachbackAssistance = "independent",
): TeachbackDiagnosisResponse {
  return {
    result: {
      version: "teachback-arena-v1",
      challengeId: SAMPLE_LAUNCH.challenge.challengeId,
      submission: {
        challengeId: SAMPLE_LAUNCH.challenge.challengeId,
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      },
      evaluatedAt: "2026-11-28T12:00:00.000Z",
      verdict,
    },
    feedback: buildTeachbackFeedback(verdict),
    evidence: {
      observationId: OBSERVATION_ID,
      assistance,
      requirementKey: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
      masteryEstablished: false,
    },
  };
}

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
  resetOpeningLocale();
  vi.restoreAllMocks();
});

function createMockClient(overrides: Partial<TeachbackClient> = {}): TeachbackClient {
  return {
    launch: vi.fn(async () => SAMPLE_LAUNCH),
    submitDiagnosis: vi.fn(async () => diagnosisFor("full_rebuttal_verified")),
    ...overrides,
  };
}

function findRadioByText(text: string): HTMLButtonElement {
  const match = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((node) =>
    node.textContent?.includes(text),
  );
  if (!match) throw new Error(`Radio option not found: ${text}`);
  return match;
}

function findButtonByText(text: string): HTMLButtonElement {
  const match = [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) =>
    node.textContent?.includes(text),
  );
  if (!match) throw new Error(`Button not found: ${text}`);
  return match;
}

describe("TeachbackArenaView", () => {
  it("renders course header, back link with conversation, 3 radiogroups, keyboard navigation, verdict banner, and reset", async () => {
    const client = createMockClient();

    await act(async () => {
      root.render(
        <ObjectConversationContext.Provider value={CONVERSATION_ID}>
          <TeachbackArenaView courseId={COURSE_ID} client={client} />
        </ObjectConversationContext.Provider>,
      );
    });

    expect(host.querySelector("h1")?.textContent).toBe("数据结构与算法 · 讲给我听");
    expect(host.textContent).toContain("讲给我听");
    expect(host.textContent).toContain("第三步：选择支撑修复的成立理由");
    expect(host.textContent).not.toContain("讲回竞技场");
    expect(host.textContent).not.toContain("讲回诊断任务");
    expect(host.textContent).not.toContain("不变量理由");
    const backLink = [...host.querySelectorAll("a")].find((a) => a.textContent?.includes("返回课程"));
    expect(backLink?.getAttribute("href")).toBe(`/opening/courses/${COURSE_ID}?conversation=${CONVERSATION_ID}`);

    expect(host.querySelectorAll('[role="radiogroup"]')).toHaveLength(3);
    const submitButton = findButtonByText("提交诊断");
    expect(submitButton.disabled).toBe(true);

    // Keyboard navigation on Step 1 radiogroup: focus first step, ArrowDown twice to select step 3 ("advance")
    const firstStep = findRadioByText("初始为 [0, 1]");
    await act(async () => {
      firstStep.focus();
      firstStep.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const secondStep = findRadioByText("mid = 0");
    expect(secondStep.getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      secondStep.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const thirdStep = findRadioByText("令 lo = mid");
    expect(thirdStep.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      findRadioByText("令 lo = mid + 1").click();
      findRadioByText("始终留在候选区间").click();
    });
    expect(submitButton.disabled).toBe(false);

    await act(async () => {
      submitButton.click();
    });

    expect(client.submitDiagnosis).toHaveBeenCalledWith(
      COURSE_ID,
      {
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
        requirementKey: null,
        clientKey: expect.stringMatching(new RegExp(`^teachback:${COURSE_ID}:.+`)),
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const status = host.querySelector<HTMLElement>('[role="status"][aria-live="polite"]');
    expect(status?.getAttribute("data-teachback-verdict")).toBe("full_rebuttal_verified");
    expect(status?.getAttribute("data-teachback-assistance")).toBe("independent");
    expect(status?.getAttribute("data-teachback-observation-id")).toBe(OBSERVATION_ID);
    expect(status?.textContent).toContain("完整反驳已确认");
    expect(status?.textContent).toContain("已保存 · 独立表达记录");
    expect(status?.textContent).not.toContain("不变量");

    // Reset clears selections and verdict banner
    const resetButtons = [...host.querySelectorAll<HTMLButtonElement>("button")].filter((node) =>
      node.textContent?.includes("重新诊断"),
    );
    expect(resetButtons.length).toBeGreaterThan(0);
    await act(async () => {
      resetButtons[0]!.click();
    });
    expect(host.querySelector('[data-teachback-verdict]')).toBeNull();
    expect(findButtonByText("提交诊断").disabled).toBe(true);
  });

  it.each([
    ["full_rebuttal_verified", "完整反驳已确认"],
    ["symptom_step_trapped", "停留在后续症状步骤"],
    ["right_step_wrong_repair", "找对出错步，修复或理由不匹配"],
    ["missed_flaw", "尚未命中出错步骤"],
  ] as const)("displays distinct feedback banner for verdict %s", async (verdict, label) => {
    const client = createMockClient({
      submitDiagnosis: vi.fn(async () => diagnosisFor(verdict)),
    });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });

    await act(async () => {
      findRadioByText("令 lo = mid").click();
      findRadioByText("令 lo = mid + 1").click();
      findRadioByText("始终留在候选区间").click();
    });
    await act(async () => {
      findButtonByText("提交诊断").click();
    });

    const banner = host.querySelector<HTMLElement>(`[data-teachback-verdict="${verdict}"]`);
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain(label);
  });

  it("renders dedicated 409 Active Retest Conflict view with countdown hint and /opening/review link", async () => {
    const client = createMockClient({
      launch: vi.fn(async () => {
        throw new TeachbackConflictError(
          "当前学习目标有尚未结束的延迟复测，请在复测结束后再进行讲解练习。",
          125,
        );
      }),
    });

    await act(async () => {
      root.render(
        <ObjectConversationContext.Provider value={CONVERSATION_ID}>
          <TeachbackArenaView courseId={COURSE_ID} client={client} />
        </ObjectConversationContext.Provider>,
      );
    });

    expect(host.querySelector("h1")?.textContent).toBe("讲给我听");
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("当前学习目标有尚未结束的延迟复测");
    expect(alert?.textContent).not.toContain("2 分 5 秒");
    expect(host.textContent).toContain("2 分 5 秒");
    expect(host.textContent).toContain("「讲给我听」练习");
    expect(host.textContent).not.toContain("讲回竞技场");
    expect(host.textContent).not.toContain("讲回练习");
    const reviewLink = [...host.querySelectorAll("a")].find((a) =>
      a.textContent?.includes("前往复习完成复测"),
    );
    expect(reviewLink?.getAttribute("href")).toBe(`/opening/review?conversation=${CONVERSATION_ID}`);
    const backLink = [...host.querySelectorAll("a")].find((a) => a.textContent?.includes("返回课程"));
    expect(backLink?.getAttribute("href")).toBe(`/opening/courses/${COURSE_ID}?conversation=${CONVERSATION_ID}`);
  });

  it("switches to the 409 conflict view if an active retest window starts before submit", async () => {
    const client = createMockClient({
      submitDiagnosis: vi.fn(async () => {
        throw new TeachbackConflictError(
          "当前学习目标有尚未结束的延迟复测，请在复测结束后再进行讲解练习。",
          null,
        );
      }),
    });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });

    await act(async () => {
      findRadioByText("令 lo = mid").click();
      findRadioByText("令 lo = mid + 1").click();
      findRadioByText("始终留在候选区间").click();
    });
    await act(async () => {
      findButtonByText("提交诊断").click();
    });

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("当前学习目标有尚未结束的延迟复测");
    expect(host.textContent).toContain("前往复习完成复测");
  });

  it("aborts and ignores stale POST results or 409 errors when requirementKey changes", async () => {
    let rejectPending!: (error: unknown) => void;
    let capturedSignal: AbortSignal | undefined;
    const client = createMockClient({
      submitDiagnosis: vi.fn(async (_courseId, _input, options) => {
        capturedSignal = options?.signal;
        return await new Promise<TeachbackDiagnosisResponse>((_resolve, reject) => {
          rejectPending = reject;
        });
      }),
    });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} requirementKey="req-a" client={client} />);
    });

    await act(async () => {
      findRadioByText("令 lo = mid").click();
      findRadioByText("令 lo = mid + 1").click();
      findRadioByText("始终留在候选区间").click();
    });
    await act(async () => {
      findButtonByText("提交诊断").click();
    });

    // Switch requirementKey while the old POST is still in flight.
    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} requirementKey="req-b" client={client} />);
    });
    expect(capturedSignal?.aborted).toBe(true);

    // Late 409 from the superseded request must not mask the new requirement's view.
    await act(async () => {
      rejectPending(
        new TeachbackConflictError(
          "当前学习目标有尚未结束的延迟复测，请在复测结束后再进行讲解练习。",
          60,
        ),
      );
      await Promise.resolve();
    });

    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain("指出第一次出错的步骤");
  });

  it("clears stale diagnosis when answers change, rotates clientKey, and disables reset during second submission", async () => {
    let resolveSecond!: (value: TeachbackDiagnosisResponse) => void;
    const firstResponse = diagnosisFor("right_step_wrong_repair", "independent");
    const secondResponse = diagnosisFor("full_rebuttal_verified", "hinted");
    const submitDiagnosis = vi
      .fn<TeachbackClient["submitDiagnosis"]>()
      .mockResolvedValueOnce(firstResponse)
      .mockImplementationOnce(
        () =>
          new Promise<TeachbackDiagnosisResponse>((resolve) => {
            resolveSecond = resolve;
          }),
      );
    const client = createMockClient({ submitDiagnosis });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });

    await act(async () => {
      findRadioByText("令 lo = mid").click();
      findRadioByText("加上次数限制").click();
      findRadioByText("始终留在候选区间").click();
    });
    await act(async () => {
      findButtonByText("提交诊断").click();
    });
    expect(host.querySelector('[data-teachback-verdict="right_step_wrong_repair"]')).not.toBeNull();
    const firstClientKey = submitDiagnosis.mock.calls[0]![1].clientKey;
    expect(firstClientKey).toBeTruthy();

    // Changing any selection immediately clears the stale verdict panel.
    await act(async () => {
      findRadioByText("令 lo = mid + 1").click();
    });
    expect(host.querySelector("[data-teachback-verdict]")).toBeNull();

    // Start a second submission and confirm reset is disabled while in flight.
    await act(async () => {
      findButtonByText("提交诊断").click();
    });

    const resetButtons = [...host.querySelectorAll("button")].filter((btn) =>
      btn.textContent?.includes("重新诊断"),
    );
    expect(resetButtons.length).toBeGreaterThanOrEqual(1);
    for (const btn of resetButtons) {
      expect(btn.disabled).toBe(true);
    }

    const secondClientKey = submitDiagnosis.mock.calls[1]![1].clientKey;
    expect(secondClientKey).toBeTruthy();
    expect(secondClientKey).not.toBe(firstClientKey);

    await act(async () => {
      resolveSecond(secondResponse);
      await Promise.resolve();
    });
    const finalBanner = host.querySelector<HTMLElement>('[data-teachback-verdict="full_rebuttal_verified"]');
    expect(finalBanner).not.toBeNull();
    expect(finalBanner?.getAttribute("data-teachback-assistance")).toBe("hinted");
    expect(finalBanner?.textContent).toContain("已保存 · 辅导后表达记录");
  });

  it("reuses the same clientKey on retry after a failed submission without leaving a stale verdict banner", async () => {
    const submitDiagnosis = vi
      .fn<TeachbackClient["submitDiagnosis"]>()
      .mockResolvedValueOnce(diagnosisFor("missed_flaw", "independent"))
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(diagnosisFor("full_rebuttal_verified", "hinted"));
    const client = createMockClient({ submitDiagnosis });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });

    await act(async () => {
      findRadioByText("初始为 [0, 1]").click();
      findRadioByText("令 lo = mid + 1").click();
      findRadioByText("始终留在候选区间").click();
    });
    await act(async () => {
      findButtonByText("提交诊断").click();
    });
    expect(host.querySelector('[data-teachback-verdict="missed_flaw"]')).not.toBeNull();

    // Retry without changing answers fails -> old verdict must be cleared, error alert shown.
    await act(async () => {
      findButtonByText("提交诊断").click();
    });
    expect(host.querySelector("[data-teachback-verdict]")).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("提交诊断失败，请重试。");

    // Change step selection -> clears error, rotates clientKey; retry succeeds.
    await act(async () => {
      findRadioByText("令 lo = mid").click();
    });
    expect(host.querySelector('[role="alert"]')).toBeNull();

    await act(async () => {
      findButtonByText("提交诊断").click();
    });
    const key1 = submitDiagnosis.mock.calls[0]![1].clientKey;
    const key2 = submitDiagnosis.mock.calls[1]![1].clientKey;
    const key3 = submitDiagnosis.mock.calls[2]![1].clientKey;
    expect(key2).toBe(key1);
    expect(key3).not.toBe(key1);
    expect(host.querySelector('[data-teachback-verdict="full_rebuttal_verified"]')).not.toBeNull();
  });

  it("restores saved selection and diagnosis feedback from GET latestDiagnosis on reload", async () => {
    const restored = diagnosisFor("full_rebuttal_verified", "hinted");
    const client = createMockClient({
      launch: vi.fn(async () => ({
        ...SAMPLE_LAUNCH,
        latestDiagnosis: {
          observationId: OBSERVATION_ID,
          result: {
            ...restored.result,
            submission: {
              challengeId: SAMPLE_LAUNCH.challenge.challengeId,
              stepIndex: 2,
              selectedRepairId: "exclude-mid",
              invariantRuleId: "shrinking-candidates",
            },
          },
          feedback: restored.feedback,
          assistance: "hinted" as const,
        },
      })),
    });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });

    expect(findRadioByText("令 lo = mid").getAttribute("aria-checked")).toBe("true");
    expect(findRadioByText("令 lo = mid + 1").getAttribute("aria-checked")).toBe("true");
    expect(findRadioByText("始终留在候选区间").getAttribute("aria-checked")).toBe("true");

    const banner = host.querySelector<HTMLElement>('[data-teachback-verdict="full_rebuttal_verified"]');
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute("data-teachback-assistance")).toBe("hinted");
    expect(banner?.getAttribute("data-teachback-observation-id")).toBe(OBSERVATION_ID);
    expect(banner?.textContent).toContain("完整反驳已确认");
    expect(banner?.textContent).toContain("已保存 · 辅导后表达记录");
  });

  it("renders a final not-found state when the course returns 404", async () => {
    const client = createMockClient({
      launch: vi.fn(async () => {
        throw new TeachbackHttpError(404, "NOT_FOUND", "找不到这门课程。");
      }),
    });

    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });

    expect(host.querySelector("h1")?.textContent).toBe("讲给我听");
    expect(host.textContent).toContain("找不到这门课程");
    expect(host.textContent).toContain("返回课程列表");
    expect(host.textContent).not.toContain("讲回竞技场");
  });

  it("renders plain 讲给我听 copy in loading and load-error states without jargon", async () => {
    vi.useFakeTimers();
    try {
      let rejectLaunch!: (error: unknown) => void;
      const client = createMockClient({
        launch: vi.fn(
          () =>
            new Promise<TeachbackLaunchResponse>((_resolve, reject) => {
              rejectLaunch = reject;
            }),
        ),
      });

      await act(async () => {
        root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
      });

      expect(host.querySelector("h1")?.textContent).toBe("讲给我听");
      expect(host.textContent).toContain("正在准备「讲给我听」练习…");
      expect(host.textContent).not.toContain("讲回竞技场");

      await act(async () => {
        rejectLaunch(new Error("boom"));
        await Promise.resolve();
      });

      expect(host.querySelector("h1")?.textContent).toBe("讲给我听");
      expect(host.textContent).toContain("「讲给我听」练习加载失败，请稍后重试。");
      expect(host.textContent).not.toContain("讲回竞技场");
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches Explain it back heading and controls to English live", async () => {
    const client = createMockClient();
    await act(async () => {
      root.render(<TeachbackArenaView courseId={COURSE_ID} client={client} />);
    });
    await act(async () => { setOpeningLocale("en"); });
    expect(host.querySelector("h1")?.textContent).toBe("数据结构与算法 · Explain it back");
    expect(host.textContent).toContain("Find the first flawed step");
    expect(findButtonByText("Submit diagnosis")).toBeDefined();
  });
});

describe("createTeachbackClient", () => {
  it("parses 409 ACTIVE_RETEST_WINDOW_CONFLICT with Retry-After fallback and sends requirementKey query", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        {
          error: {
            code: "ACTIVE_RETEST_WINDOW_CONFLICT",
            message: "复测保护中",
            retryAfter: null,
          },
        },
        { status: 409, headers: { "Retry-After": "60" } },
      ),
    );
    const client = createTeachbackClient(fetcher);

    await expect(client.launch(COURSE_ID, { requirementKey: "  req-9  " })).rejects.toMatchObject({
      name: "TeachbackConflictError",
      code: "ACTIVE_RETEST_WINDOW_CONFLICT",
      status: 409,
      retryAfter: 60,
    });
    expect(fetcher).toHaveBeenCalledWith(
      `/api/opening/courses/${COURSE_ID}/teachback?requirementKey=req-9`,
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("uses plain 讲给我听 fallback error copy when launch fails without a server message", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 500 }));
    const client = createTeachbackClient(fetcher);

    await expect(client.launch(COURSE_ID)).rejects.toMatchObject({
      name: "TeachbackHttpError",
      status: 500,
      message: "「讲给我听」练习加载失败，请稍后重试。",
    });
  });

  it("forwards optional clientKey and nodeId in POST submitDiagnosis body", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(diagnosisFor("full_rebuttal_verified"), { status: 200 }),
    );
    const client = createTeachbackClient(fetcher);

    await client.submitDiagnosis(COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      requirementKey: "req-1",
      clientKey: "teachback:client-key-99",
      nodeId: NODE_ID,
    });

    const [, init] = fetcher.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      requirementKey: "req-1",
      clientKey: "teachback:client-key-99",
      nodeId: NODE_ID,
    });
  });
});
