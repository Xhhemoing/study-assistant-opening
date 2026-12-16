import Link from "next/link";
import { buildAuthLocaleHref, getAuthCopy, parseExplicitAuthLocale } from "../../features/auth/auth-copy";
import { AuthForm } from "../../features/auth/auth-form";
import { AuthFrame } from "../../features/auth/auth-frame";
import { safeAuthReturnPath } from "../../features/auth/auth-form-model";
import { allowsPassCodeRegistration, allowsPublicTryChallenge, isOpeningRelease } from "../../features/opening/access-policy";
import { parseTryContinuation, type TrySearchParams } from "../../features/opening/public-try/continuation";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<TrySearchParams> }) {
  const params = await searchParams;
  const explicitLocale = parseExplicitAuthLocale(params.lang);
  const locale = explicitLocale ?? "zh";
  const copy = getAuthCopy(locale);
  const tryContext = allowsPublicTryChallenge() ? parseTryContinuation(params) : null;
  const fromTry = [params.from].flat().includes("try");
  const returnTo = fromTry ? undefined : safeAuthReturnPath(params.returnTo);
  const registerHref = buildAuthLocaleHref("/register", { tryContext, locale });
  const langSwitchHref = buildAuthLocaleHref("/login", {
    returnTo,
    tryContext,
    locale: locale === "en" ? "zh" : "en",
    includeDefaultZh: locale === "en",
  });
  const footer = isOpeningRelease() && !allowsPassCodeRegistration()
    ? <>{copy.login.closedFooter}</>
    : <>{copy.login.noAccountPrompt} <Link className="font-medium text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent" href={registerHref}>{copy.login.createAccountLink}</Link></>;
  return (
    <AuthFrame
      title={copy.login.title}
      titleId="login-title"
      description={tryContext ? copy.login.tryDescription : copy.login.defaultDescription}
      footer={footer}
      locale={locale}
      langSwitchHref={langSwitchHref}
    >
      <AuthForm mode="login" returnTo={returnTo} tryContext={tryContext} locale={locale} syncLocale={explicitLocale} />
    </AuthFrame>
  );
}
