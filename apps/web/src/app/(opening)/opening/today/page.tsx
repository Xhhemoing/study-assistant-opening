import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { getMath1Curriculum } from "../../../../features/opening/practice/math1/math1-curriculum-loader";
import { isMath1LiveModelReady } from "../../../../features/opening/practice/math1-tutor-service";
import { PracticeWorkbenchHost } from "../../../../features/opening/practice/practice-workbench-host";
import { isProblemExposedForLearner } from "../../../../features/opening/practice/studio-attempt-scope";
import {
  normalizeLearnerKey,
  WORKBENCH_LEARNER_COOKIE,
} from "../../../../features/opening/practice/workbench-ledger-service";
import { createInitialWorkbenchEnvelope } from "../../../../features/opening/practice/workbench-session-token";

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

  let ssrLearnerKey: string | null = null;
  try {
    const cookieStore = await cookies();
    ssrLearnerKey = normalizeLearnerKey(cookieStore.get(WORKBENCH_LEARNER_COOKIE)?.value);
  } catch {
    // Outside request scope in direct SSR unit tests
  }
  const initialLf1Exposed = ssrLearnerKey ? isProblemExposedForLearner(ssrLearnerKey, "lf1_3_2") : false;
  const rawMode = typeof query.mode === "string" ? query.mode : undefined;
  const initialStageMode = rawMode === "math1" || rawMode === "cs408" || rawMode === "sprint" ? "sprint" : "study";
  const initialCourseScope = rawMode === "cs408" ? "cs408" : rawMode === "math1" ? "math" : "all";

  return (
    <PracticeWorkbenchHost
      entryMode="today_task"
      initialNav="today"
      initialStageMode={initialStageMode}
      initialCourseScope={initialCourseScope}
      math1Curriculum={getMath1Curriculum()}
      liveModelReady={isMath1LiveModelReady()}
      initialProblem={createInitialWorkbenchEnvelope({
        subject: initialCourseScope === "cs408" ? "cs408_pages" : "math_lf1",
        problemId: initialCourseScope === "cs408" ? "c408_page_1" : "lf1_3_2",
        librarySpoilerRevealed: initialLf1Exposed,
      })}
    />
  );
}
