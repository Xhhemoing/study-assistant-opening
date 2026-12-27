import { buildAuthLocaleHref, parseExplicitAuthLocale } from "../../features/auth/auth-copy";
import { PassRegistration } from "../../features/auth/auth-form";
import { safeAuthReturnPath } from "../../features/auth/auth-form-model";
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
  const opening = isOpeningRelease();
  const requiresPass = opening && allowsPassCodeRegistration();
  const registrationClosed = opening && !requiresPass;
  const tryAvailable = allowsPublicTryChallenge();
  const tryContext = tryAvailable ? parseTryContinuation(params) : null;
  const tryHref = tryAvailable ? (locale === "en" ? "/try?lang=en" : "/try") : undefined;
  const returnTo = [params.from].flat().includes("try") ? undefined : safeAuthReturnPath(params.returnTo);
  const langSwitchHref = buildAuthLocaleHref("/register", {
    returnTo,
    tryContext,
    locale: locale === "en" ? "zh" : "en",
    includeDefaultZh: locale === "en",
  });
  const page = (
    <RegistrationView
      registrationClosed={registrationClosed}
      tryContext={tryContext}
      returnTo={returnTo}
      locale={locale}
      syncLocale={explicitLocale}
      langSwitchHref={langSwitchHref}
      tryHref={tryHref}
    />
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
