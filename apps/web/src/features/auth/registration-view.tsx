import { TransitionLink as Link } from "../opening/v3/motion/view-transition";
import type { TryContinuation } from "../opening/public-try/continuation";
import { buildAuthLocaleHref, getAuthCopy, type AuthLocale } from "./auth-copy";
import { AuthForm } from "./auth-form";
import { AuthFrame } from "./auth-frame";

export function RegistrationView({
  registrationClosed, locale = "zh", syncLocale, langSwitchHref, tryHref, tryContext, returnTo,
}: {
  registrationClosed: boolean;
  locale?: AuthLocale;
  syncLocale?: AuthLocale | null;
  langSwitchHref?: string;
  tryHref?: string;
  tryContext?: TryContinuation | null;
  returnTo?: string | null;
}) {
  const { register: copy } = getAuthCopy(locale);
  const loginHref = buildAuthLocaleHref("/login", { locale, tryContext, returnTo });
  const intro = (
    <section className="order-last max-w-lg border-t border-line pt-7 lg:order-first lg:border-0 lg:py-8" aria-labelledby="registration-story-title">
      <h2 id="registration-story-title" className="font-serif text-3xl font-semibold leading-snug tracking-tight text-text sm:text-4xl lg:text-5xl lg:leading-[1.18]">
        {copy.storyTitleLine1}
        {locale === "en" ? " " : null}
        <br className="hidden lg:block" />
        {copy.storyTitleLine2}
      </h2>
      <p className="mt-4 max-w-sm text-sm leading-7 text-text-2 lg:mt-6 lg:text-base lg:leading-8">
        {copy.storyLead}
      </p>
      <dl className="mt-10 hidden space-y-6 border-l border-line-strong pl-6 lg:block">
        {copy.pillars.map((pillar, index) => (
          <div key={pillar.title}>
            <dt className={index === 0 ? "text-sm font-medium text-accent" : "text-sm font-medium text-text"}>{pillar.title}</dt>
            <dd className="mt-1.5 text-sm leading-6 text-text-2">{pillar.description}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
  return (
    <AuthFrame
      title={tryContext ? copy.tryTitle : copy.cardTitle}
      titleId="register-title"
      description={<>
        <p>{tryContext ? registrationClosed ? copy.tryClosedDescription : copy.tryOpenDescription : copy.cardLead}</p>
        <p className="mt-1 text-xs leading-5 text-text-3">{copy.adultNotice}</p>
      </>}
      intro={intro}
      footer={<>{copy.hasAccountPrompt} <Link href={loginHref} className="text-accent underline underline-offset-4">{copy.signInLink}</Link></>}
      tryHref={tryHref}
      locale={locale}
      langSwitchHref={langSwitchHref}
    >
      <AuthForm mode="register" registrationClosed={registrationClosed} returnTo={returnTo} tryContext={tryContext} locale={locale} syncLocale={syncLocale} />
    </AuthFrame>
  );
}
