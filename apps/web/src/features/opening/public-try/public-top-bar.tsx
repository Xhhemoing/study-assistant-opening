"use client";

import { ThemeToggleButton } from "../shell/theme-toggle-button";
import { TransitionLink } from "../v3/motion/view-transition";
import type { TryLocale } from "./challenges";

export type PublicTryMenuTabId = "today" | "explore" | "review" | "library" | "agent";

export function publicTryMainMenuItems(locale: TryLocale = "zh"): ReadonlyArray<{
  id: PublicTryMenuTabId;
  href: string;
  label: string;
}> {
  const isEn = locale === "en";
  const langSuffix = isEn ? "&lang=en" : "";
  return [
    { id: "today", href: `/try?studio=1&tab=today${langSuffix}`, label: isEn ? "Today" : "今日" },
    { id: "explore", href: `/try?studio=1&tab=explore${langSuffix}`, label: isEn ? "Courses" : "课程" },
    { id: "review", href: `/try?studio=1&tab=review${langSuffix}`, label: isEn ? "Review" : "复习" },
    { id: "library", href: `/try?studio=1&tab=library${langSuffix}`, label: isEn ? "Library" : "资料库" },
    { id: "agent", href: `/try?studio=1&tab=agent${langSuffix}`, label: isEn ? "Assistant" : "AI 助手" },
  ];
}

export function PublicTopBar({
  entry,
  locale = "zh",
  showStudioLink = true,
  authenticated = false,
}: {
  entry: "/login" | "/register";
  locale?: TryLocale;
  showStudioLink?: boolean;
  authenticated?: boolean;
}) {
  const isEn = locale === "en";
  const loginHref = isEn ? "/login?lang=en" : "/login";
  const entryHref = isEn ? `${entry}?lang=en` : entry;
  const menuItems = showStudioLink && !authenticated ? publicTryMainMenuItems(locale) : [];

  return (
    <header
      aria-label={isEn ? "Public workspace navigation" : "公开体验导航"}
      data-testid="public-top-bar"
      className="v19-bar-top sticky top-0 z-30 reduced-transparency:bg-surface reduced-transparency:backdrop-blur-none"
    >
      <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between gap-2 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <TransitionLink
            href={isEn ? "/try?lang=en" : "/try"}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-pill pr-2 text-cap font-semibold text-text focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8"
          >
            <span
              className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]"
              aria-hidden="true"
            >
              AI
            </span>
            <span>AIstudy</span>
          </TransitionLink>

          {menuItems.length > 0 ? (
            <nav
              aria-label={isEn ? "Main workspace menu" : "主导航菜单"}
              data-testid="public-top-bar-menu"
              className="hidden min-w-0 items-center gap-1 md:flex"
            >
              {menuItems.map(item => (
                <TransitionLink
                  key={item.id}
                  href={item.href}
                  data-testid={`public-menu-${item.id}`}
                  className="inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {item.label}
                </TransitionLink>
              ))}
            </nav>
          ) : (
            <span className="hidden truncate text-xs text-text-2 md:inline">
              {isEn
                ? "AI Study Workspace · Courses, Notes, Spaced Review & Step Verification"
                : "通用 AI 学习空间 · 自建课程 · 资料精读 · 间隔复习 · 闭卷验算"}
            </span>
          )}
        </div>

        <nav
          aria-label={isEn ? "Account and demo actions" : "体验与账户入口"}
          className="flex shrink-0 items-center gap-1 sm:gap-1.5"
        >
          {authenticated ? (
            <>
              <TransitionLink
                href="/opening/practice"
                className="inline-flex min-h-11 items-center rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text md:min-h-8"
              >
                {isEn ? "Practice Lab" : "闭卷演武台"}
              </TransitionLink>
              <ThemeToggleButton locale={isEn ? "en" : "zh"} />
              <TransitionLink
                href="/opening/today"
                className="keycap-ink inline-flex min-h-11 items-center justify-center rounded-pill px-3.5 text-cap font-medium text-on-ink transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8"
              >
                {isEn ? "Back to Workspace" : "返回学习空间"}
              </TransitionLink>
            </>
          ) : (
            <>
              {entry !== "/login" ? (
                <TransitionLink
                  href={loginHref}
                  className="inline-flex min-h-11 items-center rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text md:min-h-8"
                >
                  {isEn ? "Sign in" : "登录"}
                </TransitionLink>
              ) : null}
              <ThemeToggleButton locale={isEn ? "en" : "zh"} />
              <TransitionLink
                href={entryHref}
                className="keycap-ink inline-flex min-h-11 items-center justify-center rounded-pill px-3.5 text-cap font-medium text-on-ink transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-8"
              >
                {entry === "/register"
                  ? isEn
                    ? "Start Free"
                    : "注册 / 自建课程"
                  : isEn
                    ? "Sign in"
                    : "登录学习空间"}
              </TransitionLink>
            </>
          )}
        </nav>
      </div>

      {menuItems.length > 0 ? (
        <nav
          aria-label={isEn ? "Main workspace menu (mobile)" : "主导航菜单（移动端）"}
          data-testid="public-top-bar-menu-mobile"
          className="grid grid-cols-5 gap-1 border-t border-line-hair px-2 md:hidden"
        >
          {menuItems.map(item => (
            <TransitionLink
              key={item.id}
              href={item.href}
              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-ctl px-1 text-xs font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <span className="truncate">{item.label}</span>
            </TransitionLink>
          ))}
        </nav>
      ) : null}
    </header>
  );
}
