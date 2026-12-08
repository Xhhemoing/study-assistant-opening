// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScaleOneInsights } from "./components/scale-one-insights";
import { ScaleTwoMindmap } from "./components/scale-two-mindmap";
import type { CourseGraphLayoutV1, OpeningAnalyticsInsightsResponse } from "./insights-types";
import type {
  ContinuumCourseAssembly,
  ContinuumWorkspaceCourseCard,
} from "./types";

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

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";
const CARD_ID = "33333333-3333-4333-8333-333333333333";
const OBS_ID = "44444444-4444-4444-8444-444444444444";
const PROBLEM_ID = "55555555-5555-4555-8555-555555555555";
const NODE_A = "66666666-6666-4666-8666-666666666666";
const NODE_B = "77777777-7777-4777-8777-777777777777";
const NODE_C = "88888888-8888-4888-8888-888888888888";
const ISO_NOW = "2026-12-06T09:30:00.000Z";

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
    await Promise.resolve();
  });
}

function setNativeInputValue(element: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function makeCourseCards(): ContinuumWorkspaceCourseCard[] {
  return [
    {
      id: COURSE_ID,
      title: "数学分析 I",
      slug: "math-analysis-1",
      description: "实数完备性与连续性",
      updatedAt: ISO_NOW,
      lastStudiedAt: ISO_NOW,
      sourceCount: 3,
      nodeCount: 3,
      masteryCounts: { solid: 1, usable: 1, weak: 1, untested: 0 },
      resumeActivityId: null,
      resumeActivityTitle: null,
      resumeNodeId: NODE_A,
    },
  ];
}

function makeInsufficientInsights(): OpeningAnalyticsInsightsResponse {
  return {
    generatedAt: ISO_NOW,
    scope: { workspaceId: WORKSPACE_ID, courseId: null, timeZone: "Asia/Shanghai" },
    dualLedger: {
      status: "insufficient_data",
      minRequiredObservations: 5,
      totalHeadObservations: 2,
      rows: [],
    },
    decayHorizon48h: {
      status: "insufficient_data",
      minRequiredCards: 3,
      activeSrsCards: 1,
      breachWithin48hCount: 0,
      curvePoints: [],
      atRiskCards: [],
    },
    rootCauseMatrix: {
      status: "insufficient_data",
      minRequiredFailures: 4,
      classifiedFailures: 1,
      unclassifiedFailures: 2,
      rows: [],
    },
    effectiveFlow: {
      status: "insufficient_data",
      minRequiredAttempts: 5,
      minRequiredMinutes: 15,
      validAttempts: 2,
      totalEffectiveMinutes: 8,
      calendar28d: [],
      goldenWindow: {
        status: "insufficient_data",
        peakBucket: null,
        buckets: [],
      },
    },
    digestionFunnel: {
      status: "insufficient_data",
      minRequiredSources: 1,
      totalSources: 0,
      tracks: [],
    },
  };
}

function makeReadyInsights(): OpeningAnalyticsInsightsResponse {
  const calendar28d = Array.from({ length: 28 }, (_, idx) => {
    const day = String(idx + 1).padStart(2, "0");
    const level = (idx % 5) as 0 | 1 | 2 | 3 | 4;
    return {
      localDate: `2026-11-${day}`,
      effectiveMinutes: level * 20,
      attemptCount: level,
      level,
    };
  });

  return {
    generatedAt: ISO_NOW,
    scope: { workspaceId: WORKSPACE_ID, courseId: null, timeZone: "Asia/Shanghai" },
    dualLedger: {
      status: "ready",
      minRequiredObservations: 5,
      totalHeadObservations: 12,
      rows: [
        {
          groupKey: COURSE_ID,
          label: "数学分析 I",
          totalCount: 12,
          independentEstablishedCount: 6,
          assistedPassCount: 4,
          unestablishedOrFailCount: 2,
          independentPct: 50,
          assistedWaterPct: 33,
          weakPct: 17,
        },
      ],
    },
    decayHorizon48h: {
      status: "ready",
      minRequiredCards: 3,
      activeSrsCards: 8,
      breachWithin48hCount: 2,
      curvePoints: [
        { offsetHours: 0, meanRetrievability: 0.96, p25Retrievability: 0.91 },
        { offsetHours: 12, meanRetrievability: 0.91, p25Retrievability: 0.84 },
        { offsetHours: 24, meanRetrievability: 0.87, p25Retrievability: 0.78 },
        { offsetHours: 36, meanRetrievability: 0.83, p25Retrievability: 0.72 },
        { offsetHours: 48, meanRetrievability: 0.79, p25Retrievability: 0.67 },
      ],
      atRiskCards: [
        {
          cardId: CARD_ID,
          courseId: COURSE_ID,
          skillLabel: "一致连续性",
          frontPreview: "闭区间上的连续函数为何必一致连续？",
          stabilityDays: 2.5,
          elapsedDaysNow: 1.2,
          rNow: 0.89,
          r48h: 0.74,
          hoursUntil85Pct: 18,
          dueAt: ISO_NOW,
        },
      ],
    },
    rootCauseMatrix: {
      status: "ready",
      minRequiredFailures: 4,
      classifiedFailures: 6,
      unclassifiedFailures: 2,
      rows: [
        {
          groupKey: COURSE_ID,
          label: "数学分析 I",
          counts: {
            concept_boundary: 3,
            premise_omission: 2,
            algebraic_slip: 1,
            representation_gap: 0,
          },
          topSamples: {
            concept_boundary: {
              observationId: OBS_ID,
              problemId: PROBLEM_ID,
              stemPreview: "判断函数 f(x)=1/x 在开区间 (0, 1) 上是否一致连续并说明理由。",
              occurredAt: ISO_NOW,
            },
          },
        },
      ],
    },
    effectiveFlow: {
      status: "ready",
      minRequiredAttempts: 5,
      minRequiredMinutes: 15,
      validAttempts: 14,
      totalEffectiveMinutes: 210,
      calendar28d,
      goldenWindow: {
        status: "ready",
        peakBucket: "morning",
        buckets: [
          { bucket: "morning", effectiveMinutes: 95, attemptCount: 6, independentYieldPct: 83 },
          { bucket: "afternoon", effectiveMinutes: 55, attemptCount: 4, independentYieldPct: 60 },
          { bucket: "evening", effectiveMinutes: 40, attemptCount: 3, independentYieldPct: 50 },
          { bucket: "late_night", effectiveMinutes: 20, attemptCount: 1, independentYieldPct: 30 },
        ],
      },
    },
    digestionFunnel: {
      status: "ready",
      minRequiredSources: 1,
      totalSources: 5,
      tracks: [
        {
          mediaTrack: "document",
          uploadedCount: 3,
          parsedCount: 3,
          linkedCount: 2,
          independentPassCount: 1,
          bottleneckStage: "mastery",
        },
        {
          mediaTrack: "video",
          uploadedCount: 1,
          parsedCount: 1,
          linkedCount: 0,
          independentPassCount: 0,
          bottleneckStage: "link",
        },
        {
          mediaTrack: "audio",
          uploadedCount: 1,
          parsedCount: 0,
          linkedCount: 0,
          independentPassCount: 0,
          bottleneckStage: "parse",
        },
      ],
    },
  };
}

function makeCourseAssembly(hasUnconfirmedGraph = true): ContinuumCourseAssembly {
  return {
    course: {
      id: COURSE_ID,
      title: "数学分析 I",
      slug: "math-analysis-1",
      description: "实数完备性与连续性",
      updatedAt: ISO_NOW,
    },
    knowledge: {
      version: 3,
      confirmedCount: hasUnconfirmedGraph ? 2 : 3,
      unconfirmedCount: hasUnconfirmedGraph ? 1 : 0,
      hasUnconfirmedGraph,
      nodes: [
        {
          id: NODE_A,
          label: "实数确界原理",
          kind: "concept",
          status: "supported",
          description: "非空有上界实数集必有上确界",
          masteryState: "solid",
          masteryLabel: "稳固",
          independentPassCount: 3,
          assistedPassCount: 0,
          totalObservations: 3,
          lastPracticedAt: ISO_NOW,
          whyReasons: [],
          evidenceChunkCount: 4,
          prerequisiteIds: [],
          dependentIds: [NODE_B],
        },
        {
          id: NODE_B,
          label: "闭区间套定理",
          kind: "procedure",
          status: "supported",
          description: "长度趋于零的闭区间套交集唯一",
          masteryState: "usable",
          masteryLabel: "可用",
          independentPassCount: 1,
          assistedPassCount: 1,
          totalObservations: 2,
          lastPracticedAt: ISO_NOW,
          whyReasons: [],
          evidenceChunkCount: 3,
          prerequisiteIds: [NODE_A],
          dependentIds: [NODE_C],
        },
        {
          id: NODE_C,
          label: "一致连续性定理",
          kind: "problem_type",
          status: hasUnconfirmedGraph ? "suggested" : "supported",
          description: "闭区间上连续函数必一致连续",
          masteryState: "weak",
          masteryLabel: "薄弱",
          independentPassCount: 0,
          assistedPassCount: 1,
          totalObservations: 1,
          lastPracticedAt: ISO_NOW,
          whyReasons: [],
          evidenceChunkCount: 2,
          prerequisiteIds: [NODE_B],
          dependentIds: [],
        },
      ],
      edges: [
        {
          from: NODE_A,
          to: NODE_B,
          kind: "prerequisite",
          status: "supported",
        },
        {
          from: NODE_B,
          to: NODE_C,
          kind: "prerequisite",
          status: hasUnconfirmedGraph ? "suggested" : "supported",
        },
      ],
    },
    sources: [],
    activities: [],
    state: {
      notesByNode: {},
      highlights: [],
      dogEars: [],
      openQuestions: [],
      readHorizonBySource: {},
      lastNodeId: NODE_A,
      lastScale: 2,
      updatedAt: ISO_NOW,
    },
    masteryCounts: { solid: 1, usable: 1, weak: 1, untested: 0 },
    lastActivityAt: ISO_NOW,
  };
}

describe("Wave 2 Kyoto Vellum UI (ScaleOneInsights & ScaleTwoMindmap)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders warm Kyoto Vellum insufficient_data empty states with exact counts and zero inline styles", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      requestedUrls.push(String(input));
      return jsonResponse(makeInsufficientInsights());
    });

    await act(async () => {
      root.render(<ScaleOneInsights courses={makeCourseCards()} fetcher={mockFetch} />);
    });
    await flushMicrotasks();

    expect(requestedUrls[0]).toContain("/api/opening/analytics/insights");
    expect(container.textContent).toContain("2 / 5 条记录");
    expect(container.textContent).toContain("1 / 3 张复习卡");
    expect(container.textContent).toContain("1 / 4 次已归因");
    expect(container.textContent).toContain("2/5 次 · 8/15 分钟");
    expect(container.textContent).toContain("0 / 1 份资料");
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });

  it("renders populated 5-dimension insights, expands root-cause topSamples on cell click, filters by course, and has zero inline styles", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      requestedUrls.push(String(input));
      return jsonResponse(makeReadyInsights());
    });

    await act(async () => {
      root.render(<ScaleOneInsights courses={makeCourseCards()} fetcher={mockFetch} />);
    });
    await flushMicrotasks();

    // 1. Dual Ledger
    expect(container.textContent).toContain("独立 50%");
    expect(container.textContent).toContain("受助 33%");
    expect(container.textContent).toContain("去水分重测");
    // 2. 48h Decay Horizon
    expect(container.textContent).toContain("闭区间上的连续函数为何必一致连续？");
    expect(container.textContent).toContain("18h 后触及 85%");
    expect(container.textContent).toContain("开启保鲜微练");
    // 3. Root-Cause Matrix + unclassified count
    expect(container.textContent).toContain("另有 2 次练习失分记录尚未归入以上四类错因");
    // 4. 28d Effective Flow + Circadian Golden Window
    expect(container.querySelectorAll("[data-flow-level]").length).toBe(28);
    expect(container.textContent).toContain("黄金时段：上午");
    // 5. Multi-Source Digestion Funnel
    expect(container.textContent).toContain("卡点：已练习但尚未独立掌握");
    expect(container.textContent).toContain("卡点：解析后尚未关联练习");
    expect(container.textContent).toContain("卡点：尚有原材待解析");
    expect(container.textContent).toContain("前往资料库整理");

    // Click non-zero root-cause cell to expand inline topSamples
    const cellBtn = container.querySelector<HTMLButtonElement>(
      `[data-cause-cell="${COURSE_ID}:concept_boundary"]`,
    );
    expect(cellBtn).not.toBeNull();
    await act(async () => {
      cellBtn!.click();
    });
    const samplePanel = container.querySelector('[data-testid="root-cause-sample-panel"]');
    expect(samplePanel?.textContent).toContain(
      "判断函数 f(x)=1/x 在开区间 (0, 1) 上是否一致连续并说明理由。",
    );

    // Filter by course
    const select = container.querySelector<HTMLSelectElement>("#insights-course-filter");
    expect(select).not.toBeNull();
    await act(async () => {
      setNativeInputValue(select!, COURSE_ID);
    });
    await flushMicrotasks();
    expect(requestedUrls.some((url) => url.includes(`courseId=${COURSE_ID}`))).toBe(true);

    // Zero inline styles
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });

  it("renders ScaleTwoMindmap with unconfirmed lock banner, toggles modes, edits edge label inline without window.prompt, persists via PUT, supports Ctrl+Z undo, and has zero inline styles", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockImplementation(() => {
      throw new Error("window.prompt must never be called");
    });
    const onZoomNode = vi.fn();

    let serverLayout: CourseGraphLayoutV1 = {
      schemaVersion: 1,
      layoutRevision: 0,
      viewMode: "architecture",
      heatmapEnabled: false,
      viewport: { panX: 0, panY: 0, zoom: 1 },
      nodes: {},
      zones: [],
    };
    const putPayloads: Array<{ expectedRevision: number; layout: CourseGraphLayoutV1 }> = [];

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/graph-layout") && method === "GET") {
        return jsonResponse(serverLayout);
      }
      if (url.includes("/graph-layout") && method === "PUT") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          expectedRevision: number;
          layout: CourseGraphLayoutV1;
        };
        putPayloads.push(parsed);
        serverLayout = {
          ...parsed.layout,
          layoutRevision: parsed.expectedRevision + 1,
        };
        return jsonResponse(serverLayout);
      }
      if (url.includes("/knowledge") && method === "GET") {
        return jsonResponse({
          version: 3,
          snapshot: {
            courseId: COURSE_ID,
            version: 3,
            nodes: [],
            edges: [],
          },
          sourceVersions: {},
        });
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(
        <ScaleTwoMindmap
          course={makeCourseAssembly(true)}
          selectedNodeId={NODE_A}
          onZoomNode={onZoomNode}
          fetcher={mockFetch}
        />,
      );
    });
    await flushMicrotasks();

    // Unconfirmed graph honesty lock banner visible
    expect(container.querySelector('[data-testid="unconfirmed-graph-banner"]')?.textContent).toContain(
      "未校准图谱已锁定 · 确认节点后才驱动复习跳过",
    );
    // Nodes, edges, and minimap rendered
    expect(container.querySelectorAll("[data-graph-node]").length).toBe(3);
    expect(container.querySelectorAll("[data-graph-edge]").length).toBe(2);
    expect(container.querySelector('[data-testid="mindmap-minimap"]')).not.toBeNull();

    // Toggle Architecture -> Mindmap mode via button
    const mindmapBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "导图树",
    );
    expect(mindmapBtn).toBeDefined();
    await act(async () => {
      mindmapBtn!.click();
    });
    await flushMicrotasks();

    expect(
      container.querySelector('[data-scale-two-mindmap="true"]')?.getAttribute("data-view-mode"),
    ).toBe("mindmap");
    expect(putPayloads.length).toBe(1);
    expect(putPayloads[0]!.layout.viewMode).toBe("mindmap");

    // Click an edge to open inline label override popover (no window.prompt)
    const edgeEl = container.querySelector<SVGGElement>(
      `[data-graph-edge="${NODE_A}->${NODE_B}:prerequisite"]`,
    );
    expect(edgeEl).not.toBeNull();
    await act(async () => {
      edgeEl!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const edgePopover = container.querySelector('[data-testid="edge-label-popover"]');
    expect(edgePopover).not.toBeNull();
    expect(promptSpy).not.toHaveBeenCalled();

    const edgeInput = container.querySelector<HTMLInputElement>("#edge-label-input");
    expect(edgeInput).not.toBeNull();
    await act(async () => {
      setNativeInputValue(edgeInput!, "紧致性推导");
    });
    const saveEdgeBtn = Array.from(edgePopover!.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "保存标注",
    );
    expect(saveEdgeBtn).toBeDefined();
    await act(async () => {
      saveEdgeBtn!.click();
    });
    await flushMicrotasks();

    expect(putPayloads.length).toBe(2);
    expect(
      putPayloads[1]!.layout.edgeWaypoints?.[`${NODE_A}->${NODE_B}:prerequisite`]?.labelOverride,
    ).toBe("紧致性推导");
    expect(container.textContent).toContain("紧致性推导");

    // Press Ctrl+Z to undo the edge label edit and persist back via PUT /graph-layout
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
      );
    });
    await flushMicrotasks();

    expect(putPayloads.length).toBe(3);
    expect(putPayloads[2]!.expectedRevision).toBe(2);
    expect(
      putPayloads[2]!.layout.edgeWaypoints?.[`${NODE_A}->${NODE_B}:prerequisite`]?.labelOverride,
    ).toBeUndefined();

    // Click "进入精学" in selected node inspector zooms to Scale 4
    const zoomBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("进入精学"),
    );
    expect(zoomBtn).toBeDefined();
    await act(async () => {
      zoomBtn!.click();
    });
    expect(onZoomNode).toHaveBeenCalledWith(NODE_A, 4);

    // Zero inline style attributes anywhere
    expect(container.querySelectorAll("[style]").length).toBe(0);
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it("recovers cleanly from 409 revision conflict on PUT /graph-layout by reloading server layout", async () => {
    const serverLatest: CourseGraphLayoutV1 = {
      schemaVersion: 1,
      layoutRevision: 5,
      viewMode: "mindmap",
      heatmapEnabled: true,
      viewport: { panX: 20, panY: 10, zoom: 1.1 },
      nodes: {},
      zones: [{ id: "z-server", label: "远端最新分区", x: 100, y: 100, width: 300, height: 200 }],
    };
    let getCount = 0;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/graph-layout") && method === "GET") {
        getCount += 1;
        if (getCount === 1) {
          return jsonResponse({
            schemaVersion: 1,
            layoutRevision: 0,
            viewMode: "architecture",
            heatmapEnabled: false,
            viewport: { panX: 0, panY: 0, zoom: 1 },
            nodes: {},
            zones: [],
          });
        }
        return jsonResponse(serverLatest);
      }
      if (url.includes("/graph-layout") && method === "PUT") {
        return jsonResponse({ error: { code: "CONFLICT", message: "冲突" } }, 409);
      }
      if (url.includes("/knowledge")) {
        return jsonResponse({}, 404);
      }
      return jsonResponse({}, 404);
    });

    await act(async () => {
      root.render(
        <ScaleTwoMindmap
          course={makeCourseAssembly(false)}
          selectedNodeId={null}
          onZoomNode={vi.fn()}
          fetcher={mockFetch}
        />,
      );
    });
    await flushMicrotasks();

    // Trigger a layout write that receives 409
    const heatmapBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("掌握热力"),
    );
    expect(heatmapBtn).toBeDefined();
    await act(async () => {
      heatmapBtn!.click();
    });
    await flushMicrotasks();

    expect(getCount).toBe(2);
    expect(container.textContent).toContain("远端最新分区");
    expect(container.querySelector('[data-testid="mindmap-status-notice"]')?.textContent).toContain(
      "排布已在别处更新，已自动同步最新视图",
    );
    expect(container.querySelectorAll("[style]").length).toBe(0);
  });
});
