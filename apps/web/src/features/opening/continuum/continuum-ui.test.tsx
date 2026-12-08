// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContinuumStudio } from "./components/continuum-studio";
import { ResistanceZipperCard } from "./components/resistance-zipper-card";
import type {
  ContinuumActivitySummary,
  ContinuumCourseAssembly,
  ContinuumNodeSummary,
  ContinuumWorkspaceBootstrap,
} from "./types";

const mockRouterReplace = vi.fn();
let mockSearchParamsString = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockRouterReplace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/opening/studio",
  useSearchParams: () => new URLSearchParams(mockSearchParamsString),
}));

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "33333333-3333-4333-8333-333333333333";
const ACTIVITY_ID = "44444444-4444-4444-8444-444444444444";
const PROBLEM_ID = "55555555-5555-4555-8555-555555555555";
const SOURCE_ID = "66666666-6666-4666-8666-666666666666";
const NODE_ID = "node-cantor-01";
const ISO_NOW = "2026-12-06T08:00:00.000Z";

function makeNode(): ContinuumNodeSummary {
  return {
    id: NODE_ID,
    label: "闭区间套与一致连续性",
    kind: "theorem",
    status: "confirmed",
    description: "在闭区间上连续的函数必一致连续，反证过程依赖有界数列的收敛子列。",
    masteryState: "weak",
    masteryLabel: "薄弱",
    independentPassCount: 0,
    assistedPassCount: 1,
    totalObservations: 1,
    lastPracticedAt: ISO_NOW,
    whyReasons: ["最近一次作答使用了方法提示"],
    evidenceChunkCount: 3,
    prerequisiteIds: [],
    dependentIds: [],
  };
}

function makeActivity(): ContinuumActivitySummary {
  return {
    id: ACTIVITY_ID,
    title: "证明闭区间连续函数必一致连续",
    status: "active",
    skillLabel: "闭区间套与一致连续性",
    problemId: PROBLEM_ID,
    itemVersionId: "77777777-7777-4777-8777-777777777777",
    stemSnapshot: "设 f 在闭区间 [a, b] 上连续，试证明 f 在 [a, b] 上一致连续。",
    artifactKind: "reference_item",
    sourceId: SOURCE_ID,
    physicalPage: 42,
    updatedAt: ISO_NOW,
  };
}

function makePopulatedWorkspace(): ContinuumWorkspaceBootstrap {
  return {
    courses: [
      {
        id: COURSE_ID,
        title: "数学分析 I",
        slug: "math-analysis-1",
        description: "实数完备性与连续性基础",
        updatedAt: ISO_NOW,
        lastStudiedAt: ISO_NOW,
        sourceCount: 1,
        nodeCount: 1,
        masteryCounts: { solid: 0, usable: 0, weak: 1, untested: 0 },
        resumeActivityId: ACTIVITY_ID,
        resumeActivityTitle: "证明闭区间连续函数必一致连续",
        resumeNodeId: NODE_ID,
      },
    ],
    dueReviewCount: 2,
    lastStudiedAt: ISO_NOW,
    daysSinceLastStudy: 4,
    reunionNeeded: true,
    recentResume: {
      courseId: COURSE_ID,
      courseTitle: "数学分析 I",
      activityId: ACTIVITY_ID,
      activityTitle: "证明闭区间连续函数必一致连续",
      nodeId: NODE_ID,
      scale: 4,
      updatedAt: ISO_NOW,
    },
  };
}

