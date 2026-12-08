import { loadOpeningPageScope } from "../../../../features/opening/shell/load-shell-bootstrap";
import { VellumStudioPageHost } from "../../../../features/opening/vellum/vellum-studio-page-host";

export const dynamic = "force-dynamic";

export default async function OpeningVellumStudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const locale = query.lang === "en" ? "en" : "zh-CN";
  let workspaceId = "00000000-0000-4000-8000-000000000000";
  try {
    const { scope } = await loadOpeningPageScope();
    workspaceId = scope.workspaceId;
  } catch {
    // Fallback to anonymous studio workspace identifier when scope is unavailable.
  }

  return <VellumStudioPageHost workspaceId={workspaceId} initialLocale={locale} />;
}
