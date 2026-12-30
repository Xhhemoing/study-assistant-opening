"use client";

import { ArrowLeft, BookOpen, ChevronsLeftRight, ChevronsRightLeft, Link2, MessageSquarePlus, Minimize2, MoreHorizontal, Search, Sparkles, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { useActiveStudy } from "../assistant/current-study-context";
import { ConversationCompanionProvider } from "../assistant/conversation-companion";
import { OpeningCapabilityNotice } from "../capabilities/capabilities-provider";
import { subscribeOpeningPrivacyChange } from "../client/privacy-change";
import { CitationReaderHost } from "../inbox/citation-reader-host";
import { useOpeningLocale } from "../opening-copy";
import { EscapePriority, ShortcutRegistryProvider, useEscapeLayer, useShortcut } from "../v3/input/keyboard-system";
import { useLayoutPref } from "../v3/shell/use-layout-pref";
import { SingleSystemStrip } from "../v3/layout/system-strip";
import { TransitionLink } from "../v3/motion/view-transition";
import { MasteryDrawerProvider } from "../v3/ui/mastery-drawer";
import { StatusToastProvider } from "../v3/ui/toast";
import { OpeningAccountMenu } from "./account-menu";
import { navigationIsActive, openingNavigation } from "./navigation";
import { OpeningAccountContext } from "./opening-account-context";
import type { OpeningShellBootstrap } from "./load-shell-bootstrap";
import { PageFeedbackDrawer } from "./page-feedback-drawer";
import { DueReviewCountContext, useShellDueReviewCount } from "./review-count";
import { StudioNavigation } from "./studio-navigation";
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

function resolveImmersiveReturn(pathname: string, isPracticeLab: boolean, locale: "zh" | "en"): { href: string; label: string } | null {
  if (isPracticeLab) {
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
 * - One top bar and the same primary destinations across authenticated routes.
 * - Driven by `openingNavigation()` single source of truth: Today · Courses · Assistant · Library · Review.
 * - Desktop shows all 5 primary destinations with `aria-current="page"`; `<768px` mobile pairs a clean topbar with a
 *   5-tab safe-area bottom bar (`StudioNavigation`), automatically hiding the bottom bar on immersive study/lab screens.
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
  const { locale, copy, setLocale } = useOpeningLocale();
  const requestedLocale = searchParams.get("lang");
  useEffect(() => {
    if (requestedLocale === "en" || requestedLocale === "zh") setLocale(requestedLocale);
  }, [requestedLocale, setLocale]);

  const userLabel = initialBootstrap?.userLabel ?? "";
  const dueCount = useShellDueReviewCount(pathname, initialBootstrap?.dueCount);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [layout, setLayout] = useLayoutPref();
  const compact = layout.nav === "compact";
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const closeFeedback = useCallback(() => setFeedbackOpen(false), []);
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
  const study = useActiveStudy(pathname);
  const studyReturnTo = study?.context.returnTo;
  useEffect(() => {
    const routeCtx = extractActiveOpeningContext(pathname, new URLSearchParams(searchParamsKey), studyReturnTo);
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
      if (sameNamespace && merged === prev) return prevState;
      return { namespace: sessionNamespace, context: merged };
    });
  }, [pathname, searchParamsKey, sessionNamespace, studyReturnTo]);

  const clearActiveContext = useCallback(() => {
    clearStoredActiveContext(sessionNamespace);
    setActiveContextState({ namespace: sessionNamespace, context: {} });
  }, [sessionNamespace]);

  const isPracticeLab = pathname === "/opening/practice" && !searchParams.has("sourceId") && (
    ["math", "cs408"].includes(searchParams.get("discipline") ?? "") || searchParams.has("sync") ||
    ["studio", "closed-book"].includes(searchParams.get("view") ?? "")
  );
  const immersiveReturn = resolveImmersiveReturn(pathname, isPracticeLab, locale);
  const desk = pathname === "/opening/practice" && !searchParams.has("sourceId")
    && !["studio", "warmup", "closed-book"].includes(searchParams.get("view") ?? "")
    && searchParams.get("discipline") !== "cs408" && (searchParams.get("import") === "1" || !isPracticeLab);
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
  const linkedAgentHref = study?.href ?? buildOpeningNavHref("/opening/agent", activeContext);
  useShortcut({
    id: "studio-shell-agent",
    combo: "mod+j",
    scope: "global",
    allowInInput: true,
    enabled: pathname !== "/opening/agent" && !paletteOpen && !accountOpen && !feedbackOpen,
    handler: () => {
      if (document.querySelector('dialog[open]:not([data-study-companion]),[role="dialog"][aria-modal="true"]')) return;
      router.push(linkedAgentHref);
    },
  });

  const navProps = { pathname, locale, dueCount, pendingCount, activeContext, linkedAgentHref };
  const feedbackLabel = locale === "en" ? "Page feedback" : "反馈此页";
  const feedbackButton = (
    <button
      type="button"
      aria-label={feedbackLabel}
      title={feedbackLabel}
      aria-haspopup="dialog"
      aria-expanded={feedbackOpen}
      onClick={() => setFeedbackOpen(true)}
      className="inline-flex size-11 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text"
    >
      <MessageSquarePlus size={16} aria-hidden />
    </button>
  );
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
    enabled: !isPracticeLab && pathname !== "/opening/agent" && !paletteOpen,
    handler: () => {
      if (document.querySelector('dialog[open],[role="dialog"][data-state="open"],[role="dialog"][aria-modal="true"]')) return;
      setPaletteOpen(true);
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
                      className="z-30 shrink-0 border-b border-line bg-surface"
                    >
                      <div className="mx-auto flex min-h-14 max-w-[1360px] items-center justify-between gap-2 px-4 sm:px-6 lg:px-10 md:grid md:min-h-[62px] md:grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-cols-[1fr_auto_1fr]">
                        <div className="flex min-w-0 items-center gap-2 md:contents">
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
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-pill px-1.5 text-cap font-semibold text-studio-pine"
                              >
                                <BookOpen size={21} className="shrink-0 text-studio-pine" aria-hidden />
                                <span className="font-serif text-lg tracking-wide">{locale === "en" ? "AIstudy" : "学页"}</span>
                              </TransitionLink>
                              {activeNavItem ? (
                                <span className="truncate text-cap text-text-2">· {activeNavItem.label}</span>
                              ) : null}
                            </div>
                          )}

                          <div className="hidden items-center gap-1.5 md:flex">
                            <TransitionLink
                              href="/opening/today"
                              className="inline-flex min-h-11 items-center gap-2 font-serif text-[21px] font-bold tracking-[0.04em] text-studio-pine transition-opacity hover:opacity-85"
                            >
                              <BookOpen size={24} className="text-studio-pine" aria-hidden />
                              <span>{locale === "en" ? "AIstudy" : "学页"}</span>
                            </TransitionLink>
                            {!desk && <button
                              type="button"
                              aria-label={locale === "en" ? compact ? "Expand navigation" : "Collapse navigation" : compact ? "展开导航" : "收起导航"}
                              aria-expanded={!compact}
                              onClick={() => setLayout({ nav: compact ? "expanded" : "compact" })}
                              className="inline-flex size-9 items-center justify-center rounded-ctl text-text-3 transition-colors hover:bg-studio-well hover:text-studio-pine"
                            >
                              {compact ? <ChevronsLeftRight size={14} aria-hidden /> : <ChevronsRightLeft size={14} aria-hidden />}
                            </button>}
                          </div>
                          {desk ? <span className="hidden md:block" /> :
                            <StudioNavigation {...navProps} label={copy.nav.desktopLabel} compact={compact} />}
                        </div>

                        <div className="flex shrink-0 items-center justify-self-end gap-1">
                          <button
                            type="button"
                            aria-label={locale === "en" ? "Open global search" : "打开全局搜索"}
                            onClick={() => setPaletteOpen(true)}
                            className="inline-flex size-10 items-center justify-center rounded-ctl text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:size-9"
                          >
                            <Search size={16} aria-hidden="true" />
                          </button>
                          {feedbackButton}
                          <ThemeToggleButton locale={locale} />
                          <button
                            type="button"
                            data-testid="studio-account-menu-btn"
                            aria-label={copy.accountMenu.more}
                            aria-haspopup="dialog"
                            aria-expanded={accountOpen}
                            onClick={openAccountMenu}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-9"
                          >
                            {userLabel ? <span className="hidden max-w-24 truncate xl:inline">{userLabel}</span> : null}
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
                      {feedbackButton}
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
                      className="shrink-0 border-b border-line-hair bg-bg"
                    >
                      <div className="mx-auto flex min-h-9 max-w-[1040px] items-center justify-between gap-2 px-4 py-1 sm:px-6">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-cap text-text-2">
                          <Link2 size={13} aria-hidden="true" className="shrink-0 text-studio-pine" />
                          <span className="shrink-0 font-medium text-text-2 max-sm:sr-only">
                            {locale === "en" ? "Linked:" : "当前关联："}
                          </span>
                          {activeContext.courseId && !onCurrentActiveCourse ? (
                            <TransitionLink
                              href={activeContext.studyHref ?? `/opening/courses/${activeContext.courseId}`}
                              data-testid="active-context-course-link"
                              className="inline-flex min-h-7 items-center rounded-pill bg-studio-pine-soft px-2.5 text-cap font-medium text-studio-pine transition-opacity hover:opacity-85"
                            >
                              {activeContext.studyHref
                                ? (locale === "en" ? "Resume study" : "继续学习")
                                : (locale === "en" ? "Back to course" : "回到课程")}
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

                  {!focusMode && !isImmersive ? (
                    <div
                      data-shell-navigation="mobile"
                      data-testid="studio-mobile-tab-bar"
                      className="shrink-0 border-t border-line bg-surface px-2 pb-[calc(4px+env(safe-area-inset-bottom))] pt-1 md:hidden"
                    >
                      <StudioNavigation {...navProps} label={copy.nav.mobileLabel} mobile />
                    </div>
                  ) : null}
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
                    <CommandPalette open={paletteOpen} key={sessionNamespace + pathname}
                      taskContext={sessionNamespace && !study?.error && !study?.learningAttempt && !searchParams.has("retest") && pathname !== "/opening/agent" && pathname !== "/opening/practice"
                        ? extractActiveOpeningContext(pathname, new URLSearchParams(searchParamsKey), studyReturnTo) : undefined}
                      onOpen={() => setPaletteOpen(true)} onClose={() => setPaletteOpen(false)} />
                  </Suspense>
                ) : null}

                <PageFeedbackDrawer open={feedbackOpen} onClose={closeFeedback} pathname={pathname} locale={locale} />
                <CitationReaderHost />
              </MasteryDrawerProvider>
            </OpeningAccountContext.Provider>
          </WorkspaceLayoutContext.Provider>
        </DueReviewCountContext.Provider>
      </StatusToastProvider>
    </ConversationCompanionProvider>
  );
}
