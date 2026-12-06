// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EscapePriority,
  ShortcutRegistryProvider,
  useEscapeLayer,
  useImeSafeComposition,
} from "./input/keyboard-system";
import {
  AiProvenanceTag,
  EvidenceBadge,
  MasteryBadge,
  StudyModeBanner,
} from "./ui/semantic-badges";
import { MasteryDrawerProvider, useMasteryDrawer } from "./ui/mastery-drawer";
import { SingleSystemStrip } from "./layout/system-strip";
import { safeStorage } from "./storage/safe-storage";
import {
  DEFAULT_OPENING_ADAPTIVE_PREFS,
  openingAdaptivePrefsPatchSchema,
} from "@aistudy/contracts";
import { TodayBriefingWorkspace } from "../planning/today-briefing-workspace";
import { localDateKey, resolveTodayTimeZone } from "../planning/today-view";
import { consumeAgentIntake, getTodaySnoozedCardIds } from "../assistant/agent-intake";
import { MessageActions } from "../assistant/message-actions";
import {
  parseLlmPlannedKinds,
  planAgentStepsWithLlm,
} from "../agent-runs/step-planner";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("v4.6 Phase 1 shared primitives & contracts", () => {
  it("consumes only the highest-priority Escape layer per keypress (6-level stack)", async () => {
    const order: string[] = [];
    function Harness() {
      useEscapeLayer(EscapePriority.WORKBENCH_OR_FOCUS_MODE, true, () => order.push("workbench"));
      useEscapeLayer(EscapePriority.OVERLAY_MODAL_OR_SHEET, true, () => order.push("modal"));
      useEscapeLayer(EscapePriority.INLINE_POPOVER_OR_MENU, true, () => order.push("popover"));
      return <div>stack</div>;
    }

    await act(async () =>
      root.render(
        <ShortcutRegistryProvider>
          <Harness />
        </ShortcutRegistryProvider>,
      ),
    );

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(order).toEqual(["popover"]);
  });

  it("blocks Safari post-compositionend Enter within the 100ms IME grace window", async () => {
    const onSubmit = vi.fn();
    function InputHarness() {
      const { onCompositionStart, onCompositionEnd, isImeBusy } = useImeSafeComposition();
      return (
        <input
          aria-label="ime-input"
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          onKeyDown={event => {
            if (event.key === "Enter" && !isImeBusy(event)) onSubmit();
          }}
        />
      );
    }

    await act(async () => root.render(<InputHarness />));
    const input = host.querySelector("input")!;

    await act(async () => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      // Immediately followed by keydown(Enter) with isComposing=false (Safari historical race)
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("renders Layer 1 four mastery states with distinct icons, labels, and aria-labels + Layer 2 drawer", async () => {
    function MasteryHarness() {
      const { openMasteryDrawer } = useMasteryDrawer();
      return (
        <div>
          <MasteryBadge
            status="solid"
            onClick={() =>
              openMasteryDrawer({
                title: "拉格朗日中值定理",
                status: "solid",
                reasons: ["已通过 7 天延迟无提示迁移复测"],
                improveActions: [{ label: "做 1 道综合应用题", minutes: 6, href: "/opening/agent" }],
                blindCheckHref: "/opening/review?mode=blind",
              })
            }
          />
          <MasteryBadge status="usable" />
          <MasteryBadge status="weak" />
          <MasteryBadge status="untested" />
          <EvidenceBadge state="verified" />
          <EvidenceBadge state="ai_unverified" />
          <EvidenceBadge state="unverified" />
          <AiProvenanceTag kind="ai_generated" />
          <StudyModeBanner mode="independent" withdrawalTriggered />
        </div>
      );
    }

    await act(async () =>
      root.render(
        <ShortcutRegistryProvider>
          <MasteryDrawerProvider>
            <MasteryHarness />
          </MasteryDrawerProvider>
        </ShortcutRegistryProvider>,
      ),
    );

    expect(host.textContent).toContain("稳固");
    expect(host.textContent).toContain("可用");
    expect(host.textContent).toContain("薄弱");
    expect(host.textContent).toContain("未测");
    expect(host.textContent).toContain("已验算");
    expect(host.textContent).toContain("AI 辅助评语·未验算");
    expect(host.textContent).toContain("待确认");
    expect(host.textContent).toContain("独立验证中 · 辅助提示已收起");

    const solidBtn = host.querySelector<HTMLButtonElement>('button[aria-label*="稳固"]')!;
    await act(async () => solidBtn.click());
    expect(host.querySelector('[data-mastery-drawer="open"]')).not.toBeNull();
    expect(host.textContent).toContain("为什么是这个状态");
    expect(host.textContent).toContain("怎么提升");
    expect(host.textContent).toContain("我其实很熟了（2 分钟闭卷复核）");
  });

  it("enforces G-03: <= 3 core visible actions + 1 overflow button in assistant-primary-actions", async () => {
    await act(async () =>
      root.render(
        <MessageActions
          text="这是回答正文"
          onPrompt={vi.fn()}
          onReplyMode={vi.fn()}
          onSave={vi.fn()}
          onCreateCard={vi.fn()}
        />,
      ),
    );

    const bar = host.querySelector('[data-testid="assistant-primary-actions"]')!;
    const coreActions = bar.querySelectorAll("[data-primary-action]");
    const overflowTriggers = bar.querySelectorAll('[data-overflow-trigger="true"]');
    expect(coreActions.length).toBeLessThanOrEqual(3);
    expect(overflowTriggers.length).toBe(1);
    expect(host.textContent).not.toContain("互动听讲");
    expect(host.textContent).not.toContain("脉络图");
  });

  it("renders TodayBriefingWorkspace with <= 3 action cards, zero guilt copy, and Quick Launch handoff", async () => {
    const navigated: string[] = [];
    await act(async () =>
      root.render(
        <TodayBriefingWorkspace
          todayState={{
            kind: "ready",
            courses: {
              status: "ready",
              items: [
                { id: "c1", title: "高等数学上", archivedAt: null, weeklyMinutes: 140 },
                { id: "c2", title: "408 操作系统", archivedAt: null, targetDate: "2026-12-20" },
                { id: "c3", title: "雅思写作", archivedAt: null, weeklyMinutes: 120 },
                { id: "c4", title: "线性代数", archivedAt: null, weeklyMinutes: 90 },
              ],
            },
          }}
          initialDueCardCount={12}
          onNavigate={href => navigated.push(href)}
        />,
      ),
    );

    const cards = host.querySelectorAll("[data-today-action-card]");
    expect(cards.length).toBeLessThanOrEqual(3);
    expect(host.textContent).not.toMatch(/连胜|断签|逾期|欠债|XP|学霸/);

    const quickInput = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        quickInput,
        "帮我检查这道泰勒展开",
      );
      quickInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      quickInput.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(navigated).toHaveLength(1);
    const url = new URL(navigated[0]!, "https://aistudy.local");
    expect(url.pathname).toBe("/opening/agent");
    const intakeId = url.searchParams.get("intake")!;
    expect(consumeAgentIntake(intakeId)?.text).toBe("帮我检查这道泰勒展开");
  });

  it("merges offline & memory storage degradation into a single <= 40px system strip", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });
    safeStorage.setItem("probe-key", "val");
    await act(async () => root.render(<SingleSystemStrip />));
    expect(host.querySelectorAll("[data-system-strip]")).toHaveLength(1);
    expect(host.textContent).toContain("无痕模式");
  });

  it("plans steps via LLM with server guardrails and falls back cleanly on error", async () => {
    expect(parseLlmPlannedKinds('```json\n{"steps":["blind_quiz","candidate_cards"]}\n```')).toEqual([
      "blind_quiz",
      "candidate_cards",
    ]);

    const CONV = "11111111-1111-4111-8111-111111111111";
    const TURN = "22222222-2222-4222-8222-222222222222";

    const llmSteps = await planAgentStepsWithLlm(
      {
        goalText: "这章容易混淆，帮我整理明天背诵用并考我两道题",
        conversationId: CONV,
        sourceTurnId: TURN,
        systemQueryEnabled: false,
      },
      async () => ["system_query", "blind_quiz", "candidate_cards"],
    );
    // Server switch suppresses system_query even if LLM suggested it.
    expect(llmSteps.map(step => step.stepKind)).toEqual(["blind_quiz", "candidate_cards"]);

    const fallbackSteps = await planAgentStepsWithLlm(
      {
        goalText: "针对第三章给我出题盲测一下",
        conversationId: CONV,
        sourceTurnId: TURN,
      },
      async () => {
        throw new Error("timeout");
      },
    );
    expect(fallbackSteps.map(step => step.stepKind)).toEqual(["blind_quiz"]);
  });

  it("syncs Today snoozes across devices via PATCH/GET /api/opening/adaptive-planning and rolls back on HTTP failure", async () => {
    const timeZone = resolveTodayTimeZone("Asia/Shanghai");
    const dateKey = localDateKey(new Date(), timeZone);
    const patchPayloads: unknown[] = [];
    const requestedUrls: string[] = [];

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/opening/adaptive-planning" && init?.method === "PATCH") {
        const parsedBody: unknown = JSON.parse(String(init.body));
        patchPayloads.push(parsedBody);
        return Response.json({
          prefs: {
            ...DEFAULT_OPENING_ADAPTIVE_PREFS,
            todaySnoozedCards: { [dateKey]: ["due-reviews"] },
          },
          saved: true,
          invalidStoredPrefs: false,
        });
      }
      if (url === "/api/opening/adaptive-planning" && (!init?.method || init.method === "GET")) {
        return Response.json({
          prefs: {
            ...DEFAULT_OPENING_ADAPTIVE_PREFS,
            todaySnoozedCards: { [dateKey]: ["due-reviews"] },
          },
          saved: true,
          invalidStoredPrefs: false,
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const readyState = {
      kind: "ready" as const,
      courses: {
        status: "ready" as const,
        items: [{ id: "c1", title: "高等数学上", archivedAt: null, weeklyMinutes: 140 }],
      },
    };

    // 1. Device A clicks snooze on due-reviews -> sends schema-valid PATCH /api/opening/adaptive-planning
    await act(async () =>
      root.render(
        <TodayBriefingWorkspace
          todayState={readyState}
          initialSnoozedCardsByDate={{}}
          timeZone={timeZone}
          initialDueCardCount={12}
        />,
      ),
    );
    expect(host.querySelector('[data-today-action-card="due-reviews"]')).not.toBeNull();

    const menuTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="更多操作：到期复习"]')!;
    await act(async () => menuTrigger.click());
    const snoozeItem = host.querySelector<HTMLButtonElement>('button[role="menuitem"]')!;
    await act(async () => snoozeItem.click());

    expect(host.querySelector('[data-today-action-card="due-reviews"]')).toBeNull();
    expect(patchPayloads).toHaveLength(1);
    expect(openingAdaptivePrefsPatchSchema.parse(patchPayloads[0])).toEqual({
      todaySnooze: { date: dateKey, cardId: "due-reviews", snoozed: true },
    });
    expect(requestedUrls.some(entry => entry.includes("/plans/day-adjustment"))).toBe(false);

    // 2. Device B with clean storage hides "due-reviews" via SSR initialSnoozedCardsByDate AND via client GET hydration
    sessionStorage.clear();
    await act(async () =>
      root.render(
        <TodayBriefingWorkspace
          key="device-b-ssr"
          todayState={readyState}
          initialSnoozedCardsByDate={{ [dateKey]: ["due-reviews"] }}
          timeZone={timeZone}
          initialDueCardCount={12}
        />,
      ),
    );
    expect(host.querySelector('[data-today-action-card="due-reviews"]')).toBeNull();

    sessionStorage.clear();
    await act(async () =>
      root.render(
        <TodayBriefingWorkspace
          key="device-b-client-hydrate"
          todayState={readyState}
          timeZone={timeZone}
          initialDueCardCount={12}
        />,
      ),
    );
    await vi.waitFor(() => {
      expect(host.querySelector('[data-today-action-card="due-reviews"]')).toBeNull();
    });

    // 3. Server 500 error rolls back optimistic snooze and renders an honest role="alert"
    sessionStorage.clear();
    fetchSpy.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/opening/adaptive-planning" && init?.method === "PATCH") {
        return Response.json({ error: { code: "INTERNAL", message: "boom" } }, { status: 500 });
      }
      return new Response(null, { status: 404 });
    });

    await act(async () =>
      root.render(
        <TodayBriefingWorkspace
          key="device-rollback"
          todayState={readyState}
          initialSnoozedCardsByDate={{}}
          timeZone={timeZone}
          initialDueCardCount={12}
        />,
      ),
    );
    expect(host.querySelector('[data-today-action-card="due-reviews"]')).not.toBeNull();

    const failMenu = host.querySelector<HTMLButtonElement>('button[aria-label="更多操作：到期复习"]')!;
    await act(async () => failMenu.click());
    const failSnooze = host.querySelector<HTMLButtonElement>('button[role="menuitem"]')!;
    await act(async () => failSnooze.click());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-today-action-card="due-reviews"]')).not.toBeNull();
      expect(host.querySelector('[data-today-snooze-error="true"][role="alert"]')).not.toBeNull();
    });
    expect(getTodaySnoozedCardIds(dateKey)).not.toContain("due-reviews");
  });
});
