import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getWorkspacePreferenceForPrincipal, resolvePrincipal } from "../features/auth/service";
import { allowsPublicTryChallenge } from "../features/opening/access-policy";
import { workspaceFromTry } from "../features/opening/shell/legacy-routes";
import { openingEntryHref } from "../features/workspace/opening-entry-href";
import { getAuthRuntime } from "../server/runtime";

export const dynamic = "force-dynamic";

const FORWARDED_TRY_QUERY_KEYS = ["ref", "lang", "pack", "mode", "challenge", "studio", "tab", "import", "sync", "view", "problem", "discipline", "atom"] as const;

function buildGuestTryHref(query?: Record<string, string | string[] | undefined>): string {
  if (!query) return "/try";
  const params = new URLSearchParams();
  for (const key of FORWARDED_TRY_QUERY_KEYS) {
    const raw = query[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === "string" && value.trim()) {
      params.set(key, value.trim());
    }
  }
  const serialized = params.toString();
  return serialized ? `/try?${serialized}` : "/try";
}

async function resolveOpeningEntry(
  query?: Record<string, string | string[] | undefined>,
): Promise<string> {
  try {
    const runtime = getAuthRuntime();
    const request = new Request("http://opening.local/", { headers: await headers() });
    const principal = await resolvePrincipal(runtime, request);
    const workspace = !query?.challenge && workspaceFromTry(query ?? {}, Boolean(principal));
    if (workspace) return workspace;
    if (!principal) {
      return allowsPublicTryChallenge() ? buildGuestTryHref(query) : "/login";
    }
    if (query?.challenge && allowsPublicTryChallenge()) return buildGuestTryHref(query);
    const defaultEntry = await getWorkspacePreferenceForPrincipal(runtime, principal);
    const href = openingEntryHref(defaultEntry);
    return query?.lang === "en" || query?.lang === "zh" ? `${href}${href.includes("?") ? "&" : "?"}lang=${query.lang}` : href;
  } catch {
    return "/opening/today";
  }
}

export default async function HomePage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = props.searchParams ? await props.searchParams : undefined;
  redirect(await resolveOpeningEntry(query));
}
