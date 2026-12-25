import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolvePrincipal } from "../../features/auth/service";
import { allowsPublicTryChallenge, publicTryEntry } from "../../features/opening/access-policy";
import { getAuthRuntime } from "../../server/runtime";
import { isValidQrUploadToken } from "../../features/opening/practice/qr-upload-service";
import { PublicTryWorkbenchShell } from "../../features/opening/public-try/public-try-workbench-shell";
import { StudyBlackboxShutter } from "../../features/opening/study-session/study-blackbox-shutter";
import { getMath1Curriculum } from "../../features/opening/practice/math1/math1-curriculum-loader";
import { isMath1LiveModelReady } from "../../features/opening/practice/math1-tutor-service";
import { isProblemExposedForLearner } from "../../features/opening/practice/studio-attempt-scope";
import {
  normalizeLearnerKey,
  WORKBENCH_LEARNER_COOKIE,
} from "../../features/opening/practice/workbench-ledger-service";
import { createInitialWorkbenchEnvelope } from "../../features/opening/practice/workbench-session-token";
import { challenges, findTryChallenge, localizedChallenge, parseTryLocale } from "../../features/opening/public-try/challenges";
import { parseTryContinuation, type TrySearchParams } from "../../features/opening/public-try/continuation";
import { getCohortReportSummary, resolvePartnerProfile } from "../../features/opening/public-try/partner-cohort";
import { TryContinuationRedeem } from "../../features/opening/public-try/try-continuation-redeem";
import { TransitionLink } from "../../features/opening/v3/motion/view-transition";

export const dynamic = "force-dynamic";
export const metadata = { title: "找出推导中的错步 · AIstudy" };

