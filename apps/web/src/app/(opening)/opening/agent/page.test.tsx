import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { StudyConversationContext } from "../../../../features/opening/assistant/study-conversation-context";

const redirect = vi.hoisted(() => vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../../../../features/opening/assistant/agent-workspace", () => ({
  AgentWorkspace: () => <div data-agent-workspace="true" />,
}));
vi.mock("../../../../features/opening/super-agent/super-agent-workspace", () => ({
  SuperAgentWorkspace: () => null,
}));
vi.mock("@/features/opening/assistant/agent-workspace", () => ({
  AgentWorkspace: () => <div data-agent-workspace="true" />,
}));
vi.mock("@/features/opening/assistant/assistant-entry", async () => import("../../../../features/opening/assistant/assistant-entry"));
vi.mock("@/features/opening/assistant/conversation-links", async () => import("../../../../features/opening/assistant/conversation-links"));

import OpeningAssistantPage from "../assistant/page";
import AgentPage from "./page";
import { SuperAgentWorkspace } from "../../../../features/opening/super-agent/super-agent-workspace";

const id = "11111111-1111-4111-8111-111111111111";
type Page = ReactElement<{
  mode?: string;
  initialRunId?: string | null;
  initialConversationId?: string | null;
  initialContext?: StudyConversationContext;
  initialContextError?: string;
}>;

it("renders AgentWorkspace with an entry link to ?mode=super on bare /opening/agent", async () => {
  const page = (await AgentPage({ searchParams: Promise.resolve({}) })) as Page;
  expect(page.type).not.toBe(SuperAgentWorkspace);
  const html = renderToStaticMarkup(page);
  expect(html).toContain('data-agent-workspace="true"');
  expect(html).toContain('href="/opening/agent?mode=super"');
  expect(html).toContain("进入多步任务工坊");
});

it("renders SuperAgentWorkspace keyed by runId when ?mode=super or valid ?run=<uuid> is requested", async () => {
  const superMode = (await AgentPage({ searchParams: Promise.resolve({ mode: "super" }) })) as Page;
  expect(superMode.type).toBe(SuperAgentWorkspace);
  expect(superMode.key).toBe("super-root");
  expect(superMode.props.mode).toBe("agent");
  expect(superMode.props.initialRunId).toBeNull();

  const runMode = (await AgentPage({ searchParams: Promise.resolve({ run: id }) })) as Page;
  expect(runMode.type).toBe(SuperAgentWorkspace);
  expect(runMode.key).toBe(id);
  expect(runMode.props.mode).toBe("agent");
  expect(runMode.props.initialRunId).toBe(id);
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
