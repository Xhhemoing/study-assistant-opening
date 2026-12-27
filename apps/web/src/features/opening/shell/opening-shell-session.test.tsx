// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CAPABILITIES_PROTOCOL_VERSION, CLOSED_CAPABILITIES } from "@aistudy/config/public";
import { clearSessionExpiry, guardSessionRequest, isSessionExpired } from "../../auth/session-expiry";
import { createUploadQueue } from "../inbox/upload-queue";
import { getVerifiedSessionIdentity, publishVerifiedSessionIdentity } from "../../auth/session-identity";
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
  vi.restoreAllMocks();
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

it("keeps the unavailable shell separate from login and never opens a child on lookup failure", async () => {
  await act(async () => root.render(<OpeningShellUnavailable status="unavailable" />));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("暂时无法验证登录状态");
  expect(router.replace).not.toHaveBeenCalled();
  expect(getVerifiedSessionIdentity()).toBeNull();
});

it("protects the first upload selection and releases only its own fetch and identity", async () => {
  function UploadSelection() {
    expect(window.fetch).not.toBe(fetchSpy);
    const queue = createUploadQueue({ uploadFile: vi.fn() }, [{ name: "a.pdf", type: "application/pdf", bytes: new Uint8Array([1]) }]);
    expect(queue.items[0]?.expectedIdentity).toEqual(identity);
    return <Workspace />;
  }
  await act(async () => root.render(<OpeningShellSession identity={identity} capabilities={capabilities}><UploadSelection /></OpeningShellSession>));
  expect(host.querySelector("input")).not.toBeNull();
  const next = { ...identity, id: "user-b" };
  const release = publishVerifiedSessionIdentity(next);
  await act(async () => root.render(null));
  expect(window.fetch).toBe(fetchSpy);
  expect(getVerifiedSessionIdentity()).toEqual(next);
  release();
  expect(getVerifiedSessionIdentity()).toBeNull();
});

it.each([
  { id: "user-b", workspaceId: identity.workspaceId }, { id: identity.id, workspaceId: "workspace-b" },
  { id: identity.id }, { workspaceId: identity.workspaceId }, {}, null,
])("keeps unsaved work locked across an incomplete or different revalidation %j", async user => {
  window.history.replaceState(null, "", "/opening/courses/c1?tab=units#q2");
  const modal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
  const closed = vi.spyOn(HTMLDialogElement.prototype, "close");
  const expire = () => Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 });
  fetchSpy.mockResolvedValueOnce(expire()).mockResolvedValueOnce(user ? Response.json({ user }) : expire())
    .mockResolvedValueOnce(Response.json({ user: identity })).mockResolvedValueOnce(expire());
  await act(async () => root.render(<OpeningShellSession identity={identity} capabilities={capabilities}><Workspace /></OpeningShellSession>));
  const draft = host.querySelector("input")!;
  draft.value = "尚未保存的答案";
  const write = () => window.fetch("/api/opening/conversations", { method: "POST" });
  await act(async () => { await write(); });
  const dialog = host.querySelector("dialog")!;
  const login = dialog.querySelector("a")!;
  expect(modal).toHaveBeenCalledOnce();
  expect(dialog.dispatchEvent(new Event("cancel", { cancelable: true }))).toBe(false);
  expect(document.activeElement).toBe(login);
  expect(login.getAttribute("href")).toContain("returnTo=%2Fopening%2Fcourses%2Fc1%3Ftab%3Dunits%23q2");
  expect(login.target).toBe("_blank");
  expect(login.rel).toBe("noopener noreferrer");
  await act(async () => dialog.querySelector("button")!.click());
  expect(dialog.textContent).toContain(user ? "请切回原账户和学习空间" : "请先在新标签页完成登录");
  expect(getVerifiedSessionIdentity()).toEqual(identity);
  expect(draft.closest("[inert]")).not.toBeNull();
  expect((await write()).status).toBe(401);
  expect(fetchSpy).toHaveBeenCalledTimes(2);
  await act(async () => dialog.querySelector("button")!.click());
  expect(closed).toHaveBeenCalledOnce();
  expect(dialog.childElementCount).toBe(0);
  expect(draft.closest("[inert]")).toBeNull();
  expect(host.querySelector("input")).toBe(draft);
  expect(draft.value).toBe("尚未保存的答案");
  expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual(["/api/opening/conversations", "/api/auth/me", "/api/auth/me"]);
  expect(fetchSpy).toHaveBeenLastCalledWith("/api/auth/me", { cache: "no-store", signal: expect.any(AbortSignal) });
  expect(router.replace).not.toHaveBeenCalled();
  await act(async () => { await write(); });
  expect(dialog.open).toBe(true);
});