export default async function PublicTryPage({ searchParams }: { searchParams: Promise<TrySearchParams> }) {
  const params = await searchParams;
  if (typeof params.qr === "string" && isValidQrUploadToken(params.qr)) {
    return <StudyBlackboxShutter token={params.qr} />;
  }
  if (!allowsPublicTryChallenge()) {
    return (
      <div className="v19-paper min-h-dvh text-text">
        <header className="v19-bar-top sticky top-0 z-30">
          <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between px-4 sm:px-6">
            <span className="inline-flex items-center gap-1.5 text-cap font-semibold text-text">
              <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">AI</span>
              <span>AIstudy</span>
            </span>
            <TransitionLink href="/login" className="keycap-ink inline-flex min-h-8 items-center rounded-pill px-3.5 text-cap font-medium text-on-ink">
              登录
            </TransitionLink>
          </div>
        </header>
        <main className="mx-auto flex min-h-[calc(100dvh-44px)] max-w-lg flex-col justify-center px-5 py-12">
          <article className="rounded-card border border-line bg-surface p-6 shadow-float sm:p-8">
            <div className="space-y-4">
              <p className="text-meta font-medium text-accent">AIstudy · 学习空间</p>
              <h1
                data-page-title=""
                className="font-serif text-display font-semibold tracking-tight text-text"
              >
                公开体验挑战暂未开放
              </h1>
              <p className="text-read leading-relaxed text-text-2">
                当前环境已关闭免登录挑战入口，你可以直接登录进入完整学习空间。
              </p>
              <div className="pt-2">
                <TransitionLink
                  href="/login"
                  className="keycap-ink inline-flex min-h-11 items-center justify-center rounded-ctl px-5 py-2.5 text-sm font-medium text-on-ink transition-opacity hover:opacity-90 focus-visible:outline-focus-ring md:min-h-9"
                >
                  登录进入学习空间
                </TransitionLink>
              </div>
            </div>
          </article>
        </main>
      </div>
    );
  }
  const locale = parseTryLocale(params.lang);
  const initialChallenge = findTryChallenge(params.challenge);
  const context = parseTryContinuation(params);
  if (context && (params.continued === "login" || params.continued === "register")) {
    const question = challenges.find(item => item.id === context.challenge)!;
    const copy = localizedChallenge(question, locale);
    const registered = params.continued === "register";
    return (
      <main lang={locale} className="mx-auto max-w-2xl px-5 py-12 text-ink">
        <h1 className="font-serif text-3xl font-semibold">
          {locale === "en" ? "Pick up where you left off" : "接着刚才的挑战"}
        </h1>
        <h2 className="mt-6 text-xl font-semibold">{copy.question}</h2>
        <p className="mt-4 text-read">
          {locale === "en"
            ? `You picked Step ${context.step + 1}: ${copy.steps[context.step]}`
            : `你选择了第 ${context.step + 1} 步：${copy.steps[context.step]}`}
        </p>
        <p className="mt-3 rounded-md bg-surface-2 p-4 text-read">
          {locale === "en"
            ? `The break is at Step ${question.brokenStep + 1}. ${copy.diagnosis}`
            : `错在第 ${question.brokenStep + 1} 步。${copy.diagnosis}`}
        </p>
        <TryContinuationRedeem challenge={context.challenge} step={context.step} locale={locale} />
        <TransitionLink className="mt-6 inline-block rounded-ctl bg-ink px-4 py-3 text-on-ink focus-visible:outline-focus-ring" href={registered ? "/onboarding" : "/"}>
          {locale === "en"
            ? (registered ? "Continue account setup" : "Enter study space")
            : (registered ? "继续设置账户" : "进入学习空间")}
        </TransitionLink>
      </main>
    );
  }
  const rawTab = typeof params.tab === "string" ? params.tab : undefined;
  const initialNav =
    rawTab === "agent" ||
    rawTab === "today" ||
    rawTab === "explore" ||
    rawTab === "mindmap" ||
    rawTab === "review" ||
    rawTab === "library" ||
    rawTab === "workbench"
      ? rawTab
      : undefined;
  const isSprintMode = params.mode === "math1" || params.mode === "cs408" || params.mode === "sprint";
  const useHeavyStudio =
    params.studio === "1" ||
    isSprintMode ||
    initialNav !== undefined ||
    params.devFastForward48h === "1";

  const partnerProfile = resolvePartnerProfile(params.ref, params.pack);
  const gauntletViewMode = params.view === "report" ? "report" : "gauntlet";
  const initialCohortReport =
    gauntletViewMode === "report" && partnerProfile.ref
      ? getCohortReportSummary(partnerProfile.ref)
      : null;

  let authenticated = false;
  try {
    const requestHeaders = await headers();
    const principal = await resolvePrincipal(
      getAuthRuntime(),
      new Request("http://opening.local/try", { headers: requestHeaders }),
    );
    authenticated = Boolean(principal);
  } catch {
    // Outside request scope in direct SSR unit tests
  }

  if (authenticated && !initialChallenge && !isSprintMode && params.view !== "report" && (params.studio === "1" || initialNav !== undefined)) {
    const destinationByTab: Record<NonNullable<typeof initialNav>, string> = {
      today: "/opening/today",
      explore: "/opening/courses",
      mindmap: "/opening/courses",
      review: "/opening/review",
      library: "/opening/library",
      agent: "/opening/agent",
      workbench: "/opening/practice",
    };
    redirect(initialNav ? destinationByTab[initialNav] : "/opening/practice");
  }

  let ssrLearnerKey: string | null = null;
  if (useHeavyStudio) {
    try {
      const cookieStore = await cookies();
      ssrLearnerKey = normalizeLearnerKey(cookieStore.get(WORKBENCH_LEARNER_COOKIE)?.value);
    } catch {
      // Outside request scope in direct SSR unit tests
    }
  }
  const initialLf1Exposed = ssrLearnerKey ? isProblemExposedForLearner(ssrLearnerKey, "lf1_3_2") : false;
  const initialCourseScope = params.mode === "cs408" ? "cs408" : params.mode === "math1" ? "math" : "all";
  return (
    <PublicTryWorkbenchShell
      entry={publicTryEntry()}
      authenticated={authenticated}
      initialLocale={locale}
      initialChallengeId={initialChallenge?.id}
      initialNav={initialNav}
      initialStageMode={isSprintMode ? "sprint" : "study"}
      initialCourseScope={initialCourseScope}
      math1Curriculum={useHeavyStudio ? getMath1Curriculum() : undefined}
      liveModelReady={useHeavyStudio ? isMath1LiveModelReady() : false}
      useHeavyStudio={useHeavyStudio}
      partnerProfile={partnerProfile}
      gauntletViewMode={gauntletViewMode}
      initialCohortReport={initialCohortReport}
      initialProblem={
        initialChallenge || !useHeavyStudio
          ? undefined
          : createInitialWorkbenchEnvelope({
              subject: initialCourseScope === "cs408" ? "cs408_pages" : "math_lf1",
              problemId: initialCourseScope === "cs408" ? "c408_page_1" : "lf1_3_2",
              librarySpoilerRevealed: initialLf1Exposed,
            })
      }
    />
  );
}
