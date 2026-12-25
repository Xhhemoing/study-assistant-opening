"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { acceptCapabilitiesResponse, type OpeningCapabilitiesResponse } from "@aistudy/config/public";
import { loginHrefForReturn } from "../../auth/auth-form-model";
import { clearSessionExpiry, installSessionFetch, isSessionExpired, subscribeToSessionExpiry } from "../../auth/session-expiry";
import { publishVerifiedSessionIdentity, type SessionIdentity } from "../../auth/session-identity";
import { OpeningCapabilitiesContext } from "../capabilities/capabilities-provider";
import { TransitionLink } from "../v3/motion/view-transition";

function currentLoginHref() {
  const { pathname, search, hash } = window.location;
  return loginHrefForReturn(pathname + search + hash);
}

export function OpeningShellUnavailable({ status }: { status: "loggedOut" | "unavailable" }) {
  const router = useRouter();
  useEffect(() => {
    // The client has the full return URL, including the query and hash.
    if (status === "loggedOut") router.replace(currentLoginHref());
  }, [router, status]);

  if (status === "loggedOut") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-bg px-5 text-sm text-text-2" aria-live="polite">
        <span>正在前往登录页面…</span>
        <TransitionLink
          className="inline-flex min-h-10 items-center rounded-ctl border border-line bg-surface px-3.5 text-xs font-medium text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          href="/login"
        >
          立即前往登录
        </TransitionLink>
      </main>
    );
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-5 text-sm text-text-2" role="alert">
      <span>暂时无法验证登录状态，请稍后重试。</span>
      <button className="inline-flex min-h-10 items-center rounded-md bg-ink px-3 text-xs font-medium text-on-ink hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg" type="button" onClick={() => window.location.reload()}>重试</button>
    </main>
  );
}

export function OpeningShellSession({ identity, capabilities, children }: {
  identity: SessionIdentity;
  capabilities: OpeningCapabilitiesResponse;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  const [verifiedIdentity, setVerifiedIdentity] = useState<SessionIdentity | null>(null);
  const [expired, setExpired] = useState(() => isSessionExpired());
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const activeSession = useRef<{
    identity: SessionIdentity;
    signal: AbortSignal;
    pending: boolean;
    publish: () => void;
  } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const loginLink = useRef<HTMLAnchorElement>(null);
  const { id, workspaceId } = identity;
  const accepted = useMemo(
    () => acceptCapabilitiesResponse(capabilities, process.env.AISTUDY_BUILD_CONFIG_DIGEST),
    [capabilities],
  );

  useEffect(() => {
    const controller = new AbortController();
    const sessionIdentity = { id, workspaceId };
    let releaseIdentity: (() => void) | undefined;
    const session = {
      identity: sessionIdentity,
      signal: controller.signal,
      pending: false,
      publish() {
        releaseIdentity ??= publishVerifiedSessionIdentity(sessionIdentity);
        setVerifiedIdentity(sessionIdentity);
      },
    };
    activeSession.current = session;
    const unsubscribe = subscribeToSessionExpiry(() => {
      setExpired(true);
      setError("");
    });
    const restoreFetch = installSessionFetch();
    const latched = isSessionExpired();
    if (!latched) {
      session.publish();
      clearSessionExpiry();
    }
    setExpired(latched);
    setChecking(false);
    setError("");
    // Draft restoration and request protection must be installed before children mount.
    setReady(true);
    return () => {
      activeSession.current = null;
      controller.abort();
      releaseIdentity?.();
      restoreFetch();
      unsubscribe();
    };
  }, [id, workspaceId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (expired) {
      if (!dialog.open) dialog.showModal();
      loginLink.current?.focus();
    } else if (dialog.open) dialog.close();
  }, [expired, ready]);

  async function recheckSession() {
    const session = activeSession.current;
    if (!session || session.pending || session.identity.id !== id || session.identity.workspaceId !== workspaceId) return;
    session.pending = true;
    setChecking(true);
    setError("");
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", signal: session.signal });
      if (session.signal.aborted) return;
      if (!response.ok) {
        setError(response.status === 401 ? "请先在新标签页完成登录。" : "暂时无法验证登录，请重试。");
        return;
      }
      const body = await response.json().catch(() => null) as { user?: Partial<SessionIdentity> } | null;
      if (session.signal.aborted) return;
      if (body?.user?.id !== id || body.user.workspaceId !== workspaceId) {
        setError("请切回原账户和学习空间。当前草稿暂未提交。");
        return;
      }
      session.publish();
      clearSessionExpiry();
      setExpired(false);
    } catch {
      if (!session.signal.aborted) setError("无法连接到服务，请检查网络后重试。");
    } finally {
      session.pending = false;
      if (!session.signal.aborted) setChecking(false);
    }
  }

  if (!ready) {
    return <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-5 text-sm text-text-2" aria-live="polite">
      <span className="size-2 rounded-full bg-accent" aria-hidden="true" />
      正在打开学习空间
    </main>;
  }

  return (
    <OpeningCapabilitiesContext.Provider value={accepted.capabilities}>
      <dialog ref={dialogRef} aria-label="登录已过期" onCancel={event => event.preventDefault()} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl border border-warn/30 bg-surface p-0 text-sm text-text shadow-xl backdrop:bg-ink/30">
        {expired ? <div className="flex flex-wrap items-center gap-3 bg-warn-soft p-5">
          <p className="basis-full">登录已过期，当前学习已暂停。草稿仍保留，请在新标签页登录原账户，再回到此页继续。</p>
          <a ref={loginLink} className="inline-flex min-h-11 items-center rounded-md bg-ink px-3 font-medium text-on-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface" href={currentLoginHref()} target="_blank" rel="noopener noreferrer">重新登录（新标签页）</a>
          <button type="button" className="inline-flex min-h-11 items-center rounded-md border border-warn px-3 font-medium disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface" disabled={checking} onClick={() => void recheckSession()}>{checking ? "正在验证登录…" : "已登录，继续"}</button>
          {error ? <p role="alert" className="basis-full">{error}</p> : null}
        </div> : null}
      </dialog>
      <div className="contents" inert={expired}>
        {!accepted.compatible ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-2 text-xs leading-5 text-text-2" role="status">
            <span>页面版本与服务不一致，部分功能暂不可用。请刷新页面后重试。</span>
            <button type="button" className="min-h-9 px-2 text-accent underline focus-visible:ring-2 focus-visible:ring-focus-ring" onClick={() => window.location.reload()}>刷新页面</button>
          </div>
        ) : null}
        {verifiedIdentity?.id === id && verifiedIdentity.workspaceId === workspaceId ? children : null}
      </div>
    </OpeningCapabilitiesContext.Provider>
  );
}
