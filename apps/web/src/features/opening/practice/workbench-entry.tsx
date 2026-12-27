import { cookies } from "next/headers";
import { TransitionLink } from "../v3/motion/view-transition";
import { isProblemExposedForLearner } from "./studio-attempt-scope";
import { catalogSubject, courseForSubject, COURSE_CATALOG, type CourseScope } from "./studio-course-scope";
import { normalizeLearnerKey, WORKBENCH_LEARNER_COOKIE } from "./workbench-ledger-service";
import { createInitialWorkbenchEnvelope } from "./workbench-session-token";

/** Public bookmarks and signed-in practice must open the same exercise with the same assistance cap. */
export async function resolveWorkbenchEntry(scope: CourseScope, requested?: string | string[]) {
  const subject = catalogSubject(requested);
  if (requested !== undefined && !subject) return null;
  const initialCourseScope = subject ? courseForSubject(subject) : scope;
  const course = COURSE_CATALOG[initialCourseScope === "all" ? "math" : initialCourseScope];
  const problemId = typeof requested === "string" ? requested : course.defaultProblemId;
  let learnerKey: string | null = null;
  try {
    learnerKey = normalizeLearnerKey((await cookies()).get(WORKBENCH_LEARNER_COOKIE)?.value);
  } catch {
    // Direct server-rendering tests run outside a Next request.
  }
  const initialProblem = createInitialWorkbenchEnvelope({
    subject: subject ?? course.defaultSubject,
    problemId,
    librarySpoilerRevealed: Boolean(learnerKey && isProblemExposedForLearner(learnerKey, problemId)),
  });
  return initialProblem.problemId === problemId ? { initialCourseScope, initialProblem } : null;
}

export function InvalidPracticeLink({ en, guest = false }: { en: boolean; guest?: boolean }) {
  const href = guest ? "/try?tab=workbench" : "/opening/practice";
  return <div className="space-y-4 p-6">
    <p role="alert">{en ? "This exercise link is invalid." : "这条练习链接已失效。"}</p>
    <TransitionLink href={en ? href + (guest ? "&lang=en" : "?lang=en") : href} className="underline">
      {en ? "Choose another exercise" : "重新选择练习"}
    </TransitionLink>
  </div>;
}
