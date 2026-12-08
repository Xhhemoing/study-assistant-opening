import { BookOpen } from "lucide-react";
import Link from "next/link";
import { allowsPublicTryChallenge, publicTryEntry } from "../../features/opening/access-policy";
import { ChallengeSheet } from "../../features/opening/public-try/challenge-sheet";
import {
  challenges,
  findTryChallenge,
  localizedChallenge,
  parseTryLocale,
  type TryChallenge,
  type TryLocale,
} from "../../features/opening/public-try/challenges";
import { parseTryContinuation, type TrySearchParams } from "../../features/opening/public-try/continuation";
import { TryContinuationRedeem } from "../../features/opening/public-try/try-continuation-redeem";
import {
  isBuiltinVellumExampleId,
  parseVellumLocale,
} from "../../features/opening/public-try/vellum-examples/builtin-examples";
import { VellumExampleStudio } from "../../features/opening/public-try/vellum-examples/vellum-example-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "找出推导中的错步 · AIstudy" };

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function PublicTryChallengeSurface({
  entry,
  initialLocale = "zh",
  initialChallengeId,
}: {
  entry: "/login" | "/register";
  initialLocale?: TryLocale;
  initialChallengeId?: TryChallenge["id"];
}) {
  const isEn = initialLocale === "en";
  return (
    <div>
      <aside
        aria-label={isEn ? "3-second interactive paper examples" : "3 秒内置精读范例"}
        className="mx-auto max-w-3xl px-4 pt-6 sm:px-8 sm:pt-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 text-ui shadow-card">
          <p className="flex items-center gap-2 font-serif text-text">
            <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
            <span>
              {isEn
                ? "No file handy? Open a 3-second interactive paper and move the math yourself."
                : "暂未备好资料？3 秒打开内置精读，亲手拉动活体公式。"}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={
                isEn
                  ? "/try?studio=vellum&example=cn-green-theorem&lang=en"
                  : "/try?studio=vellum&example=cn-green-theorem"
              }
              className="inline-flex min-h-9 items-center rounded-ctl border border-line-strong bg-surface-2 px-3 py-1.5 text-meta font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {isEn ? "Green’s Theorem Lab" : "格林公式奇点挖洞"}
            </Link>
            <Link
              href={
                isEn
                  ? "/try?studio=vellum&example=global-transformer-eq1&lang=en"
                  : "/try?studio=vellum&example=global-transformer-eq1"
              }
              className="inline-flex min-h-9 items-center rounded-ctl border border-line-strong bg-surface-2 px-3 py-1.5 text-meta font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {isEn ? "Transformer Eq.(1) Lab" : "Transformer Eq.(1)"}
            </Link>
          </div>
        </div>
      </aside>
      <ChallengeSheet
        entry={entry}
        initialLocale={initialLocale}
        initialChallengeId={initialChallengeId}
      />
    </div>
  );
}

export default async function PublicTryPage({
  searchParams,
}: {
  searchParams: Promise<TrySearchParams>;
}) {
  if (!allowsPublicTryChallenge()) {
    return (
      <main className="min-h-screen bg-bg text-text">
        <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-5 py-12">
          <article className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
            <div className="h-1.5 w-full bg-line-strong" aria-hidden="true" />
            <div className="space-y-4 p-6 sm:p-8">
              <p className="text-meta font-medium text-text-3">AIstudy · 公开体验挑战</p>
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
                <Link
                  href="/login"
                  className="inline-flex min-h-11 items-center justify-center rounded-ctl bg-ink px-5 py-2.5 text-ui-lg font-medium text-on-ink transition-opacity hover:opacity-90 focus-visible:outline-focus-ring"
                >
                  登录进入学习空间
                </Link>
              </div>
            </div>
          </article>
        </div>
      </main>
    );
  }
  const params = await searchParams;
  const locale = parseTryLocale(params.lang);
  const initialChallenge = findTryChallenge(params.challenge);
  const context = parseTryContinuation(params);
  if (context && (params.continued === "login" || params.continued === "register")) {
    const question = challenges.find((item) => item.id === context.challenge)!;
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
        <Link
          className="mt-6 inline-block rounded-ctl bg-ink px-4 py-3 text-on-ink focus-visible:outline-focus-ring"
          href={registered ? "/onboarding" : "/"}
        >
          {locale === "en"
            ? registered
              ? "Continue account setup"
              : "Enter study space"
            : registered
              ? "继续设置账户"
              : "进入学习空间"}
        </Link>
      </main>
    );
  }

  const rawStudio = firstParam(params.studio);
  const rawExample = firstParam(params.example);
  if (rawStudio === "vellum" || isBuiltinVellumExampleId(rawExample)) {
    const resolvedExampleId = isBuiltinVellumExampleId(rawExample)
      ? rawExample
      : params.lang === "en"
        ? "global-transformer-eq1"
        : "cn-green-theorem";
    const studioLocale = parseVellumLocale(params.lang, resolvedExampleId);
    const autoClaim = firstParam(params.claim) === "1";
    return (
      <VellumExampleStudio
        entry={publicTryEntry()}
        initialExampleId={resolvedExampleId}
        initialLocale={studioLocale}
        autoClaimOnMount={autoClaim}
      />
    );
  }

  return (
    <PublicTryChallengeSurface
      entry={publicTryEntry()}
      initialLocale={locale}
      initialChallengeId={initialChallenge?.id}
    />
  );
}
