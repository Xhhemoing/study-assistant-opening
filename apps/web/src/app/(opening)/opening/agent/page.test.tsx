import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";
import type { StudyConversationContext } from "../../../../features/opening/assistant/study-conversation-context";

const redirect = vi.hoisted(() => vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../../../../features/opening/assistant/agent-workspace", () => ({ AgentWorkspace: () => null }));
vi.mock("../../../../features/opening/super-agent/super-agent-workspace", () => ({ SuperAgentWorkspace: () => null }));
vi.mock("@/features/opening/assistant/agent-workspace", () => ({ AgentWorkspace: () => null }));
vi.mock("@/features/opening/assistant/assistant-entry", async () => import("../../../../features/opening/assistant/assistant-entry"));
vi.mock("@/features/opening/assistant/conversation-links", async () => import("../../../../features/opening/assistant/conversation-links"));

import OpeningAssistantPage from "../assistant/page";
import AgentPage from "./page";
import { SuperAgentWorkspace } from "../../../../features/opening/super-agent/super-agent-workspace";

const id = "11111111-1111-4111-8111-111111111111";
type Page = ReactElement<{
  mode?: string;
  initialConversationId?: string | null;
  initialContext?: StudyConversationContext;
  initialContextError?: string;
}>;

it("renders SuperAgentWorkspace in agent mode on bare /opening/agent", async () => {
  const page = (await AgentPage({ searchParams: Promise.resolve({}) })) as Page;
  expect(page.type).toBe(SuperAgentWorkspace);
  expect(page.props.mode).toBe("agent");
});

it("keeps a separately validated saved id alongside strictly parsed question context", async () => {
  const page = await AgentPage({ searchParams: Promise.resolve({ conversation: id, courseId: id, activityId: id, attemptId: id, source: id, version: "0", page: "2" }) }) as Page;
  expect(page.props.initialConversationId).toBe(id);
  expect(page.props.initialContext).toMatchObject({ courseId: id, activityId: id, attemptId: id, sourceId: id, sourceVersion: 0, page: 2 });
});

it("starts a fresh conversation when context=none is redirected from /opening/assistant with a valid conversation id", async () => {
  let redirectedTo = "";
  try {
    await OpeningAssistantPage({ searchParams: Promise.resolve({ conversation: id, context: "none" }) });
  } catch (error) {
    redirectedTo = (error as Error).message.replace(/^REDIRECT:/, "");
  }
  const url = new URL(redirectedTo, "https://study.invalid");
  expect(url.pathname).toBe("/opening/agent");
  const forwarded: Record<string, string> = {};
  url.searchParams.forEach((value, key) => { forwarded[key] = value; });
  const page = await AgentPage({ searchParams: Promise.resolve(forwarded) }) as Page;
  expect(page.props.initialConversationId).toBeNull();
  expect(page.props.initialContext).toBeUndefined();
  expect(page.props.initialContextError).toBeUndefined();
});

it("does not downgrade malformed question context or conversation ids to a fresh sendable chat", async () => {
  const badContext = await AgentPage({ searchParams: Promise.resolve({ conversation: id, attemptId: "bad" }) }) as Page;
  expect(badContext.props.initialContextError).toBeTruthy();
  expect(badContext.props.initialConversationId).toBeNull();
  const badId = await AgentPage({ searchParams: Promise.resolve({ conversation: "bad" }) }) as Page;
  expect(badId.props.initialContextError).toBeTruthy();
  expect(badId.props.initialConversationId).toBeNull();
  const duplicateIds = await AgentPage({ searchParams: Promise.resolve({ conversation: [id, "22222222-2222-4222-8222-222222222222"] }) }) as Page;
  expect(duplicateIds.props.initialContextError).toBeTruthy();
  expect(duplicateIds.props.initialConversationId).toBeNull();
  const duplicateWithContextNone = await AgentPage({ searchParams: Promise.resolve({ context: "none", conversation: [id, "22222222-2222-4222-8222-222222222222"] }) }) as Page;
  expect(duplicateWithContextNone.props.initialContextError).toBeTruthy();
  expect(duplicateWithContextNone.props.initialConversationId).toBeNull();
  const blocked = await AgentPage({ searchParams: Promise.resolve({ contextError: "1" }) }) as Page;
  expect(blocked.props.initialContextError).toBeTruthy();
});
