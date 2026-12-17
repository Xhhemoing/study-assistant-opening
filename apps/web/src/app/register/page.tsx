import Link from "next/link";
import { buildAuthLocaleHref, getAuthCopy, parseExplicitAuthLocale } from "../../features/auth/auth-copy";
import { AuthForm, PassRegistration } from "../../features/auth/auth-form";
import { AuthFrame } from "../../features/auth/auth-frame";
import { RegistrationView } from "../../features/auth/registration-view";
import { readSprintPassChannelMeta } from "../../features/auth/sprint-pass-redemption";
import { allowsPassCodeRegistration, allowsPublicTryChallenge, isOpeningRelease } from "../../features/opening/access-policy";
import { parseTryContinuation, type TrySearchParams } from "../../features/opening/public-try/continuation";

// PR-H: OPENING_RELEASE is a server switch read per request; static prerender would bake
// the build machine's value into the image (same image must differ per environment).
export const dynamic = "force-dynamic";

export default async function RegisterPage({ searchParams }: { searchParams: Promise<TrySearchParams> }) {
  const params = await searchParams;
  const explicitLocale = parseExplicitAuthLocale(params.lang);
  const locale = explicitLocale ?? "zh";
  const copy = getAuthCopy(locale);
  const opening = isOpeningRelease();
  const requiresPass = opening && allowsPassCodeRegistration();
  const registrationClosed = opening && !requiresPass;
  const tryContext = allowsPublicTryChallenge() ? parseTryContinuation(params) : null;
  const langSwitchHref = buildAuthLocaleHref("/register", {
    tryContext,
    locale: locale === "en" ? "zh" : "en",
    includeDefaultZh: locale === "en",
  });
  const loginHref = buildAuthLocaleHref("/login", { tryContext, locale });
  const page = !tryContext ? (
    <RegistrationView
      registrationClosed={registrationClosed}
      locale={locale}
      syncLocale={explicitLocale}
      langSwitchHref={langSwitchHref}
    />
  ) : (
    <AuthFrame
      title={copy.register.tryTitle}
      titleId="register-title"
      description={registrationClosed ? copy.register.tryClosedDescription : copy.register.tryOpenDescription}
      footer={<>{copy.register.hasAccountPrompt} <Link href={loginHref} className="text-accent underline underline-offset-4">{copy.register.signInLink}</Link></>}
      locale={locale}
      langSwitchHref={langSwitchHref}
    >
      <AuthForm mode="register" registrationClosed={registrationClosed} tryContext={tryContext} locale={locale} syncLocale={explicitLocale} />
    </AuthFrame>
  );
  if (!requiresPass) return page;
  const pass = Array.isArray(params.pass) ? params.pass[0] : params.pass;
  const { checkoutUrl, contactWechat } = readSprintPassChannelMeta();
  return (
    <PassRegistration initialCode={pass ?? ""} checkoutUrl={checkoutUrl} contactWechat={contactWechat}>
      {page}
    </PassRegistration>
  );
}
