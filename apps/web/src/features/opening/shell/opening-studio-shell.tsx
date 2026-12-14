"use client";

import { BookOpen, Minimize2, Moon, MoreHorizontal, Search, Sparkles, Sun } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { ConversationCompanionProvider } from "../assistant/conversation-companion";
import { OpeningCapabilityNotice } from "../capabilities/capabilities-provider";
import { subscribeOpeningPrivacyChange } from "../client/privacy-change";
import { CitationReaderHost } from "../inbox/citation-reader-host";
import { useOpeningLocale } from "../opening-copy";
import { useAppearancePreferences } from "../settings/appearance-preferences";
import { EscapePriority, ShortcutRegistryProvider, useEscapeLayer, useShortcut } from "../v3/input/keyboard-system";
import { SingleSystemStrip } from "../v3/layout/system-strip";
import { TransitionLink } from "../v3/motion/view-transition";
import { MasteryDrawerProvider } from "../v3/ui/mastery-drawer";
import { StatusToastProvider } from "../v3/ui/toast";
import { OpeningAccountMenu } from "./account-menu";
import { ConnectionNotice } from "./connection-notice";
import { OpeningAccountContext } from "./opening-account-context";
import type { OpeningShellBootstrap } from "./opening-shell-v3";
import { DueReviewCountContext, useShellDueReviewCount } from "./review-count";
import { WorkspaceLayoutContext } from "./workspace-layout-context";

const CommandPalette = lazy(() =>
  import("../search/command-palette").then(module => ({ default: module.CommandPalette })),
);

function routeOwnsUnifiedStudioChrome(pathname: string, hasSourceId: boolean): boolean {
  if (pathname === "/opening/today") return true;
  if (pathname === "/opening/practice" && !hasSourceId) return true;
  return false;
}

/**
 * Unified New Frontend Shell (replaces legacy OpeningShellV3):
 * - Frameless warm-paper 44px single topbar (`v19-paper` + `v19-bar-top`), zero legacy sidebar shell.
 * - Routes rendered directly by <PracticeWorkbenchHost> (/opening/today, /opening/practice) own the
 *   sole 44px optical vernier bar and consume account/menu state via OpeningAccountContext (zero nesting).
 * - Secondary routes (/opening/agent, /opening/review, /opening/library/*, /opening/courses/*, /opening/settings*)
 *   render the matching 44px warm-paper topbar with strict 2-page separation (学习台 <-> 助手与资料).
 */
export function OpeningStudioShell({
  children,
  initialBootstrap,
}: {
  children: ReactNode;
  initialBootstrap?: OpeningShellBootstrap;
}) {
  return (
    <ShortcutRegistryProvider>
      <OpeningStudioShellInner initialBootstrap={initialBootstrap}>{children}</OpeningStudioShellInner>
    </ShortcutRegistryProvider>
  );
}

