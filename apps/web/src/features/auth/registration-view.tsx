import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { buildAuthLocaleHref, getAuthCopy, type AuthLocale } from "./auth-copy";
import { AuthForm } from "./auth-form";

export function RegistrationView({
  registrationClosed,
  locale = "zh",
  syncLocale,
  langSwitchHref,
}: {
  registrationClosed: boolean;
  locale?: AuthLocale;
  syncLocale?: AuthLocale | null;
  langSwitchHref?: string;
}) {
  const copy = getAuthCopy(locale);
  const loginHref = buildAuthLocaleHref("/login", { locale });
  return (
    <main className="min-h-dvh bg-bg text-text">
      <div className="mx-auto max-w-6xl px-5 py-6 sm:px-8 sm:py-10 lg:px-12">
        <header className="flex items-center justify-between gap-4">
          <Link className="inline-flex min-h-11 items-center gap-2.5 rounded-lg text-base font-semibold text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-4" href="/" aria-label={copy.homeAriaLabel}>
            <span className="keycap-ink inline-flex size-9 items-center justify-center rounded-lg text-xs tracking-tight" aria-hidden="true">AI</span>
            AIstudy
          </Link>
          {langSwitchHref ? (
            <Link
              href={langSwitchHref}
              hrefLang={locale === "en" ? "zh-CN" : "en"}
              aria-label={copy.langSwitchAriaLabel}
              className="inline-flex min-h-11 items-center gap-1 rounded-ctl border border-line bg-surface-2/70 px-3 py-1.5 text-xs transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              <span className={locale === "zh" ? "font-semibold text-text" : "text-text-2"}>中文</span>
              <span aria-hidden="true" className="text-text-3">/</span>
              <span className={locale === "en" ? "font-semibold text-text" : "text-text-2"}>EN</span>
            </Link>
          ) : null}
        </header>
        <div className="grid items-center gap-10 pt-7 sm:pt-10 lg:grid-cols-[1fr_1.05fr] lg:gap-16 lg:pb-12 lg:pt-12 xl:gap-24">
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
          <section className="w-full rounded-panel border border-line bg-surface p-5 shadow-card sm:p-8" aria-labelledby="register-title">
            <header className="mb-6">
              <h1 id="register-title" className="font-serif text-2xl font-semibold tracking-tight text-text">{copy.register.cardTitle}</h1>
              <p className="mt-2 text-sm leading-7 text-text-2">{copy.register.cardLead}</p>
              <p className="mt-1 text-xs leading-5 text-text-3">{copy.register.adultNotice}</p>
            </header>
            <AuthForm mode="register" registrationClosed={registrationClosed} locale={locale} syncLocale={syncLocale} />
            <p className="mt-6 flex flex-wrap items-center gap-x-1 border-t border-line pt-4 text-sm text-text-2">
              {copy.register.hasAccountPrompt}
              <Link className="inline-flex min-h-11 items-center gap-1 rounded-md px-1 font-medium text-accent underline decoration-accent/35 underline-offset-4 hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2" href={loginHref}>
                {copy.register.signInLink}<ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
