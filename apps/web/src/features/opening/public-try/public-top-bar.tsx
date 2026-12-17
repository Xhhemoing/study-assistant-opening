"use client";

import { ThemeToggleButton } from "../shell/theme-toggle-button";
import { TransitionLink } from "../v3/motion/view-transition";
import type { TryLocale } from "./challenges";

export function PublicTopBar({
  entry,
  locale = "zh",
  showStudioLink = true,
}: {
  entry: "/login" | "/register";
  locale?: TryLocale;
  showStudioLink?: boolean;
}) {
  const isEn = locale === "en";
  const loginHref = isEn ? "/login?lang=en" : "/login";
  const entryHref = isEn ? `${entry}?lang=en` : entry;
  const studioHref = isEn ? "/try?studio=1&lang=en" : "/try?studio=1";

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
          <span className="hidden truncate text-xs text-text-2 md:inline">
            {isEn
              ? "AI Study Workspace · Courses, Notes, Spaced Review & Step Verification"
              : "通用 AI 学习空间 · 自建课程 · 资料精读 · 间隔复习 · 闭卷验算"}
          </span>
        </div>

        <nav
          aria-label={isEn ? "Account and demo actions" : "体验与账户入口"}
          className="flex shrink-0 items-center gap-1 sm:gap-1.5"
        >
          {showStudioLink ? (
            <TransitionLink
              href={studioHref}
              className="inline-flex min-h-11 items-center rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text md:min-h-8"
            >
              <span className="sm:hidden">{isEn ? "Studio" : "工作台"}</span>
              <span className="hidden sm:inline">{isEn ? "Interactive Studio" : "完整体验台"}</span>
            </TransitionLink>
          ) : null}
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
        </nav>
      </div>
    </header>
  );
}
