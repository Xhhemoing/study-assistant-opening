import Link from "next/link";
import { buildAuthLocaleHref, getAuthCopy, parseExplicitAuthLocale } from "../../features/auth/auth-copy";
import { AuthForm } from "../../features/auth/auth-form";
import { AuthFrame } from "../../features/auth/auth-frame";
import { RegistrationView } from "../../features/auth/registration-view";
import { allowsPublicTryChallenge, isOpeningRelease } from "../../features/opening/access-policy";
import { parseTryContinuation, type TrySearchParams } from "../../features/opening/public-try/continuation";

// PR-H: OPENING_RELEASE is a server switch read per request; static prerender would bake
// the build machine's value into the image (same image must differ per environment).
export const dynamic = "force-dynamic";

export default async function RegisterPage({ searchParams }: { searchParams: Promise<TrySearchParams> }) {
  const params = await searchParams;
  const explicitLocale = parseExplicitAuthLocale(params.lang);
  const locale = explicitLocale ?? "zh";
  const copy = getAuthCopy(locale);
  const registrationClosed = isOpeningRelease();
  const tryContext = allowsPublicTryChallenge() ? parseTryContinuation(params) : null;
  const langSwitchHref = buildAuthLocaleHref("/register", {
    tryContext,
    locale: locale === "en" ? "zh" : "en",
    includeDefaultZh: locale === "en",
  });
  if (!tryContext) {
    return (
      <RegistrationView
        registrationClosed={registrationClosed}
        locale={locale}
        syncLocale={explicitLocale}
        langSwitchHref={langSwitchHref}
      />
    );
  }
  const loginHref = buildAuthLocaleHref("/login", { tryContext, locale });
  return (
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
}
