export type OpeningNavigationItem = {
  href: string;
  label: string;
  icon: "assistant" | "start" | "courses" | "review" | "library" | "sprint" | "cards" | "search";
  group: "core" | "tools";
};

export type OpeningNavigationOptions = { studySessionV2?: boolean };

export function openingNavigation(_options: OpeningNavigationOptions = {}): OpeningNavigationItem[] {
  return [
    { href: "/opening/today", label: "目标学习", icon: "start", group: "core" },
    { href: "/opening/agent", label: "自由探索", icon: "assistant", group: "core" },
    { href: "/opening/library", label: "笔记与知识库", icon: "library", group: "core" },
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
