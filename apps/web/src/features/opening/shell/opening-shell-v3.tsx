"use client";

import { Minimize2, Sparkles } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CommandPalette } from "../search/command-palette";
import { AssistantDrawer } from "../assistant/assistant-drawer";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import { ConversationCompanionProvider } from "../assistant/conversation-companion";
import { OpeningCapabilityNotice, useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { CitationReaderHost } from "../inbox/citation-reader-host";
import { GlobalIntakeProvider } from "../inbox/global-intake-provider";
import { AppShell, type ShellNav } from "../v3/shell/app-shell";
import { FEATURES, type Feature } from "../v3/shell/features";
import { navigationIsActive, openingNavigation } from "./navigation";
import { StatusToastProvider } from "../v3/ui/toast";
import { OpeningAccountMenu } from "./account-menu";
import { ConnectionNotice } from "./connection-notice";
import { useRecentConversations } from "./recent-conversations";
import { useDueReviewCount } from "./review-count";
import { NavigationShortcutsHint } from "./navigation-shortcuts-hint";
import { WorkspaceLayoutContext } from "./workspace-layout-context";

const navigationFeature = (href: string, label: string, placement: "core" | "tool"): Feature => ({
  ...FEATURES.find(item => item.route === href)!, label, placement,
});

/**
 * 生产壳层（UI v3）：v3 AppShell 负责导航、外观层与页面过渡；这里只接业务数据与全局能力：
 * 复习计数、账户（专注 / 退出）、命令面板（⌘K）、学习助手抽屉（⌘J，右侧打开）、引用阅读器、连接/能力提示。
 * 专注由用户主动进入（账户菜单），不再进入学习页时自动隐藏导航。
 */
export function OpeningShellV3({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const [userLabel, setUserLabel] = useState("");
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const { recent, unavailable: recentUnavailable } = useRecentConversations(pathname);
  const dueCount = useDueReviewCount(pathname);
  const { studySessionV2 } = useOpeningCapabilities();
  const navigation = openingNavigation({ studySessionV2 });
  const shellNav: ShellNav = {
    label: "学习工作台导航",
    mobileLabel: "学习工作台导航（移动端）",
    core: navigation.filter(item => item.group === "core").map(item => navigationFeature(item.href, item.label, "core")),
    tools: navigation.filter(item => item.group === "tools").map(item => navigationFeature(item.href, item.label, "tool")),
    system: [],
    isActive: (item, path) => navigationIsActive(item.route, path, search, { studySessionV2 }),
  };
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const toggleFocus = useCallback(() => setFocusMode(value => !value), []);

  useEffect(() => {
    if (!focusMode) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open],[role="dialog"][data-state="open"]')) return;
      setFocusMode(false);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [focusMode]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const body = await response.json() as { user?: { displayName?: string } };
        if (!controller.signal.aborted && typeof body.user?.displayName === "string") setUserLabel(body.user.displayName);
      }).catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      fetch("/api/opening/reviews?limit=1", { cache: "no-store", signal: current.signal })
        .then(async response => {
          if (!response.ok) { if (!current.signal.aborted) setPendingCount(null); return; }
          const body = await response.json() as { total?: number };
          if (!current.signal.aborted) setPendingCount(typeof body.total === "number" ? body.total : null);
        }).catch(() => { if (!current.signal.aborted) setPendingCount(null); });
    };
    refresh();
    window.addEventListener("opening:reviews-changed", refresh);
    return () => { controller?.abort(); window.removeEventListener("opening:reviews-changed", refresh); };
  }, [pathname]);

  async function logout() {
    if (logoutPending) return;
    setLogoutPending(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) { setLogoutError("退出失败，请重试。"); return; }
      router.replace("/login");
      router.refresh();
    } catch { setLogoutError("网络连接异常，请重试退出。"); }
    finally { setLogoutPending(false); }
  }

  const accountMenu = <OpeningAccountMenu pathname={pathname} search={search} recent={recent} recentUnavailable={recentUnavailable} userLabel={userLabel} pendingCount={pendingCount} focusMode={focusMode} onToggleFocus={toggleFocus} onLogout={logout} logoutPending={logoutPending} />;
  const recentThreads = useMemo(
    () => recent.map(thread => ({
      id: thread.id,
      title: thread.title,
      href: `/opening/agent?conversation=${encodeURIComponent(thread.id)}`,
    })),
    [recent],
  );
  const agentTrigger = (
    <button
      type="button"
      onClick={() => openAssistantDrawer()}
      aria-label="打开伴学 Agent"
      title="打开伴学 Agent (Ctrl / ⌘ J)"
      className="group relative flex min-h-(--control-h) w-full items-center rounded-ctl border border-accent/25 bg-accent-soft/65 text-text backdrop-blur-md shadow-[inset_0_1px_0_var(--specular-top),0_4px_14px_-6px_var(--color-accent-soft)] transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-spring hover:-translate-y-px hover:border-accent/45 hover:bg-accent-soft/90 hover:shadow-[inset_0_1px_0_var(--specular-top),0_8px_20px_-8px_var(--color-accent)] active:translate-y-0 active:scale-[0.975] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100 in-data-[compact=true]:justify-center in-data-[compact=true]:px-0"
    >
      <span className="grid w-9 shrink-0 justify-items-center pl-0.5 in-data-[compact=true]:w-full in-data-[compact=true]:gap-0.5 in-data-[compact=true]:py-1.5 in-data-[compact=true]:pl-0">
        <Sparkles size={16} aria-hidden="true" className="text-accent transition-transform duration-300 ease-spring group-hover:rotate-12 group-hover:scale-110 motion-reduce:transition-none motion-reduce:group-hover:transform-none" />
        <span aria-hidden="true" className="hidden text-cap font-medium text-accent in-data-[compact=true]:block">Agent</span>
      </span>
      <span className="flex-1 whitespace-nowrap text-left text-ui font-medium text-text in-data-[compact=true]:sr-only">伴学 Agent</span>
      <kbd aria-hidden="true" className="kbd-cap mr-2 in-data-[compact=true]:hidden">⌘J</kbd>
    </button>
  );

  return (
    <ConversationCompanionProvider><WorkspaceLayoutContext.Provider value={{ focusMode, setFocusMode, toggleFocusMode: toggleFocus }}><StatusToastProvider><GlobalIntakeProvider>
      <AppShell
        counts={{ ...(dueCount ? { review: dueCount } : {}), ...(pendingCount ? { today: pendingCount } : {}) }}
        recent={recentThreads}
        navExtra={agentTrigger}
        hideNav={focusMode}
        nav={shellNav}
        onOpenSearch={openPalette}
        mobileTrailing={accountMenu}
        account={<div className="glass mx-0.5 flex items-center justify-between gap-2 rounded-ctl px-2.5 py-1.5 transition-[border-color,background-color,box-shadow,transform] duration-200 ease-out-strong hover:border-line-strong in-data-[compact=true]:justify-center in-data-[compact=true]:border-transparent in-data-[compact=true]:bg-transparent in-data-[compact=true]:p-0 in-data-[compact=true]:shadow-none in-data-[compact=true]:backdrop-blur-none">
          <div className="flex min-w-0 items-center gap-2 in-data-[compact=true]:sr-only">
            <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent ring-1 ring-inset ring-accent/25">
              {Array.from((userLabel || "学").trim())[0] ?? "学"}
            </span>
            <span className="truncate text-meta font-medium text-text">{userLabel || "学习工作台"}</span>
          </div>
          {accountMenu}
        </div>}
        mobileMenuExtra={accountMenu}
        banner={<>
          {logoutError ? <div className="mx-3 mt-2 rounded-pill bg-danger-soft px-4 py-2 text-meta text-danger" role="alert">{logoutError}</div> : null}
          <NavigationShortcutsHint />
          <ConnectionNotice />
          <OpeningCapabilityNotice />
        </>}>
        {children}
      </AppShell>
      {focusMode ? <div className="fixed right-3 top-2 z-40 flex items-center gap-1 rounded-pill glass p-1">
        <button type="button" onClick={toggleFocus} className="inline-flex h-(--control-h-sm) items-center gap-1.5 rounded-pill px-3 text-meta font-medium text-text hover:bg-text/5"><Minimize2 size={14} aria-hidden="true" />退出专注</button>
        {accountMenu}
      </div> : null}
      <CommandPalette onClose={closePalette} onOpen={openPalette} open={paletteOpen} />
      <Suspense fallback={null}><AssistantDrawer /></Suspense>
      <CitationReaderHost />
    </GlobalIntakeProvider></StatusToastProvider></WorkspaceLayoutContext.Provider></ConversationCompanionProvider>
  );
}
