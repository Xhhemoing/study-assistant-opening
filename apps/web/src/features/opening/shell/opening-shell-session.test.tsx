// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CAPABILITIES_PROTOCOL_VERSION, CLOSED_CAPABILITIES } from "@aistudy/config/public";
import { clearSessionExpiry, guardSessionRequest, isSessionExpired } from "../../auth/session-expiry";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { OpeningShellSession, OpeningShellUnavailable } from "./opening-shell-session";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const identity = { id: "user-a", workspaceId: "workspace-a" };
const digest = "a".repeat(64);
const capabilities = {
  protocolVersion: CAPABILITIES_PROTOCOL_VERSION,
  buildConfigDigest: digest,
  authenticated: true,
  capabilities: { ...CLOSED_CAPABILITIES, systemQuery: true },
};
const fetchSpy = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubEnv("AISTUDY_BUILD_CONFIG_DIGEST", digest);
  vi.stubGlobal("fetch", fetchSpy.mockReset());
  router.replace.mockClear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearSessionExpiry();
  host.remove();
  window.history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function Workspace() {
  const session = getVerifiedSessionIdentity();
  const { systemQuery } = useOpeningCapabilities();
  return <input aria-label={systemQuery ? "可查询的草稿" : "草稿"} defaultValue={session?.workspaceId} />;
}

it("publishes the server-verified identity and capabilities before mounting the workspace", async () => {
  await act(async () => root.render(<OpeningShellSession identity={identity} capabilities={capabilities}><Workspace /></OpeningShellSession>));
  expect(host.querySelector<HTMLInputElement>('[aria-label="可查询的草稿"]')?.value).toBe("workspace-a");
  expect(fetchSpy).not.toHaveBeenCalled();
});

it("keeps capabilities closed for a stale client bundle", async () => {
  vi.stubEnv("AISTUDY_BUILD_CONFIG_DIGEST", "b".repeat(64));
  await act(async () => root.render(<OpeningShellSession identity={identity} capabilities={capabilities}><Workspace /></OpeningShellSession>));
  expect(host.querySelector('[aria-label="草稿"]')).not.toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("页面版本与服务不一致");
  expect(fetchSpy).not.toHaveBeenCalled();
});

it("redirects a logged-out document while preserving its full return path", async () => {
  window.history.replaceState(null, "", "/opening/today?view=plan#week");
  await act(async () => root.render(<OpeningShellUnavailable status="loggedOut" />));
  expect(router.replace).toHaveBeenCalledWith("/login?returnTo=%2Fopening%2Ftoday%3Fview%3Dplan%23week");
  expect(fetchSpy).not.toHaveBeenCalled();
});

it("keeps mounted drafts inert until the original workspace is verified after session expiry", async () => {
  fetchSpy
    .mockResolvedValueOnce(Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ user: { ...identity, workspaceId: "workspace-b" } }))
    .mockResolvedValueOnce(Response.json({ user: identity }));
  await act(async () => root.render(<OpeningShellSession identity={identity} capabilities={capabilities}><Workspace /></OpeningShellSession>));
  const draft = host.querySelector("input")!;
  draft.value = "保留这个草稿";
  await act(async () => { await window.fetch("/api/opening/reviews?limit=1"); });
  expect(host.querySelector("dialog")?.open).toBe(true);
  expect(draft.closest("[inert]")).not.toBeNull();
  const resume = host.querySelector<HTMLButtonElement>("dialog button")!;
  await act(async () => resume.click());
  expect(host.querySelector("dialog [role=alert]")?.textContent).toContain("请切回原账户和学习空间");
  expect(host.querySelector("dialog")?.open).toBe(true);
  await act(async () => resume.click());
  expect(host.querySelector("dialog")?.open).toBe(false);
  expect(draft.closest("[inert]")).toBeNull();
  expect(host.querySelector("input")).toBe(draft);
  expect(draft.value).toBe("保留这个草稿");
});

it("keeps a remounted shell locked until the original account and workspace are verified", async () => {
  const shell = <OpeningShellSession identity={identity} capabilities={capabilities}><Workspace /></OpeningShellSession>;
  const reviews = "/api/opening/reviews?limit=1";
  await act(async () => root.render(shell));
  await act(async () => root.render(null));

  guardSessionRequest(reviews).inspectFailure(401, { error: { code: "UNAUTHENTICATED" } });
  expect(isSessionExpired()).toBe(true);
  fetchSpy
    .mockResolvedValueOnce(Response.json({ user: { ...identity, id: "user-b" } }))
    .mockResolvedValueOnce(Response.json({ user: identity }))
    .mockResolvedValueOnce(Response.json({ total: 0 }));
  await act(async () => root.render(shell));

  expect(isSessionExpired()).toBe(true);
  expect(host.querySelector("dialog")?.open).toBe(true);
  expect(host.querySelector("[inert]")).not.toBeNull();
  expect(getVerifiedSessionIdentity()).toBeNull();
  expect(host.querySelector("input")).toBeNull();
  expect((await window.fetch(reviews)).status).toBe(401);
  expect(fetchSpy).not.toHaveBeenCalled();

  const resume = host.querySelector<HTMLButtonElement>("dialog button")!;
  expect(resume.textContent).toBe("已登录，继续");
  await act(async () => resume.click());
  expect(isSessionExpired()).toBe(true);
  expect(host.querySelector("[inert]")).not.toBeNull();
  expect(getVerifiedSessionIdentity()).toBeNull();
  expect((await window.fetch(reviews)).status).toBe(401);
  expect(fetchSpy.mock.calls.map(([input]) => input)).toEqual(["/api/auth/me"]);

  await act(async () => resume.click());
  expect(isSessionExpired()).toBe(false);
  expect(host.querySelector("dialog")?.open).toBe(false);
  expect(host.querySelector("[inert]")).toBeNull();
  expect(host.querySelector("input")?.value).toBe("workspace-a");
  expect((await window.fetch(reviews)).status).toBe(200);
  expect(fetchSpy.mock.calls.map(([input]) => input)).toEqual(["/api/auth/me", "/api/auth/me", reviews]);
});
