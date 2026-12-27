"use client";

import { BookOpen } from "lucide-react";
import { buildAuthLocaleHref } from "../../auth/auth-copy";
import { StudioNavigation } from "../shell/studio-navigation";
import { ThemeToggleButton } from "../shell/theme-toggle-button";
import { TransitionLink } from "../v3/motion/view-transition";
import type { TryLocale } from "./challenges";

export function PublicTopBar({ entry, locale = "zh", authenticated = false, returnTo }: {
  entry: "/login" | "/register";
  locale?: TryLocale;
  authenticated?: boolean;
  returnTo?: string;
}) {
  const en = locale === "en";
  const nav = { pathname: "/try", locale, pendingCount: null, dueCount: null, guest: true,
    linkedAgentHref: "/opening/agent", activeContext: {} };
  const auth = { locale, returnTo };
  return (
    <header aria-label={en ? "Study space navigation" : "学习空间导航"} data-testid="public-top-bar"
      className="v19-bar-top relative z-30">
      <div className="mx-auto flex min-h-14 max-w-[1280px] items-center justify-between gap-2 px-3 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr]">
        <TransitionLink href={authenticated ? "/opening/today" : en ? "/try?lang=en" : "/try"}
          className="inline-flex min-h-11 items-center gap-2 justify-self-start font-serif text-lg font-semibold text-text md:text-xl">
          <BookOpen size={23} className="shrink-0 text-studio-pine" aria-hidden />
          {en ? "AIstudy" : "学页"}
        </TransitionLink>
        <StudioNavigation {...nav} label={en ? "Main menu" : "主导航菜单"} />
        <div className="flex items-center gap-1 justify-self-end whitespace-nowrap">
          <ThemeToggleButton locale={locale} />
          {!authenticated && entry === "/register" ? (
            <TransitionLink href={buildAuthLocaleHref("/login", auth)}
              className="inline-flex min-h-11 items-center px-2 text-cap text-text-2 hover:text-text">
              {en ? "Sign in" : "登录"}
            </TransitionLink>
          ) : null}
          <TransitionLink data-testid="try-studio-auth-link"
            href={authenticated ? "/opening/today" : buildAuthLocaleHref(entry, auth)}
            className="keycap-ink inline-flex min-h-11 items-center rounded-pill px-3.5 text-cap font-medium text-on-ink focus-visible:outline-focus-ring md:min-h-9">
            {authenticated ? (en ? "My space" : "学习空间") : entry === "/register" ? (en ? "Register" : "注册") : (en ? "Sign in" : "登录")}
          </TransitionLink>
        </div>
      </div>
      <div className="border-t border-line-hair px-2 md:hidden">
        <StudioNavigation {...nav} label={en ? "Mobile menu" : "移动导航"} mobile />
      </div>
    </header>
  );
}
