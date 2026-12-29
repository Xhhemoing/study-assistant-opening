"use client";

import { BookOpen, PanelLeft, PencilLine } from "lucide-react";
import { useId } from "react";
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
  const menuId = useId();
  const menu = en ? "Desk menu" : "书桌目录";
  const desk = (authenticated ? "/opening/practice?import=1" : "/try?import=1") + (en ? "&lang=en" : "");
  const nav = { pathname: "/try", locale, pendingCount: null, dueCount: null, guest: true,
    linkedAgentHref: "/opening/agent", activeContext: {} };
  const auth = { locale, returnTo };
  return (
    <header aria-label={en ? "Study space navigation" : "学习空间导航"} data-testid="public-top-bar"
      className="v19-bar-top relative z-30">
      <div className="mx-auto flex min-h-14 max-w-[1280px] items-center justify-between gap-1 px-2 sm:px-6">
        <div className="flex items-center gap-1 sm:gap-4">
          <button type="button" popoverTarget={menuId} aria-label={menu}
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-ctl text-sm text-studio-pine hover:bg-studio-well">
            <PanelLeft size={19} aria-hidden />
            <span className="hidden sm:inline">{menu}</span>
          </button>
          <div id={menuId} popover="auto"
            className="fixed inset-auto left-[max(0.75rem,calc(50%_-_38.5rem))] top-14 m-0 max-h-[calc(100dvh-5rem)] w-56 overflow-y-auto rounded-card border border-line bg-studio-panel p-2 text-text shadow-card">
            <TransitionLink href={desk}
              className="mb-2 flex min-h-11 items-center gap-3 border-b border-line px-3 pb-2 text-sm font-medium text-studio-pine">
              <PencilLine size={16} aria-hidden />{en ? "Practice from a handout" : "讲义练习"}
            </TransitionLink>
            <div className="hidden md:block">
              <StudioNavigation {...nav} label={en ? "Main menu" : "主导航菜单"} />
            </div>
            <div className="md:hidden">
              <StudioNavigation {...nav} label={en ? "Mobile menu" : "移动导航"} mobile />
            </div>
          </div>
          <TransitionLink href={desk}
            className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap font-serif text-lg font-semibold text-studio-pine md:text-xl">
            <BookOpen size={22} className="hidden sm:block" aria-hidden />
            {en ? "My desk" : "我的书桌"}
          </TransitionLink>
        </div>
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
    </header>
  );
}
