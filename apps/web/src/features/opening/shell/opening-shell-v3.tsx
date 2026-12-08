"use client";

import { MessageSquarePlus, Minimize2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { AssistantDrawer } from "../assistant/assistant-drawer";
import { ConversationCompanionProvider } from "../assistant/conversation-companion";
import { OpeningCapabilityNotice, useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { CitationReaderHost } from "../inbox/citation-reader-host";
import { AppShell, type ShellNav } from "../v3/shell/app-shell";
import { shellNavigationFeatures } from "../v3/shell/features";
import { EscapePriority, ShortcutRegistryProvider, useEscapeLayer, useShortcut } from "../v3/input/keyboard-system";
import { SingleSystemStrip } from "../v3/layout/system-strip";
import { MasteryDrawerProvider } from "../v3/ui/mastery-drawer";
import { navigationIsActive } from "./navigation";
import { StatusToastProvider } from "../v3/ui/toast";
import { OpeningAccountMenu } from "./account-menu";
import { ConnectionNotice } from "./connection-notice";
import { PageFeedbackDrawer } from "./page-feedback-drawer";
import { DueReviewCountContext, useShellDueReviewCount } from "./review-count";
import { subscribeOpeningPrivacyChange } from "../client/privacy-change";
import { useOpeningLocale } from "../opening-copy";
import { WorkspaceLayoutContext } from "./workspace-layout-context";

const CommandPalette = lazy(() => import("../search/command-palette").then(module => ({ default: module.CommandPalette })));

export type OpeningShellBootstrap = { userLabel: string; dueCount: number | null };

/**
 * 生产壳层（UI v3）：v3 AppShell 负责导航、外观层与页面过渡；这里只接业务数据与全局能力：
 * 复习计数、账户（专注 / 退出）、命令面板（⌘K）、学习助手抽屉（⌘J，右侧打开）、引用阅读器、连接/能力提示。
 * 专注由用户主动进入（账户菜单），不再进入学习页时自动隐藏导航。
 */
export function OpeningShellV3({ children, initialBootstrap }: { children: ReactNode; initialBootstrap?: OpeningShellBootstrap }) {
  return (
    <ShortcutRegistryProvider>
      <OpeningShellV3Inner initialBootstrap={initialBootstrap}>{children}</OpeningShellV3Inner>
    </ShortcutRegistryProvider>
  );
}

function OpeningShellV3Inner({ children, initialBootstrap }: { children: ReactNode; initialBootstrap?: OpeningShellBootstrap }) {
  useEffect(() => subscribeOpeningPrivacyChange(() => undefined), []);
  const pathname = usePathname();
  const isContinuumStudio = pathname === "/opening/studio" || pathname.startsWith("/opening/studio/");
  const search = useSearchParams().toString();
  const router = useRouter();
  const userLabel = initialBootstrap?.userLabel ?? "";
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [masteryDrawerOpen, setMasteryDrawerOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const dueCount = useShellDueReviewCount(pathname, initialBootstrap?.dueCount);
  const { studySessionV2 } = useOpeningCapabilities();
  const { locale, copy } = useOpeningLocale();
  const navigation = shellNavigationFeatures({ studySessionV2, locale });
  const shellNav: ShellNav = {
    label: copy.nav.desktopLabel,
    mobileLabel: copy.nav.mobileLabel,
    core: navigation.filter(item => item.placement === "core"),
    tools: navigation.filter(item => item.placement === "tool"),
    system: [],
    isActive: (item, path) => navigationIsActive(item.route, path, search, { studySessionV2 }),
  };
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const openFeedback = useCallback(() => setFeedbackOpen(true), []);
  const closeFeedback = useCallback(() => setFeedbackOpen(false), []);
  const toggleFocus = useCallback(() => setFocusMode(value => !value), []);

  useShortcut({
    id: "shell-command-palette",
    combo: "mod+k",
    scope: "global",
    allowInInput: true,
    enabled: !paletteOpen,
    handler: () => {
      if (document.querySelector('dialog[open]:not([data-study-companion]),[role="dialog"][data-state="open"],[role="dialog"][aria-modal="true"]')) return;
      openPalette();
    },
  });

  useEscapeLayer(EscapePriority.WORKBENCH_OR_FOCUS_MODE, focusMode && !paletteOpen && !feedbackOpen, () => {
    if (document.querySelector('dialog[open],[role="dialog"][data-state="open"],[role="dialog"][aria-modal="true"]')) return false;
    setFocusMode(false);
  });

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
    // An effect replay can dispose this subscription before any request is needed.
    let active = true;
    queueMicrotask(() => { if (active) refresh(); });
    window.addEventListener("opening:reviews-changed", refresh);
    return () => { active = false; controller?.abort(); window.removeEventListener("opening:reviews-changed", refresh); };
  }, [pathname]);

  const [accountOpen, setAccountOpen] = useState(false);
  const handleAccountOpenChange = useCallback((next: boolean) => {
    setAccountOpen(next);
    if (!next) setLogoutError("");
  }, []);
  useEffect(() => {
    setLogoutError("");
  }, [pathname]);

  async function logout() {
    if (logoutPending) return;
    setLogoutPending(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) { setLogoutError(copy.shell.logoutFailed); return; }
      router.replace("/login");
      router.refresh();
    } catch { setLogoutError(copy.shell.logoutNetworkError); }
    finally { setLogoutPending(false); }
  }

  const accountMenu = <OpeningAccountMenu pathname={pathname} userLabel={userLabel} pendingCount={pendingCount} focusMode={focusMode} onToggleFocus={toggleFocus} onLogout={logout} logoutPending={logoutPending} open={accountOpen} onOpenChange={handleAccountOpenChange} triggerOnly />;
  const feedbackLabel = locale === "en" ? "Page feedback" : "反馈此页";
  const desktopFeedbackButton = (
    <button
      type="button"
      onClick={openFeedback}
      aria-label={feedbackLabel}
      aria-haspopup="dialog"
      aria-expanded={feedbackOpen}
      title={feedbackLabel}
      className="inline-flex min-h-(--control-h-sm) w-full items-center gap-2 rounded-pill px-2.5 text-meta text-text-3 transition-colors duration-(--duration-micro) hover:bg-text/6 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring in-data-[compact=true]:size-(--control-h-sm) in-data-[compact=true]:w-auto in-data-[compact=true]:justify-center in-data-[compact=true]:px-0 motion-reduce:transition-none"
    >
      <MessageSquarePlus size={15} aria-hidden="true" className="shrink-0" />
      <span className="truncate in-data-[compact=true]:sr-only">{feedbackLabel}</span>
    </button>
  );
  const mobileFeedbackButton = (
    <button
      type="button"
      onClick={openFeedback}
      aria-label={feedbackLabel}
      aria-haspopup="dialog"
      aria-expanded={feedbackOpen}
      title={feedbackLabel}
      className="inline-grid size-(--control-h-sm) shrink-0 place-items-center rounded-pill text-text-2 transition-colors duration-(--duration-micro) hover:bg-text/6 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
    >
      <MessageSquarePlus size={17} aria-hidden="true" />
    </button>
  );

  return (
    <ConversationCompanionProvider><WorkspaceLayoutContext.Provider value={{ focusMode, setFocusMode, toggleFocusMode: toggleFocus, workbenchOpen, setWorkbenchOpen }}><MasteryDrawerProvider onOpenChange={setMasteryDrawerOpen}><StatusToastProvider>
      <AppShell
        counts={{ ...(dueCount ? { review: dueCount } : {}), ...(pendingCount ? { today: pendingCount } : {}) }}
        recent={[]}
        hideNav={focusMode || isContinuumStudio}
        forceCompactNav={workbenchOpen}
        mainInert={masteryDrawerOpen}
        nav={shellNav}
        onOpenSearch={openPalette}
        mobileTrailing={<div className="flex items-center gap-0.5">{mobileFeedbackButton}{accountMenu}</div>}
        account={<div className="flex flex-col gap-1 border-t border-line/60 px-1.5 pb-1 pt-2 in-data-[compact=true]:items-center">
          {desktopFeedbackButton}
          <div className="flex items-center gap-2">
            {accountMenu}
            <span className="truncate text-meta text-text-2 in-data-[compact=true]:sr-only">{userLabel}</span>
          </div>
        </div>}
        mobileMenuExtra={accountMenu}
        banner={<>
          <SingleSystemStrip alertMessage={logoutError || undefined} onDismissAlert={() => setLogoutError("")} />
          <ConnectionNotice />
          <OpeningCapabilityNotice />
        </>}>
        <DueReviewCountContext.Provider value={dueCount}>{children}</DueReviewCountContext.Provider>
      </AppShell>
      {focusMode && !isContinuumStudio ? <div className="fixed right-3 top-2 z-40 flex items-center gap-1 rounded-pill glass p-1">
        <button type="button" onClick={toggleFocus} className="inline-flex h-(--control-h-sm) items-center gap-1.5 rounded-pill px-3 text-meta font-medium text-text hover:bg-text/5"><Minimize2 size={14} aria-hidden="true" />{copy.shell.exitFocus}</button>
        {accountMenu}
      </div> : null}
      <OpeningAccountMenu pathname={pathname} userLabel={userLabel} pendingCount={pendingCount} focusMode={focusMode} onToggleFocus={toggleFocus} onLogout={logout} logoutPending={logoutPending} logoutError={logoutError} open={accountOpen} onOpenChange={handleAccountOpenChange} drawerOnly />
      {paletteOpen ? <Suspense fallback={null}>
        <CommandPalette onClose={closePalette} onOpen={openPalette} open />
      </Suspense> : null}
      <PageFeedbackDrawer open={feedbackOpen} onClose={closeFeedback} pathname={pathname} locale={locale} />
      <Suspense fallback={null}><AssistantDrawer /></Suspense>
      <CitationReaderHost />
    </StatusToastProvider></MasteryDrawerProvider></WorkspaceLayoutContext.Provider></ConversationCompanionProvider>
  );
}
