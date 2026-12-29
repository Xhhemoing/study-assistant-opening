"use client";

import { BookOpen, GraduationCap, Library, RotateCcw, Sparkles, type LucideIcon } from "lucide-react";
import type { OpeningLocale } from "../opening-copy";
import { TransitionLink } from "../v3/motion/view-transition";
import { navigationIsActive, openingNavigation, type OpeningNavigationItem } from "./navigation";
import { buildOpeningNavHref, type ActiveOpeningContext } from "./workspace-layout-context";

const NAV_ICON_MAP: Record<OpeningNavigationItem["icon"], LucideIcon> = {
  start: BookOpen,
  courses: GraduationCap,
  review: RotateCcw,
  library: Library,
  assistant: Sparkles,
  sprint: GraduationCap,
  cards: RotateCcw,
  search: Library,
};

export function StudioNavigation({
  pathname, locale, label, dueCount, pendingCount, activeContext, linkedAgentHref, guest = false, mobile = false, compact = false, rail = false,
}: {
  pathname: string;
  locale: OpeningLocale;
  label: string;
  dueCount: number | null;
  pendingCount: number | null;
  activeContext: ActiveOpeningContext;
  linkedAgentHref: string;
  guest?: boolean;
  mobile?: boolean;
  compact?: boolean;
  rail?: boolean;
}) {
  const vertical = rail || guest;
  return (
    <nav
      aria-label={label}
      data-testid={rail ? "desk-navigation" : guest ? mobile ? "public-top-bar-menu-mobile" : "public-top-bar-menu" : undefined}
      data-compact={compact}
      className={vertical ? "grid gap-1" : mobile ? "grid grid-cols-5 gap-1" : `hidden grid-cols-5 items-center justify-self-center gap-1 md:grid ${compact ? "w-[280px]" : "w-full max-w-[420px] lg:w-[490px] lg:max-w-none"}`}
    >
      {openingNavigation({ locale }).map(item => {
        const Icon = NAV_ICON_MAP[item.icon];
        const active = !rail && navigationIsActive(item.href, pathname, "", { locale });
        const pending = item.href === "/opening/today";
        const count = pending ? pendingCount : item.href === "/opening/review" ? dueCount : null;
        const countLabel = locale === "en"
          ? pending ? " pending suggestions" : " due for review"
          : pending ? "项待确认建议" : "项待复习";
        return (
          <TransitionLink
            key={item.href}
            href={guest ? item.href + (locale === "en" ? "?lang=en" : "")
              : item.href === "/opening/agent" ? linkedAgentHref : buildOpeningNavHref(item.href, activeContext)}
            data-testid={!mobile && item.href === "/opening/agent" ? "topbar-agent-link" : undefined}
            aria-current={active ? "page" : undefined}
            title={compact ? item.label : undefined}
            className={`flex items-center transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-focus-ring ${
              vertical ? "min-h-11 gap-3 rounded-ctl px-3 text-sm" : mobile
                ? "min-h-12 justify-center flex-col gap-0.5 rounded-[12px] text-[11px]"
                : "min-h-[38px] justify-center gap-1.5 whitespace-nowrap rounded-[12px] px-3 text-ui"
            } ${
              active
                ? "bg-studio-pine-soft font-semibold text-studio-pine"
                : "font-medium text-text-2 hover:bg-studio-well hover:text-studio-pine"
            }`}
          >
            <span className="inline-flex shrink-0 items-center justify-center">
              <Icon size={mobile && !vertical ? 19 : 16} aria-hidden="true" className={mobile || compact || vertical ? undefined : "hidden lg:block"} />
              {count && count > 0 ? (
                <span className="rounded-pill bg-studio-pine-soft px-1 text-micro tabular-nums text-studio-pine">
                  <span aria-hidden>{count > 99 ? "99+" : count}</span><span className="sr-only">{count}{countLabel}</span>
                </span>
              ) : null}
            </span>
            <span className={compact ? "sr-only" : "max-w-full truncate"}>{item.label}</span>
          </TransitionLink>
        );
      })}
    </nav>
  );
}
