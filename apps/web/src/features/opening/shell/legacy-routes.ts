export type LegacySearchParams = Record<string, string | string[] | undefined>;

/** Keep repeated filters, pinned versions and return addresses when following an old bookmark. */
export function openingAliasHref(pathname: string, search: LegacySearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (Array.isArray(value)) value.forEach(item => query.append(key, item));
    else if (value !== undefined) query.append(key, value);
  }
  return `${pathname}${query.size ? `?${query}` : ""}`;
}

// These bookmarks describe a destination. They never request work on the learner's behalf.
const bookmarkFields = new Set([
  "lang", "courseId", "source", "version", "page", "chunkId", "fragment", "label", "returnTo",
  "activityId", "attemptId", "blockId", "contentVersion", "itemVersionId", "kcMappingVersion", "purpose",
  "conversation", "panel", "context", "id", "q", "kind", "status", "sort", "listPage", "tag",
]);

const workspaceTabs = {
  today: "/opening/today", explore: "/opening/courses", courses: "/opening/courses",
  agent: "/opening/agent", library: "/opening/library", review: "/opening/review", mindmap: "/opening/map",
} as const;

/** The old demo menu changed the practice zoom without opening the selected tool. */
export function workspaceFromTry(search: LegacySearchParams, signedIn: boolean): string | null {
  const { tab, mode, studio, lang, sync } = search;
  const sprint = mode === "math1" || mode === "cs408" || mode === "sprint";
  if (!sprint && typeof tab === "string" && Object.hasOwn(workspaceTabs, tab)) {
    const target = workspaceTabs[tab as keyof typeof workspaceTabs];
    const context = Object.fromEntries(Object.entries(search).filter(([key]) => bookmarkFields.has(key)));
    return openingAliasHref(target, context);
  }
  if (!signedIn || !(sprint || studio === "1" || search.import === "1" || search.view === "studio" || tab === "workbench" || search.devFastForward48h === "1")) return null;
  return openingAliasHref("/opening/practice", {
    discipline: mode === "cs408" || (!sprint && (tab === "workbench" || search.view === "studio") && search.discipline === "cs408") ? "cs408" : sprint && !sync ? "math" : undefined,
    import: !sprint && tab !== "workbench" && search.view !== "studio" && search.devFastForward48h !== "1" ? "1" : undefined,
    view: !sprint ? (tab === "workbench" ? "closed-book" : search.view === "studio" || search.devFastForward48h === "1" ? "studio" : undefined) : undefined,
    problem: !sprint && tab === "workbench" && search.import !== "1" ? search.problem : undefined,
    lang: lang === "en" || lang === "zh" ? lang : undefined,
    sync: typeof sync === "string" && mode !== "cs408" ? sync : undefined,
    atom: mode === "math1" && typeof search.atom === "string" ? search.atom : undefined,
    retestAt: typeof search.retestAt === "string" && /^\d{1,15}$/.test(search.retestAt) ? search.retestAt : undefined,
    sourceId: search.sourceId,
    conversation: search.conversation,
  });
}
