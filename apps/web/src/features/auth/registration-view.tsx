import { TransitionLink as Link } from "../opening/v3/motion/view-transition";
import { ArrowUpRight } from "lucide-react";
import { buildAuthLocaleHref, getAuthCopy, type AuthLocale } from "./auth-copy";
import { AuthForm } from "./auth-form";

export function RegistrationView({
  registrationClosed,
  locale = "zh",
  syncLocale,
  langSwitchHref,
  tryHref,
}: {
  registrationClosed: boolean;
  locale?: AuthLocale;
  syncLocale?: AuthLocale | null;
  langSwitchHref?: string;
  tryHref?: string;
}) {
  const copy = getAuthCopy(locale);
  const loginHref = buildAuthLocaleHref("/login", { locale });
  return (
    <div className="v19-paper min-h-dvh text-text">
      <header className="v19-bar-top sticky top-0 z-30 reduced-transparency:bg-surface reduced-transparency:backdrop-blur-none">
        <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between gap-3 px-4 sm:px-6">
          <Link className="inline-flex min-h-11 items-center gap-1.5 rounded-pill pr-2 text-cap font-semibold text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:min-h-8" href="/" aria-label={copy.homeAriaLabel}>
            <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">AI</span>
            <span>AIstudy</span>
          </Link>
          <div className="flex items-center gap-1.5">
            {tryHref ? (
              <Link
                href={tryHref}
                className="hidden min-h-8 items-center rounded-pill px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-text sm:inline-flex"
              >
                {locale === "en" ? "Try Demo" : "免登录体验"}
              </Link>
            ) : null}
            {langSwitchHref ? (
              <Link
                href={langSwitchHref}
                hrefLang={locale === "en" ? "zh-CN" : "en"}
                aria-label={copy.langSwitchAriaLabel}
                className="inline-flex min-h-11 items-center gap-1 rounded-pill border border-line bg-surface/80 px-2.5 py-1 text-xs transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:min-h-8"
              >
                <span className={locale === "zh" ? "font-semibold text-text" : "text-text-2"}>中文</span>
                <span aria-hidden="true" className="text-text-3">/</span>
                <span className={locale === "en" ? "font-semibold text-text" : "text-text-2"}>EN</span>
              </Link>
            ) : null}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1040px] px-5 py-8 sm:px-6 sm:py-12">
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.05fr] lg:gap-14">
          <section className="order-last max-w-lg border-t border-line pt-7 lg:order-first lg:border-0 lg:py-8" aria-labelledby="registration-story-title">
            <h2 id="registration-story-title" className="font-serif text-3xl font-semibold leading-snug tracking-tight text-text sm:text-4xl lg:text-5xl lg:leading-[1.18]">
              {copy.register.storyTitleLine1}
              {locale === "en" ? " " : null}
              <br className="hidden lg:block" />
              {copy.register.storyTitleLine2}
            </h2>
            <p className="mt-4 max-w-sm text-sm leading-7 text-text-2 lg:mt-6 lg:text-base lg:leading-8">
              {copy.register.storyLead}
            </p>
            <dl className="mt-10 hidden space-y-6 border-l border-line-strong pl-6 lg:block">
              {copy.register.pillars.map((pillar, index) => (
                <div key={pillar.title}>
                  <dt className={index === 0 ? "text-sm font-medium text-accent" : "text-sm font-medium text-text"}>{pillar.title}</dt>
                  <dd className="mt-1.5 text-sm leading-6 text-text-2">{pillar.description}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="w-full rounded-card border border-line bg-surface p-6 shadow-float sm:p-8" aria-labelledby="register-title">
            <header className="mb-6">
              <h1 id="register-title" className="font-serif text-2xl font-semibold tracking-tight text-text">{copy.register.cardTitle}</h1>
              <p className="mt-2 text-sm leading-7 text-text-2">{copy.register.cardLead}</p>
              <p className="mt-1 text-xs leading-5 text-text-3">{copy.register.adultNotice}</p>
            </header>
            <AuthForm mode="register" registrationClosed={registrationClosed} locale={locale} syncLocale={syncLocale} />
            <div className="mt-6 space-y-2 border-t border-line pt-4 text-sm text-text-2">
              <p className="flex flex-wrap items-center gap-x-1">
                {copy.register.hasAccountPrompt}
                <Link className="inline-flex min-h-11 items-center gap-1 rounded-md px-1 font-medium text-accent underline decoration-accent/35 underline-offset-4 hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2" href={loginHref}>
                  {copy.register.signInLink}<ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </p>
              {tryHref ? (
                <p className="text-xs text-text-2">
                  <Link href={tryHref} className="underline decoration-line-strong underline-offset-4 hover:text-text">
                    {locale === "en" ? "Or try the interactive demo without signing in →" : "或者先免登录体验交互排错与工作台 →"}
                  </Link>
                </p>
              ) : null}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
