import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  loadTodayPage: vi.fn(async () => ({
    state: { kind: "empty" as const, courses: { status: "ready" as const, items: [] } },
    timeZone: "Asia/Shanghai",
  })),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("../../../../features/opening/planning/load-today-page", () => ({
  loadTodayPage: mocks.loadTodayPage,
}));

import OpeningTodayPage from "./page";
import { SuperAgentWorkspace } from "../../../../features/opening/super-agent/super-agent-workspace";

describe("OpeningTodayPage", () => {
  it("preserves ?task= redirect to /opening/settings/planning", async () => {
    await expect(
      OpeningTodayPage({ searchParams: Promise.resolve({ task: "task-123" }) }),
    ).rejects.toThrow("REDIRECT:/opening/settings/planning?task=task-123");
  });

  it("preserves legacy assistant deep-link redirect to /opening/assistant", async () => {
    await expect(
      OpeningTodayPage({ searchParams: Promise.resolve({ context: "none" }) }),
    ).rejects.toThrow("REDIRECT:/opening/assistant?context=none");
  });

  it("renders SuperAgentWorkspace in today mode with loaded server state", async () => {
    const element = (await OpeningTodayPage({
      searchParams: Promise.resolve({}),
    })) as ReactElement<{ mode: string; timeZone: string }>;

    expect(element.type).toBe(SuperAgentWorkspace);
    expect(element.props.mode).toBe("today");
    expect(element.props.timeZone).toBe("Asia/Shanghai");
  });
});
