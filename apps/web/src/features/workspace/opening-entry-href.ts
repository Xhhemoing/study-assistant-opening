export type OpeningDefaultEntry = "learn" | "explore" | "library" | null | undefined;

export function openingEntryHref(defaultEntry: OpeningDefaultEntry): string {
  if (defaultEntry === "explore") return "/opening/agent";
  if (defaultEntry === "library") return "/opening/library?tab=notes";
  return "/opening/today";
}
