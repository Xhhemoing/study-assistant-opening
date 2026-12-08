import { redirect } from "next/navigation";
import { isTeachingCompilerEnabled } from "@aistudy/ai";
import type { TeachingActivity } from "@aistudy/contracts";
import { loadTodayPage } from "../../../../features/opening/planning/load-today-page";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { getTeachingActivityService } from "../../../../features/opening/runtime";
import * as dataServices from "../../../../features/opening/server/data-services";
import { loadOpeningPageScope } from "../../../../features/opening/shell/load-shell-bootstrap";
import { SuperAgentWorkspace } from "../../../../features/opening/super-agent/super-agent-workspace";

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
  const loaded = await loadTodayPage();
  let todayActivities: TeachingActivity[] = [];
  let initialSnoozedCardsByDate: Record<string, string[]> | undefined;
  let workspaceScopeKey: string | undefined;
  if (loaded.state.kind === "ready" || loaded.state.kind === "empty") {
    try {
      const { scope, sql } = await loadOpeningPageScope();
      workspaceScopeKey = `${scope.ownerUserId}:${scope.workspaceId}`;
      const readActivities =
        typeof getTeachingActivityService === "function"
          ? getTeachingActivityService(sql)
              .list(scope)
              .catch(() => [] as TeachingActivity[])
          : Promise.resolve([] as TeachingActivity[]);
      const getAdaptivePrefs =
        "getAdaptivePrefsService" in dataServices &&
        typeof dataServices.getAdaptivePrefsService === "function"
          ? dataServices.getAdaptivePrefsService
          : undefined;
      const readSnoozed = getAdaptivePrefs
        ? getAdaptivePrefs(sql)
            .get(scope)
            .then(res => res.prefs.todaySnoozedCards ?? {})
            .catch(() => undefined)
        : Promise.resolve(undefined);
      [todayActivities, initialSnoozedCardsByDate] = await Promise.all([
        readActivities,
        readSnoozed,
      ]);
    } catch {
      todayActivities = [];
    }
  }
  return (
    <SuperAgentWorkspace
      mode="today"
      todayState={loaded.state}
      todayActivities={todayActivities}
      initialSnoozedCardsByDate={initialSnoozedCardsByDate}
      timeZone={loaded.timeZone}
      teachingCompileEnabled={isTeachingCompilerEnabled()}
      workspaceScopeKey={workspaceScopeKey}
    />
  );
}
