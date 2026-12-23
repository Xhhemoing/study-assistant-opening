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

export function StudioMobileTabBar({
  pathname,
  locale,
  mobileLabel,
  dueCount,
  activeContext,
  hidden = false,
}: {
  pathname: string;
  locale: OpeningLocale;
  mobileLabel: string;
  dueCount?: number | null;
  activeContext?: ActiveOpeningContext;
  hidden?: boolean;
}) {
  if (hidden) return null;
  const items = openingNavigation({ locale });
  return (
    <div
      data-shell-navigation="mobile"
      data-testid="studio-mobile-tab-bar"
      className="v19-bar-top shrink-0 border-t border-line-hair px-2 pb-[calc(4px+env(safe-area-inset-bottom))] pt-1 md:hidden"
    >
      <nav aria-label={mobileLabel} className="grid grid-cols-5 gap-1">
        {items.map(item => {
          const Icon = NAV_ICON_MAP[item.icon];
          const active = navigationIsActive(item.href, pathname, "", { locale });
          const showDue = item.href === "/opening/review" && typeof dueCount === "number" && dueCount > 0;
          return (
            <TransitionLink
              key={item.href}
              href={buildOpeningNavHref(item.href, activeContext)}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-ctl px-1 text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                active
                  ? "bg-studio-pine-soft font-semibold text-studio-pine"
                  : "font-medium text-text-2 hover:bg-studio-well hover:text-text"
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <Icon size={17} aria-hidden="true" />
                {showDue ? (
                  <span className="ml-1 rounded-pill bg-studio-pine-soft px-1 font-mono text-[10px] font-semibold tabular-nums text-studio-pine">
                    {dueCount}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate tabular-nums">{item.label}</span>
            </TransitionLink>
          );
        })}
      </nav>
    </div>
  );
}