function makeCourseAssembly(): ContinuumCourseAssembly {
  return {
    course: {
      id: COURSE_ID,
      title: "数学分析 I",
      slug: "math-analysis-1",
      description: "实数完备性与连续性基础",
      updatedAt: ISO_NOW,
    },
    knowledge: {
      version: 1,
      confirmedCount: 1,
      unconfirmedCount: 0,
      hasUnconfirmedGraph: false,
      nodes: [makeNode()],
      edges: [],
    },
    sources: [
      {
        id: SOURCE_ID,
        name: "数学分析讲义第 2 章.pdf",
        mime: "application/pdf",
        bytes: 102400,
        version: 1,
        uploadState: "uploaded",
        parseState: "ready",
        purpose: "teaching",
        chunkCount: 18,
        mediaKind: "pdf",
        updatedAt: ISO_NOW,
      },
    ],
    activities: [makeActivity()],
    state: {
      notesByNode: {},
      highlights: [],
      dogEars: [],
      openQuestions: [],
      readHorizonBySource: {},
      lastNodeId: NODE_ID,
      lastScale: 4,
      updatedAt: ISO_NOW,
    },
    masteryCounts: { solid: 0, usable: 0, weak: 1, untested: 0 },
    lastActivityAt: ISO_NOW,
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function setNativeInputValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Kyoto Vellum Continuum Studio UI", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockRouterReplace.mockReset();
    mockSearchParamsString = "";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders calm empty workspace on Scale 1 with zero hardcoded fake courses and zero inline styles", async () => {
    const emptyWorkspace: ContinuumWorkspaceBootstrap = {
      courses: [],
      dueReviewCount: 0,
      lastStudiedAt: null,
      daysSinceLastStudy: null,
      reunionNeeded: false,
      recentResume: null,
    };

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/api/opening/continuum/workspace")) return jsonResponse(emptyWorkspace);
      if (url.includes("/api/opening/today")) {
        return jsonResponse({ date: "2026-12-06", acceptedVersion: 0, blocks: [], hardBlocks: [] });
      }
      if (url.includes("/api/opening/tasks")) return jsonResponse({ tasks: [] });
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(<ContinuumStudio fetcher={mockFetch} />);
    });
    await flushMicrotasks();

    expect(container.textContent).toContain("书桌尚空");
    expect(container.textContent).not.toContain("欢迎回到书桌");
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });

  it("switches scales 1 -> 3 -> 4, syncs URL query, and persists study notes and dog-ears via PATCH state", async () => {
    const patchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const assembly = makeCourseAssembly();

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/api/opening/continuum/workspace")) {
        return jsonResponse(makePopulatedWorkspace());
      }
      if (url.includes("/api/opening/today")) {
        return jsonResponse({ date: "2026-12-06", acceptedVersion: 1, blocks: [], hardBlocks: [] });
      }
      if (url.includes("/api/opening/tasks")) {
        return jsonResponse({ tasks: [] });
      }
      if (url.endsWith(`/api/opening/continuum/course/${COURSE_ID}`) && method === "GET") {
        return jsonResponse(assembly);
      }
      if (url.endsWith(`/api/opening/continuum/course/${COURSE_ID}/state`) && method === "PATCH") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        patchCalls.push({ url, body: parsed });
        assembly.state = {
          ...assembly.state,
          ...parsed,
          updatedAt: ISO_NOW,
        };
        return jsonResponse(assembly.state);
      }
      if (url.includes("/api/opening/teaching/hint") && method === "GET") {
        return jsonResponse({ hints: [] });
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(<ContinuumStudio fetcher={mockFetch} />);
    });
    await flushMicrotasks();

    // Scale 1 reunion banner & real course shelf visible
    expect(container.textContent).toContain("欢迎回到书桌");
    expect(container.textContent).toContain("数学分析 I");
    expect(container.querySelectorAll("[style]").length).toBe(0);

    // Switch to Scale 3 (骨架)
    const scale3Btn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "3 骨架",
    );
    expect(scale3Btn).toBeDefined();
    await act(async () => {
      scale3Btn!.click();
    });
    await flushMicrotasks();

    expect(mockRouterReplace).toHaveBeenCalledWith(
      expect.stringContaining("scale=3"),
      { scroll: false },
    );
    expect(container.textContent).toContain("知识骨架流");
    expect(container.textContent).toContain("闭区间套与一致连续性");

    // Switch to Scale 4 (精学)
    const scale4Btn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "4 精学",
    );
    expect(scale4Btn).toBeDefined();
    await act(async () => {
      scale4Btn!.click();
    });
    await flushMicrotasks();

    expect(mockRouterReplace).toHaveBeenCalledWith(
      expect.stringContaining("scale=4"),
      { scroll: false },
    );
    expect(container.textContent).toContain("个人精学手记");
    expect(container.textContent).toContain("阻力提示拉链");

    // Edit study note & blur to trigger immediate PATCH
    const noteArea = container.querySelector<HTMLTextAreaElement>(`#study-note-${NODE_ID}`);
    expect(noteArea).not.toBeNull();
    await act(async () => {
      noteArea!.focus();
      setNativeInputValue(noteArea!, "反证法关键是利用闭区间紧致性找到收敛子列。");
      noteArea!.blur();
    });
    await flushMicrotasks();

    expect(
      patchCalls.some(
        (c) =>
          c.url.endsWith(`/api/opening/continuum/course/${COURSE_ID}/state`) &&
          "notesByNode" in c.body &&
          (c.body.notesByNode as Record<string, string>)[NODE_ID] ===
            "反证法关键是利用闭区间紧致性找到收敛子列。",
      ),
    ).toBe(true);

    // Pin dog-ear from right-edge rail & verify PATCH with dogEars
    const pinBtn = container.querySelector<HTMLButtonElement>('button[aria-label="将当前页面钉为折耳"]');
    expect(pinBtn).not.toBeNull();
    await act(async () => {
      pinBtn!.click();
    });
    await flushMicrotasks();

    expect(patchCalls.some((c) => "dogEars" in c.body && Array.isArray(c.body.dogEars) && c.body.dogEars.length === 1)).toBe(true);

    // Verify zero inline style attributes across the entire rendered Scale 4 studio
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });

  it("latches Resistance Zipper at 55% with honest E1 warning before releasing level 2 hint", async () => {
    const hintRequests: Array<{ attemptId: string; level: number }> = [];

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/api/opening/teaching/hint") && method === "GET") {
        return jsonResponse({ hints: [] });
      }
      if (url.includes("/api/opening/teaching/hint") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { attemptId: string; level: number };
        hintRequests.push(body);
        return jsonResponse({
          level: body.level,
          text: body.level === 1 ? "提示 1：考虑反证法构造两点列。" : "提示 2：应用 Bolzano-Weierstrass 定理取收敛子列。",
          referenceSourceId: null,
          releasedAt: ISO_NOW,
        });
      }
      if (url.includes("/api/opening/learning-sessions")) {
        return jsonResponse({ id: SESSION_ID });
      }
      if (url.includes("/api/opening/attempts")) {
        return jsonResponse({
          id: ATTEMPT_ID,
          workspaceId: COURSE_ID,
          sessionId: SESSION_ID,
          courseId: COURSE_ID,
          skillLabel: "闭区间套与一致连续性",
          requirementKey: null,
          problemId: PROBLEM_ID,
          itemVersionId: null,
          sourceIds: [SOURCE_ID],
          sourceVersions: { [SOURCE_ID]: 1 },
          startedAt: ISO_NOW,
          submittedAt: null,
          observationId: null,
          historyRevision: 1,
        });
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(
        <ResistanceZipperCard
          courseId={COURSE_ID}
          node={makeNode()}
          activities={[makeActivity()]}
          initialAttemptId={ATTEMPT_ID}
          fetcher={mockFetch}
        />,
      );
    });
    await flushMicrotasks();

    const slider = container.querySelector<HTMLInputElement>('input[type="range"][aria-label="阻力提示拉链"]');
    expect(slider).not.toBeNull();

    // Attempt to drag past 55% (e.g. 70%) before unlocking latch
    await act(async () => {
      setNativeInputValue(slider!, "70");
    });
    await flushMicrotasks();

    // Must latch at 55%, show honest E1 warning, and NOT have released level 2 yet
    expect(slider!.value).toBe("55");
    expect(container.querySelector('[data-testid="zipper-latch-prompt"]')?.textContent).toContain(
      "越过锁扣将释放核心方法，本次作答将记入「受助账本 E1」",
    );
    expect(hintRequests.filter((req) => req.level >= 2)).toHaveLength(0);

    // Deliberately confirm unlocking latch
    const confirmBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("确认越过锁扣"),
    );
    expect(confirmBtn).toBeDefined();
    await act(async () => {
      confirmBtn!.click();
    });
    await flushMicrotasks();

    // Sequential release (L1 then L2) should now have fired to POST /api/opening/teaching/hint
    expect(hintRequests.some((req) => req.attemptId === ATTEMPT_ID && req.level === 2)).toBe(true);
    expect(container.textContent).toContain("提示 2：应用 Bolzano-Weierstrass 定理取收敛子列。");
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });
});
