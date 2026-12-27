import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  headers: vi.fn(async () => new Headers({ cookie: "session=abc" })),
  allowsPublicTryChallenge: vi.fn(() => true),
  getAuthRuntime: vi.fn(() => ({ runtime: true })),
  resolvePrincipal: vi.fn(),
  getWorkspacePreferenceForPrincipal: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("../features/opening/access-policy", () => ({
  allowsPublicTryChallenge: mocks.allowsPublicTryChallenge,
}));
vi.mock("../server/runtime", () => ({ getAuthRuntime: mocks.getAuthRuntime }));
vi.mock("../features/auth/service", () => ({
  resolvePrincipal: mocks.resolvePrincipal,
  getWorkspacePreferenceForPrincipal: mocks.getWorkspacePreferenceForPrincipal,
}));

import HomePage from "./page";

describe("HomePage unified server entry routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolvePrincipal.mockResolvedValue({ userId: "u1", workspaceId: "w1" });
    mocks.getWorkspacePreferenceForPrincipal.mockResolvedValue("learn");
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["learn", "/opening/today"],
    ["explore", "/opening/agent"],
    ["library", "/opening/library?tab=notes"],
    [null, "/opening/today"],
    [undefined, "/opening/today"],
  ])("maps authenticated defaultEntry=%s to %s across all environments", async (entry, expected) => {
    mocks.getWorkspacePreferenceForPrincipal.mockResolvedValueOnce(entry);
    await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(`REDIRECT:${expected}`);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it.each([
    [true, "/try"],
    [false, "/login"],
  ] as const)("routes anonymous guests with public try=%s to %s without client white-screen", async (enabled, target) => {
    mocks.allowsPublicTryChallenge.mockReturnValueOnce(enabled);
    mocks.resolvePrincipal.mockResolvedValueOnce(null);
    await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(`REDIRECT:${target}`);
    expect(mocks.getWorkspacePreferenceForPrincipal).not.toHaveBeenCalled();
  });

  it("preserves safe attribution and locale params when routing guests to /try", async () => {
    mocks.allowsPublicTryChallenge.mockReturnValueOnce(true);
    mocks.resolvePrincipal.mockResolvedValueOnce(null);
    await expect(
      HomePage({ searchParams: Promise.resolve({ ref: "club_math", lang: "en", unsafe: "ignored" }) }),
    ).rejects.toThrow("REDIRECT:/try?ref=club_math&lang=en");
  });

  it.each([
    [{ mode: "cs408", lang: "en" }, "/opening/practice?discipline=cs408&lang=en"],
    [{ tab: "agent", lang: "en", analyze: "1", arbitrary: "no" }, "/opening/agent?lang=en"],
    [{ studio: "1", import: "1", sync: "short-id" }, "/opening/practice?import=1&sync=short-id"],
  ] as const)("respects signed-in bookmarks ahead of defaults: %j", async (query, target) => {
    await expect(HomePage({ searchParams: Promise.resolve(query) })).rejects.toThrow(`REDIRECT:${target}`);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(target);
  });

  it("falls back to /opening/today if reading workspace preferences fails", async () => {
    mocks.getWorkspacePreferenceForPrincipal.mockRejectedValueOnce(new Error("db unavailable"));
    await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/opening/today");
  });
});
