import { DEFAULT_OPENING_LOCALE, getOpeningCopy, type OpeningLocale } from "../opening-copy";

export type OpeningNavigationItem = {
  href: string;
  label: string;
  icon: "assistant" | "start" | "courses" | "review" | "library" | "sprint" | "cards" | "search";
  group: "core" | "tools";
};

export type OpeningNavigationOptions = { studySessionV2?: boolean; locale?: OpeningLocale };

export function openingNavigation(options: OpeningNavigationOptions = {}): OpeningNavigationItem[] {
  const nav = getOpeningCopy(options.locale ?? DEFAULT_OPENING_LOCALE).nav;
  return [
    { href: "/opening/today", label: nav.today, icon: "start", group: "core" },
    { href: "/opening/agent", label: nav.agent, icon: "assistant", group: "core" },
    { href: "/opening/library", label: nav.library, icon: "library", group: "core" },
  ];
}

export function navigationIsActive(href: string, pathname: string, _search = "", _options: OpeningNavigationOptions = {}): boolean {
  const hrefPath = href.split("?")[0] ?? href;
  const path = pathname.split("?")[0] ?? pathname;
  const within = (owner: string) => path === owner || path.startsWith(`${owner}/`);
  if (["/opening/today", "/opening/courses", "/opening/review", "/opening/cards", "/opening/sprint", "/opening/practice"].some(within)) {
    return hrefPath === "/opening/today";
  }
  if (["/opening/agent", "/opening/assistant", "/opening/suggestions"].some(within)) {
    return hrefPath === "/opening/agent";
  }
  if (["/opening/library", "/opening/map", "/opening/search"].some(within)) {
    return hrefPath === "/opening/library";
  }
  return within(hrefPath);
}
