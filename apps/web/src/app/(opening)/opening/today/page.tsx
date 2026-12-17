import { isTeachingCompilerEnabled } from "@aistudy/ai";
import { redirect } from "next/navigation";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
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
  if (task) redirect(`/opening/settings/planning?task=${encodeURIComponent(task)}`);

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) value.forEach(item => params.append(key, item));
    else if (value !== undefined) params.append(key, value);
  }
  const assistantHref = `/opening/assistant?${params}`;
  const entry = assistantEntry(assistantHref);
  // Legacy assistant links keep their context (including explicit parser errors),
  // but only the canonical assistant route mounts a conversation.
  if (entry.conversation || entry.context || entry.error || entry.fresh) redirect(assistantHref);

  const rawMode = typeof query.mode === "string" ? query.mode : undefined;
  if (rawMode === "cs408") redirect("/opening/practice?discipline=cs408");
  if (rawMode === "math1" || rawMode === "sprint") redirect("/opening/practice");

  return (
    <TodayDashboard
      {...(await loadTodayPage())}
      teachingCompileEnabled={isTeachingCompilerEnabled()}
    />
  );
}
