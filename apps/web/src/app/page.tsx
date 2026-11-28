import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getWorkspacePreferenceForPrincipal, resolvePrincipal } from "../features/auth/service";
import { isOpeningRelease } from "../features/opening/access-policy";
import { RootRedirect } from "../features/workspace/root-redirect";
import { getAuthRuntime } from "../server/runtime";

// PR-H: OPENING_RELEASE is a server switch read per request; static prerender would bake
// the build machine's value into the image (same image must differ per environment).
export const dynamic = "force-dynamic";

function openingEntryHref(defaultEntry: "learn" | "explore" | "library" | null): string {
  if (defaultEntry === "explore") return "/opening/agent";
  if (defaultEntry === "library") return "/opening/library?tab=notes";
  return "/opening/today";
}

async function resolveOpeningEntry(): Promise<string> {
  try {
    const runtime = getAuthRuntime();
    const request = new Request("http://opening.local/", { headers: await headers() });
    const principal = await resolvePrincipal(runtime, request);
    if (!principal) return "/opening/today";
    const defaultEntry = await getWorkspacePreferenceForPrincipal(runtime, principal);
    return openingEntryHref(defaultEntry);
  } catch {
    return "/opening/today";
  }
}

export default async function HomePage() {
  if (isOpeningRelease()) {
    redirect(await resolveOpeningEntry());
  }
  return <RootRedirect />;
}