function OpeningStudioShellInner({
  children,
  initialBootstrap,
}: {
  children: ReactNode;
  initialBootstrap?: OpeningShellBootstrap;
}) {
  useEffect(() => subscribeOpeningPrivacyChange(() => undefined), []);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { resolvedTheme, updatePreferences } = useAppearancePreferences();
  const isDarkTheme = resolvedTheme === "dark";
  const { locale, copy } = useOpeningLocale();

  const userLabel = initialBootstrap?.userLabel ?? "";
  const dueCount = useShellDueReviewCount(pathname, initialBootstrap?.dueCount);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const toggleFocus = useCallback(() => setFocusMode(v => !v), []);

  const ownsStudioChrome = routeOwnsUnifiedStudioChrome(pathname, Boolean(searchParams.get("sourceId")));

  const openAccountMenu = useCallback(() => setAccountOpen(true), []);
  const handleAccountOpenChange = useCallback((next: boolean) => {
    setAccountOpen(next);
    if (!next) setLogoutError("");
  }, []);

  useEffect(() => {
    setLogoutError("");
  }, [pathname]);

  useShortcut({
    id: "studio-shell-command-palette",
    combo: "mod+k",
    scope: "global",
    allowInInput: true,
    enabled: !ownsStudioChrome && !paletteOpen,
    handler: () => {
      if (document.querySelector('dialog[open],[role="dialog"][data-state="open"],[role="dialog"][aria-modal="true"]')) return;
      setPaletteOpen(true);
    },
  });

  useEscapeLayer(EscapePriority.WORKBENCH_OR_FOCUS_MODE, focusMode && !paletteOpen, () => {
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
          if (!response.ok) {
            if (!current.signal.aborted) setPendingCount(null);
            return;
          }
          const body = (await response.json()) as { total?: number };
          if (!current.signal.aborted) setPendingCount(typeof body.total === "number" ? body.total : null);
        })
        .catch(() => {
          if (!current.signal.aborted) setPendingCount(null);
        });
    };
    let active = true;
    queueMicrotask(() => {
      if (active) refresh();
    });
    window.addEventListener("opening:reviews-changed", refresh);
    return () => {
      active = false;
      controller?.abort();
      window.removeEventListener("opening:reviews-changed", refresh);
    };
  }, [pathname]);

  async function logout() {
    if (logoutPending) return;
    setLogoutPending(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) {
        setLogoutError(copy.shell.logoutFailed);
        return;
      }
      setAccountOpen(false);
      router.replace("/login");
      router.refresh();
    } catch {
      setLogoutError(copy.shell.logoutFailed);
    } finally {
      setLogoutPending(false);
    }
  }

  const isAgentRoute = pathname.startsWith("/opening/agent") || pathname.startsWith("/opening/assistant");
  const isReviewRoute = pathname.startsWith("/opening/review");
  const isLibraryRoute = pathname.startsWith("/opening/library") || pathname.startsWith("/opening/courses");

  return (
    <ConversationCompanionProvider>
      <StatusToastProvider>
        <DueReviewCountContext.Provider value={dueCount}>
          <WorkspaceLayoutContext.Provider
            value={{ focusMode, setFocusMode, toggleFocusMode: toggleFocus, workbenchOpen, setWorkbenchOpen }}
          >
            <OpeningAccountContext.Provider value={{ userLabel, dueCount, pendingCount, openAccountMenu }}>
              <MasteryDrawerProvider onOpenChange={() => undefined}>
              {ownsStudioChrome ? (
                children
              ) : (
                <div
                  data-app-shell=""
                  data-stage-version="v20"
                  data-testid="opening-studio-frame"
                  data-focus={focusMode ? "true" : "false"}
                  className="v19-paper relative flex h-[var(--vvh,100dvh)] flex-col overflow-hidden text-text"
                >
                  {!focusMode ? (
                    <header
                      data-shell-navigation="desktop"
                      aria-label={locale === "en" ? "Study space navigation" : "学习空间导航"}
                      className="v19-bar-top z-30 shrink-0"
                    >
                      <div className="mx-auto flex h-[44px] max-w-[1260px] items-center justify-between gap-2 px-3 sm:px-6">
                        <nav aria-label={locale === "en" ? "Main view switcher" : "主视图切换"} className="flex min-w-0 items-center gap-1 sm:gap-2">
                          <TransitionLink
                            href="/opening/today"
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine md:min-h-8"
                          >
                            <BookOpen size={14} aria-hidden="true" />
                            <span>{locale === "en" ? "Study" : "专注学习"}</span>
                          </TransitionLink>
                          <TransitionLink
                            href="/opening/agent"
                            aria-current={isAgentRoute ? "page" : undefined}
                            className={`inline-flex min-h-11 items-center gap-1.5 rounded-pill px-2.5 text-cap transition-colors md:min-h-8 ${
                              isAgentRoute
                                ? "bg-studio-pine-soft font-semibold text-studio-pine"
                                : "font-medium text-text-2 hover:bg-studio-well hover:text-text"
                            }`}
                          >
                            <Sparkles size={14} aria-hidden="true" />
                            <span>{locale === "en" ? "Assistant" : "整理助手"}</span>
                          </TransitionLink>
                          <TransitionLink
                            href="/opening/review"
                            aria-current={isReviewRoute ? "page" : undefined}
                            className={`hidden min-h-8 items-center gap-1 rounded-pill px-2.5 text-cap transition-colors sm:inline-flex ${
                              isReviewRoute
                                ? "bg-studio-pine-soft font-semibold text-studio-pine"
                                : "text-text-2 hover:bg-studio-well hover:text-text"
                            }`}
                          >
                            <span>{locale === "en" ? "Review" : "复习"}</span>
                            {typeof dueCount === "number" && dueCount > 0 ? (
                              <span className="font-mono text-micro tabular-nums text-studio-pine">{dueCount}</span>
                            ) : null}
                          </TransitionLink>
                          <TransitionLink
                            href="/opening/library"
                            aria-current={isLibraryRoute ? "page" : undefined}
                            className={`hidden min-h-8 items-center rounded-pill px-2.5 text-cap transition-colors md:inline-flex ${
                              isLibraryRoute
                                ? "bg-studio-pine-soft font-semibold text-studio-pine"
                                : "text-text-2 hover:bg-studio-well hover:text-text"
                            }`}
                          >
                            {locale === "en" ? "Library" : "资料库"}
                          </TransitionLink>
                        </nav>

                        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                          <button
                            type="button"
                            aria-label={locale === "en" ? "Open global search" : "打开全局搜索"}
                            onClick={() => setPaletteOpen(true)}
                            className="inline-flex size-11 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text md:size-9"
                          >
                            <Search size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={isDarkTheme ? (locale === "en" ? "Switch to light mode" : "切换为浅色模式") : (locale === "en" ? "Switch to dark mode" : "切换为深色模式")}
                            onClick={() => updatePreferences({ theme: isDarkTheme ? "light" : "dark" })}
                            className="inline-flex size-11 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text md:size-9"
                          >
                            {isDarkTheme ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
                          </button>
                          <button
                            type="button"
                            data-testid="studio-account-menu-btn"
                            aria-label={copy.accountMenu.more}
                            aria-haspopup="dialog"
                            aria-expanded={accountOpen}
                            onClick={openAccountMenu}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text md:min-h-8"
                          >
                            {userLabel ? <span className="hidden max-w-[120px] truncate sm:inline">{userLabel}</span> : null}
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </header>
                  ) : (
                    <div className="fixed right-3 top-2 z-40 flex items-center gap-1 rounded-pill border border-line-hair bg-studio-float/95 p-1 backdrop-blur-md">
                      <button
                        type="button"
                        onClick={toggleFocus}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-pill px-3 text-cap font-medium text-text hover:bg-studio-well"
                      >
                        <Minimize2 size={14} aria-hidden="true" />
                        <span>{copy.shell.exitFocus}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={copy.accountMenu.more}
                        aria-haspopup="dialog"
                        aria-expanded={accountOpen}
                        onClick={openAccountMenu}
                        className="inline-flex size-9 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text"
                      >
                        <MoreHorizontal size={16} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="mx-auto w-full max-w-[1260px] px-4 sm:px-6">
                    <SingleSystemStrip alertMessage={logoutError || undefined} onDismissAlert={() => setLogoutError("")} />
                    <ConnectionNotice />
                    <OpeningCapabilityNotice />
                  </div>

                  <main
                    id="main-content"
                    tabIndex={-1}
                    data-scroll-root
                    className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain focus:outline-none"
                  >
                    <div className="mx-auto w-full max-w-[1260px] flex-1 px-4 py-6 sm:px-6">{children}</div>
                  </main>
                </div>
              )}

              <OpeningAccountMenu
                drawerOnly
                userLabel={userLabel}
                pendingCount={pendingCount}
                focusMode={focusMode}
                onToggleFocus={toggleFocus}
                onLogout={() => void logout()}
                logoutPending={logoutPending}
                logoutError={logoutError}
                pathname={pathname}
                open={accountOpen}
                onOpenChange={handleAccountOpenChange}
              />

              {!ownsStudioChrome && paletteOpen ? (
                <Suspense fallback={null}>
                  <CommandPalette open={paletteOpen} onOpen={() => setPaletteOpen(true)} onClose={() => setPaletteOpen(false)} />
                </Suspense>
              ) : null}

              <CitationReaderHost />
              </MasteryDrawerProvider>
            </OpeningAccountContext.Provider>
          </WorkspaceLayoutContext.Provider>
        </DueReviewCountContext.Provider>
      </StatusToastProvider>
    </ConversationCompanionProvider>
  );
}
