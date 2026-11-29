// @vitest-environment jsdom
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LearningCardSession, ReviewCard, ReviewQueueItem, ReviewState } from "@aistudy/contracts";
import type { OpeningCardsClient } from "../cards/cards-client";
import { ReviewHub } from "./review-hub";

const cardAId = "11111111-1111-4111-8111-111111111111";
const cardBId = "22222222-2222-4222-8222-222222222222";
const activityId = "33333333-3333-4333-8333-333333333333";

let triggerOfflineSynced: ((settledCardIds: readonly string[]) => void) | null = null;
const mockListDue = vi.fn<OpeningCardsClient["listDue"]>();
const mockCardCommand = vi.fn();
const mockCardSessions = vi.fn();

vi.mock("../../auth/session-identity", () => ({
  getVerifiedSessionNamespace: () => "verified-review-hub-test",
}));

vi.mock("../assistant/conversation-object-context", () => ({
  useConversationObjectHref: () => (href: string) => href,
}));

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock("../client/api", () => ({
  createOpeningApi: () => ({
    listTasks: vi.fn(async () => ({ tasks: [] })),
  }),
}));

vi.mock("../cards/cards-client", () => ({
  createOpeningCardsClient: () => ({
    listDue: mockListDue,
  }),
}));

vi.mock("../planning/learning-management-client", () => ({
  LearningManagementRequestError: class extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  createLearningManagementClient: () => ({
    cardCommand: mockCardCommand,
    cardSessions: mockCardSessions,
  }),
}));

vi.mock("./offline-lease-bar", () => ({
  OfflineLeaseBar: ({ onSynced }: { onSynced: (settledCardIds: readonly string[]) => void }) => {
    triggerOfflineSynced = onSynced;
    return <div data-testid="offline-lease-stub" />;
  },
}));

vi.mock("../cards/card-review-view", () => ({
  CardReviewView: ({ client }: { client: OpeningCardsClient }) => {
    const [presentedIds, setPresentedIds] = useState<string[]>([]);
    useEffect(() => {
      let live = true;
      void client.listDue("auto").then(items => {
        if (live) setPresentedIds(items.map(item => item.card.id));
      });
      return () => { live = false; };
    }, [client]);
    return <output data-testid="presented-order">{presentedIds.join(",")}</output>;
  },
}));

function makeItem(cardId: string, nowMs: number): ReviewQueueItem {
  const iso = new Date(nowMs - 60_000).toISOString();
  const card: ReviewCard = {
    id: cardId,
    ownerUserId: "99999999-9999-4999-8999-999999999999",
    front: `Q-${cardId}`,
    back: `A-${cardId}`,
    sourceDocumentId: null,
    syllabusPointId: null,
    tags: ["review:concept"],
    courseId: null,
    skillLabel: null,
    archived: false,
    contentVersion: 1,
    pausedUntil: null,
    maintainUntil: null,
    excludeFromAssessment: false,
    createdAt: "2026-08-01T00:00:00.000Z",
  };
  const state: ReviewState = {
    cardId,
    ease: 2.5,
    intervalDays: 1,
    dueAt: iso,
    reps: 1,
    lapses: 0,
    lastGrade: "again",
    updatedAt: iso,
    srsVersion: "fsrs-5.4.2",
  };
  return { card, state, goalPriority: 1 };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  window.history.replaceState(null, "", "/opening/review");
  triggerOfflineSynced = null;
  mockListDue.mockReset();
  mockCardCommand.mockReset();
  mockCardSessions.mockReset();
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

function button(text: string) {
  const node = [...host.querySelectorAll("button")].find(item => item.textContent === text);
  if (!node) throw new Error(`missing ${text}`);
  return node;
}

it("keeps an offline-settled card excluded across ReviewHub popstate remount when sync and start resolve in the same act and sessionStorage throws", async () => {
  const nowMs = Date.now();
  const cardA = makeItem(cardAId, nowMs);
  const cardB = makeItem(cardBId, nowMs);
  const startedSession: LearningCardSession = {
    activityId,
    status: "active",
    revision: 1,
    cardIds: [cardAId, cardBId],
    reviewedCardIds: [],
    budgetMinutes: 10,
    elapsedSeconds: 0,
    startedAt: new Date(nowMs).toISOString(),
    stoppedAt: null,
    href: `/opening/review?cardSession=${activityId}`,
  };

  // cardA stays due in listDue("auto") (e.g., rated "again" and due again), so only the per-activity
  // in-memory handoff can keep cardA excluded in this activity once sessionStorage.setItem fails.
  mockListDue.mockResolvedValue([cardA, cardB]);
  mockCardSessions.mockResolvedValue([startedSession]);

  let resolveStart!: (value: LearningCardSession) => void;
  mockCardCommand.mockImplementationOnce(() => new Promise<LearningCardSession>(resolve => {
    resolveStart = resolve;
  }));

  await act(async () => root.render(<ReviewHub initialTab="all" />));
  await act(async () => button("按本次时长复习卡片").click());
  await act(async () => { button("开始本次限时复习").click(); });

  const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Quota", "QuotaExceededError");
  });

  // Both offline sync settlement and start() resolution happen in the SAME act before React renders
  // the new batch prop down to BudgetCardSession; ReviewHub remounts into cardSessionId via popstate.
  await act(async () => {
    triggerOfflineSynced?.([cardAId]);
    resolveStart(startedSession);
    await Promise.resolve();
  });

  setItemSpy.mockRestore();

  expect(new URLSearchParams(window.location.search).get("cardSession")).toBe(activityId);
  expect(host.querySelector('[data-testid="presented-order"]')?.textContent).toBe(cardBId);
});

it("keeps an offline-settled card excluded across ReviewHub popstate remount when start dispatches popstate before sync settles in the same act and sessionStorage throws", async () => {
  const nowMs = Date.now();
  const cardA = makeItem(cardAId, nowMs);
  const cardB = makeItem(cardBId, nowMs);
  const startedSession: LearningCardSession = {
    activityId,
    status: "active",
    revision: 1,
    cardIds: [cardAId, cardBId],
    reviewedCardIds: [],
    budgetMinutes: 10,
    elapsedSeconds: 0,
    startedAt: new Date(nowMs).toISOString(),
    stoppedAt: null,
    href: `/opening/review?cardSession=${activityId}`,
  };

  mockListDue.mockResolvedValue([cardA, cardB]);
  mockCardSessions.mockResolvedValue([startedSession]);

  let resolveStart!: (value: LearningCardSession) => void;
  mockCardCommand.mockImplementationOnce(() => new Promise<LearningCardSession>(resolve => {
    resolveStart = resolve;
  }));

  await act(async () => root.render(<ReviewHub initialTab="all" />));
  await act(async () => button("按本次时长复习卡片").click());
  await act(async () => { button("开始本次限时复习").click(); });

  const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Quota", "QuotaExceededError");
  });

  // Reverse ordering in the SAME act: start() resolves and dispatches popstate first,
  // then cardA settles offline before React renders the remounted keyed session.
  let popstateDispatched = false;
  const onPopstate = () => { popstateDispatched = true; };
  window.addEventListener("popstate", onPopstate, { once: true });
  await act(async () => {
    resolveStart(startedSession);
    await Promise.resolve();
    expect(popstateDispatched).toBe(true);
    triggerOfflineSynced?.([cardAId]);
  });

  setItemSpy.mockRestore();

  expect(new URLSearchParams(window.location.search).get("cardSession")).toBe(activityId);
  expect(host.querySelector('[data-testid="presented-order"]')?.textContent).toBe(cardBId);
});
