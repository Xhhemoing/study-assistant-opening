import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }),
  headers: vi.fn(async () => new Headers({ cookie: "session=abc" })),
  isOpeningRelease: vi.fn(() => true),
  allowsPublicTryChallenge: vi.fn(() => true),
  getAuthRuntime: vi.fn(() => ({ runtime: true })),
  resolvePrincipal: vi.fn(),
  getWorkspacePreferenceForPrincipal: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("../features/opening/access-policy", () => ({
  isOpeningRelease: mocks.isOpeningRelease,
  allowsPublicTryChallenge: mocks.allowsPublicTryChallenge,
}));
vi.mock("../server/runtime", () => ({ getAuthRuntime: mocks.getAuthRuntime }));
vi.mock("../features/auth/service", () => ({
  resolvePrincipal: mocks.resolvePrincipal,
  getWorkspacePreferenceForPrincipal: mocks.getWorkspacePreferenceForPrincipal,
}));
vi.mock("../features/workspace/root-redirect", () => ({ RootRedirect: () => null }));

import HomePage from "./page";
import { RootRedirect } from "../features/workspace/root-redirect";

describe("HomePage root entry routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isOpeningRelease.mockReturnValue(true);
    mocks.resolvePrincipal.mockResolvedValue({ userId: "u1", workspaceId: "w1" });
    mocks.getWorkspacePreferenceForPrincipal.mockResolvedValue("learn");
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["learn", "/opening/today"],
    ["explore", "/opening/agent"],
    ["library", "/opening/library?tab=notes"],
    [null, "/opening/today"],
  ])("maps defaultEntry=%s to %s in opening release", async (entry, expected) => {
    mocks.getWorkspacePreferenceForPrincipal.mockResolvedValueOnce(entry);
    await expect(HomePage()).rejects.toThrow(`REDIRECT:${expected}`);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it.each([[true, "/try"], [false, "/opening/today"]] as const)("routes guests with public try=%s to %s", async (enabled, target) => {
    mocks.allowsPublicTryChallenge.mockReturnValueOnce(enabled);
    mocks.resolvePrincipal.mockResolvedValueOnce(null);
    await expect(HomePage()).rejects.toThrow(`REDIRECT:${target}`);
    expect(mocks.getWorkspacePreferenceForPrincipal).not.toHaveBeenCalled();
  });

  it("falls back to /opening/today if reading workspace preferences fails", async () => {
    mocks.getWorkspacePreferenceForPrincipal.mockRejectedValueOnce(new Error("db unavailable"));
    await expect(HomePage()).rejects.toThrow("REDIRECT:/opening/today");
  });

  it("renders RootRedirect when opening release is off", async () => {
    mocks.isOpeningRelease.mockReturnValueOnce(false);
    const element = await HomePage();
    expect(element.type).toBe(RootRedirect);
  });
});
