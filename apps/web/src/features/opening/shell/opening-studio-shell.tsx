"use client";

import { ArrowLeft, BookOpen, GraduationCap, Library, Link2, Minimize2, MoreHorizontal, RotateCcw, Search, Sparkles, X, type LucideIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { ConversationCompanionProvider } from "../assistant/conversation-companion";
import { OpeningCapabilityNotice } from "../capabilities/capabilities-provider";
import { subscribeOpeningPrivacyChange } from "../client/privacy-change";
import { CitationReaderHost } from "../inbox/citation-reader-host";
import { useOpeningLocale } from "../opening-copy";
import { EscapePriority, ShortcutRegistryProvider, useEscapeLayer, useShortcut } from "../v3/input/keyboard-system";
import { SingleSystemStrip } from "../v3/layout/system-strip";
import { TransitionLink } from "../v3/motion/view-transition";
import { MasteryDrawerProvider } from "../v3/ui/mastery-drawer";
import { StatusToastProvider } from "../v3/ui/toast";
import { OpeningAccountMenu } from "./account-menu";
import { ConnectionNotice } from "./connection-notice";
import { navigationIsActive, openingNavigation, type OpeningNavigationItem } from "./navigation";
import { OpeningAccountContext } from "./opening-account-context";
import type { OpeningShellBootstrap } from "./opening-shell-v3";
import { DueReviewCountContext, useShellDueReviewCount } from "./review-count";
import { StudioMobileTabBar } from "./studio-mobile-tab-bar";
import { ThemeToggleButton } from "./theme-toggle-button";
import {
  buildOpeningNavHref,
  clearStoredActiveContext,
  extractActiveOpeningContext,
  mergeActiveOpeningContext,
  readStoredActiveContext,
  WorkspaceLayoutContext,
  writeStoredActiveContext,
  type ActiveOpeningContext,
} from "./workspace-layout-context";

const CommandPalette = lazy(() =>
  import("../search/command-palette").then(module => ({ default: module.CommandPalette })),
);

const DESKTOP_NAV_ICONS: Record<OpeningNavigationItem["icon"], LucideIcon> = {
  start: BookOpen,
  courses: GraduationCap,
  review: RotateCcw,
  library: Library,
  assistant: Sparkles,
  sprint: GraduationCap,
  cards: RotateCcw,
  search: Library,
};

function resolveImmersiveReturn(pathname: string, hasSourceId: boolean, locale: "zh" | "en"): { href: string; label: string } | null {
  if (pathname === "/opening/practice" && !hasSourceId) {
    return { href: "/opening/today", label: locale === "en" ? "Today" : "返回今日" };
  }
  const courseStudyMatch = /^\/opening\/courses\/([^/]+)\/study(?:\/|$)/.exec(pathname);
  if (courseStudyMatch?.[1]) {
    return {
      href: `/opening/courses/${courseStudyMatch[1]}`,
      label: locale === "en" ? "Course" : "返回课程",
    };
  }
  return null;
}

/**
 * Unified Global Workspace Shell:
 * - Single consistent 44px topbar on every authenticated `/opening/*` route (zero disappearing navbars or split shells).
 * - Driven by `openingNavigation()` single source of truth: Today · Courses · Review · Library · Assistant.
 * - Desktop shows all 5 primary destinations with `aria-current="page"`; `<768px` mobile pairs a clean topbar with a
 *   5-tab safe-area bottom bar (`StudioMobileTabBar`), automatically hiding the bottom bar on immersive study/lab screens.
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
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const router = useRouter();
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
  const sessionNamespace = getVerifiedSessionNamespace();
  const [activeContextState, setActiveContextState] = useState<{
    namespace: string | null;
    context: ActiveOpeningContext;
  }>(() => ({ namespace: sessionNamespace, context: {} }));
  const activeContext =
    activeContextState.namespace === sessionNamespace ? activeContextState.context : {};
  const toggleFocus = useCallback(() => setFocusMode(v => !v), []);

  const searchParamsKey = searchParams.toString();
  useEffect(() => {
    const routeCtx = extractActiveOpeningContext(pathname, new URLSearchParams(searchParamsKey));
    setActiveContextState(prevState => {
      const sameNamespace = prevState.namespace === sessionNamespace;
      const prev = sameNamespace ? prevState.context : {};
      const base =
        !prev.courseId && !prev.sourceId
          ? sessionNamespace
            ? readStoredActiveContext(sessionNamespace)
            : {}
          : prev;
      const merged = mergeActiveOpeningContext(base, routeCtx);
      if (sessionNamespace && (merged.courseId || merged.sourceId)) {
        writeStoredActiveContext(merged, sessionNamespace);
      }
      if (
        sameNamespace &&
        merged.courseId === prev.courseId &&
        merged.sourceId === prev.sourceId
      ) {
        return prevState;
      }
      return { namespace: sessionNamespace, context: merged };
    });
  }, [pathname, searchParamsKey, sessionNamespace]);

  const clearActiveContext = useCallback(() => {
    clearStoredActiveContext(sessionNamespace);
    setActiveContextState({ namespace: sessionNamespace, context: {} });
  }, [sessionNamespace]);

  const hasSourceId = Boolean(searchParams.get("sourceId"));
  const isPracticeLab = pathname === "/opening/practice" && !hasSourceId;
  const immersiveReturn = resolveImmersiveReturn(pathname, hasSourceId, locale);
  const isImmersive = immersiveReturn !== null;
  const navItems = openingNavigation({ locale });
  const activeNavItem = navItems.find(item => navigationIsActive(item.href, pathname, "", { locale }));
  const onCurrentActiveCourse = Boolean(
    activeContext.courseId &&
      (pathname === `/opening/courses/${activeContext.courseId}` ||
        pathname.startsWith(`/opening/courses/${activeContext.courseId}/`)),
  );
  const onCurrentActiveSource = Boolean(
    activeContext.sourceId &&
      (pathname === `/opening/library/${activeContext.sourceId}` ||
        pathname.startsWith(`/opening/library/${activeContext.sourceId}/`)),
  );
  const showActiveContextBar = Boolean(
    !focusMode &&
      !isPracticeLab &&
      pathname !== "/opening/agent" &&
      ((activeContext.courseId && !onCurrentActiveCourse) || (activeContext.sourceId && !onCurrentActiveSource)),
  );
  const linkedAgentHref = buildOpeningNavHref("/opening/agent", activeContext);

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
    enabled: !isPracticeLab && !paletteOpen,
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
      clearStoredActiveContext(sessionNamespace);
      setActiveContextState({ namespace: sessionNamespace, context: {} });
      setAccountOpen(false);
      router.replace("/login");
      router.refresh();
    } catch {
      setLogoutError(copy.shell.logoutFailed);
    } finally {
      setLogoutPending(false);
    }
  }

  return (
    <ConversationCompanionProvider>
      <StatusToastProvider>
        <DueReviewCountContext.Provider value={dueCount}>
          <WorkspaceLayoutContext.Provider
            value={{
              focusMode,
              setFocusMode,
              toggleFocusMode: toggleFocus,
              workbenchOpen,
              setWorkbenchOpen,
              activeContext,
              clearActiveContext,
            }}
          >
            <OpeningAccountContext.Provider value={{ userLabel, dueCount, pendingCount, openAccountMenu }}>
              <MasteryDrawerProvider onOpenChange={() => undefined}>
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
                      <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between gap-2 px-4 sm:px-6">
                        <div className="flex min-w-0 items-center gap-2">
                          {immersiveReturn ? (
                            <TransitionLink
                              href={immersiveReturn.href}
                              direction="back"
                              className="inline-flex min-h-11 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine md:hidden"
                            >
                              <ArrowLeft size={15} aria-hidden="true" />
                              <span>{immersiveReturn.label}</span>
                            </TransitionLink>
                          ) : (
                            <div className="flex min-w-0 items-center gap-2 md:hidden">
                              <TransitionLink
                                href="/opening/today"
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-pill px-1.5 text-cap font-semibold text-text"
                              >
                                <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">
                                  AI
                                </span>
                                <span>AIstudy</span>
                              </TransitionLink>
                              {activeNavItem ? (
                                <span className="truncate text-cap text-text-2">· {activeNavItem.label}</span>
                              ) : null}
                            </div>
                          )}

                          <TransitionLink
                            href="/opening/today"
                            className="hidden items-center gap-1.5 rounded-pill pr-2 text-cap font-semibold text-text hover:opacity-90 md:inline-flex"
                          >
                            <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">
                              AI
                            </span>
                            <span>AIstudy</span>
                          </TransitionLink>

                          <nav
                            aria-label={copy.nav.desktopLabel}
                            className="hidden min-w-0 items-center gap-1 md:flex"
                          >
                            {navItems.map(item => {
                              const Icon = DESKTOP_NAV_ICONS[item.icon];
                              const active = navigationIsActive(item.href, pathname, "", { locale });
                              const showDue = item.href === "/opening/review" && typeof dueCount === "number" && dueCount > 0;
                              return (
                                <TransitionLink
                                  key={item.href}
                                  href={buildOpeningNavHref(item.href, activeContext)}
                                  data-testid={item.href === "/opening/agent" ? "topbar-agent-link" : undefined}
                                  aria-current={active ? "page" : undefined}
                                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-2.5 text-cap transition-colors ${
                                    active
                                      ? "bg-studio-pine-soft font-semibold text-studio-pine"
                                      : "font-medium text-text-2 hover:bg-studio-well hover:text-text"
                                  }`}
                                >
                                  <Icon size={14} aria-hidden="true" />
                                  <span>{item.label}</span>
                                  {showDue ? (
                                    <span className="font-mono text-micro tabular-nums text-studio-pine">{dueCount}</span>
                                  ) : null}
                                </TransitionLink>
                              );
                            })}
                          </nav>
                        </div>

                        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                          <button
                            type="button"
                            aria-label={locale === "en" ? "Open global search" : "打开全局搜索"}
                            onClick={() => setPaletteOpen(true)}
                            className="inline-flex size-11 items-center justify-center rounded-pill text-text-2 transition-colors hover:bg-studio-well hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:size-9"
                          >
                            <Search size={15} aria-hidden="true" />
                          </button>
                          <ThemeToggleButton locale={locale} />
                          <button
                            type="button"
                            data-testid="studio-account-menu-btn"
                            aria-label={copy.accountMenu.more}
                            aria-haspopup="dialog"
                            aria-expanded={accountOpen}
                            onClick={openAccountMenu}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-8"
                          >
                            {userLabel ? <span className="hidden max-w-[120px] truncate sm:inline">{userLabel}</span> : null}
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </header>
                  ) : (
                    <div className="fixed right-3 top-2 z-40 flex items-center gap-1 rounded-pill border border-line-hair bg-studio-float/95 p-1 backdrop-blur-md reduced-transparency:bg-studio-float reduced-transparency:backdrop-blur-none">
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

                  {showActiveContextBar ? (
                    <div
                      data-testid="active-context-bar"
                      aria-label={locale === "en" ? "Active linked study context" : "当前关联学习上下文"}
                      className="v19-bar-top shrink-0 border-t border-line-hair"
                    >
                      <div className="mx-auto flex min-h-9 max-w-[1040px] flex-wrap items-center justify-between gap-2 px-4 py-1 sm:px-6">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-cap text-text-2">
                          <Link2 size={13} aria-hidden="true" className="shrink-0 text-studio-pine" />
                          <span className="shrink-0 font-medium text-text-2">
                            {locale === "en" ? "Linked:" : "当前关联："}
                          </span>
                          {activeContext.courseId && !onCurrentActiveCourse ? (
                            <TransitionLink
                              href={`/opening/courses/${activeContext.courseId}`}
                              data-testid="active-context-course-link"
                              className="inline-flex min-h-7 items-center rounded-pill bg-studio-pine-soft px-2.5 text-cap font-medium text-studio-pine transition-opacity hover:opacity-85"
                            >
                              {locale === "en" ? "Back to course" : "回到课程"}
                            </TransitionLink>
                          ) : null}
                          {activeContext.sourceId && !onCurrentActiveSource ? (
                            <TransitionLink
                              href={`/opening/library/${activeContext.sourceId}`}
                              data-testid="active-context-source-link"
                              className="inline-flex min-h-7 items-center rounded-pill bg-studio-well px-2.5 text-cap font-medium text-text transition-colors hover:text-studio-pine"
                            >
                              {locale === "en" ? "Back to handout" : "回到讲义"}
                            </TransitionLink>
                          ) : null}
                          <TransitionLink
                            href={linkedAgentHref}
                            data-testid="active-context-agent-link"
                            className="inline-flex min-h-7 items-center gap-1 rounded-pill border border-line-hair px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text"
                          >
                            <Sparkles size={12} aria-hidden="true" />
                            <span>{locale === "en" ? "Ask Assistant" : "带入 AI 助手"}</span>
                          </TransitionLink>
                        </div>
                        <button
                          type="button"
                          data-testid="active-context-clear-btn"
                          aria-label={locale === "en" ? "Clear linked context" : "清除关联"}
                          onClick={clearActiveContext}
                          className="inline-flex size-7 shrink-0 items-center justify-center rounded-pill text-text-3 transition-colors hover:bg-studio-well hover:text-text"
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mx-auto w-full max-w-[1040px] px-4 sm:px-6">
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
                    <div className="flex min-h-full w-full flex-1 flex-col">{children}</div>
                  </main>

                  <StudioMobileTabBar
                    pathname={pathname}
                    locale={locale}
                    mobileLabel={copy.nav.mobileLabel}
                    dueCount={dueCount}
                    activeContext={activeContext}
                    hidden={focusMode || isImmersive}
                  />
                </div>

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

                {paletteOpen ? (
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
