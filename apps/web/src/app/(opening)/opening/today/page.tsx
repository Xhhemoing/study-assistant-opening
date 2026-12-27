import { isTeachingCompilerEnabled } from "@aistudy/ai";
import { redirect } from "next/navigation";
import { workspaceFromTry } from "../../../../features/opening/shell/legacy-routes";
import { assistantEntry, assistantRedirect } from "../../../../features/opening/assistant/assistant-entry";
import { loadTodayPage } from "../../../../features/opening/planning/load-today-page";
import { TodayDashboard } from "../../../../features/opening/planning/today-dashboard";

export const dynamic = "force-dynamic";

export default async function OpeningTodayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const task =
    typeof query.task === "string"
      ? query.task
      : typeof query.focusTask === "string"
        ? query.focusTask
        : undefined;
  if (task) redirect(`/opening/settings/learning?planning=1&task=${encodeURIComponent(task)}`);

  const assistantHref = assistantRedirect(query);
  const entry = assistantEntry(assistantHref);
  // Legacy assistant links keep their context (including explicit parser errors),
  // but only the canonical assistant route mounts a conversation.
  if (query.ai === "1" || entry.conversation || entry.context || entry.error || entry.fresh) redirect(assistantHref);

  if (query.mode === "cs408" || query.mode === "math1" || query.mode === "sprint") {
    const practice = workspaceFromTry(query, true);
    if (practice) redirect(practice);
  }

  return (
    <TodayDashboard
      {...(await loadTodayPage())}
      teachingCompileEnabled={isTeachingCompilerEnabled()}
    />
  );
}
