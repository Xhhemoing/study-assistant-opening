"use client";

import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { recordTryVisit } from "../opening/public-try/handoff-client";
import { setOpeningLocale } from "../opening/opening-copy";
import { continuedTryHref, type TryContinuation } from "../opening/public-try/continuation";
import { getAuthCopy, withAuthLocaleQuery, type AuthLocale } from "./auth-copy";
import {
  authServerErrorMessage,
  safeAuthReturnPath,
  type FormErrors,
  validateLoginInput,
  validateRegisterInput,
} from "./auth-form-model";

type AuthMode = "login" | "register";

type PassRegistrationConfig = Readonly<{
  code: string;
  checkoutUrl?: string | null;
  contactWechat?: string | null;
}>;

const PassContext = createContext<PassRegistrationConfig | null>(null);

export function PassRegistration({
  initialCode,
  checkoutUrl,
  contactWechat,
  children,
}: {
  initialCode: string;
  checkoutUrl?: string | null;
  contactWechat?: string | null;
  children: ReactNode;
}) {
  return (
    <PassContext.Provider value={{ code: initialCode, checkoutUrl, contactWechat }}>
      {children}
    </PassContext.Provider>
  );
}

function ActivationCodeField({ locale, error }: { locale: AuthLocale; error?: string }) {
  const config = useContext(PassContext);
  useEffect(() => { recordTryVisit("registeredPage"); }, []);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  if (config === null) return null;
  const isEn = locale === "en";
  return (
    <div className="space-y-2">
      <Field
        name="activationCode"
        label={isEn ? "Sprint pass activation code" : "激活码 / 冲刺卡密"}
        defaultValue={config.code}
        error={error}
        autoComplete="off"
        maxLength={512}
        hint={
          isEn
            ? "Paste your ASP1.* trial code (3 free handwritten draft diagnoses) or one-time sprint pass."
            : "已有激活码？粘贴以 ASP1. 开头的卡密。体验码可核对 3 次手写草稿。"
        }
      />
      {config.checkoutUrl || config.contactWechat ? (
        <div className="flex flex-wrap items-center gap-x-3 text-sm leading-5 text-text-2">
          <span>{isEn ? "Need a code?" : "还没有码？"}</span>
          {config.checkoutUrl ? (
            <a
              href={config.checkoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-4 hover:opacity-90"
            >
              {isEn ? "Get a 21-day pass" : "购买 21 天冲刺卡"}
            </a>
          ) : null}
          {config.contactWechat ? (
            <button type="button" className="min-h-11 break-all text-left text-accent underline underline-offset-4"
              onClick={async () => {
                try { await navigator.clipboard.writeText(config.contactWechat!); setCopyState("copied"); }
                catch { setCopyState("manual"); }
              }}>
              {isEn ? "Copy WeChat ID for a trial" : "复制微信号领体验码"} · {config.contactWechat}
            </button>
          ) : null}
          {copyState !== "idle" && <span role="status">{copyState === "copied"
            ? isEn ? "WeChat ID copied" : "已复制微信号"
            : isEn ? "Select and copy the ID above" : "请手动复制上方微信号"}</span>}
          {config.checkoutUrl && !isEn && <span className="text-xs">买断不自动续费，3 天内判题有数学错误凭截图全退。</span>}
        </div>
      ) : null}
    </div>
  );
}

function AuthLocaleSync({ locale }: { locale: AuthLocale }) {
  useEffect(() => {
    setOpeningLocale(locale);
  }, [locale]);
  return null;
}

export function AuthForm({ mode, returnTo, tryContext, registrationClosed = false, locale = "zh", syncLocale }: {
  mode: AuthMode;
  returnTo?: string | string[] | null;
  tryContext?: TryContinuation | null;
  registrationClosed?: boolean;
  locale?: AuthLocale;
  syncLocale?: AuthLocale | null;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [navigationTarget, setNavigationTarget] = useState<string | null>(null);
  const requestPending = useRef(false);
  const closed = mode === "register" && registrationClosed;
  const copy = getAuthCopy(locale).form;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (closed || requestPending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const rawAdultConfirmed = data.get("adultConfirmed");
    const activationCode = data.get("activationCode");
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const input = {
      displayName: typeof activationCode === "string" || tryContext ? email.split("@")[0]!.slice(0, 120) : String(data.get("displayName") ?? ""),
      email,
      password,
      confirmPassword: typeof activationCode === "string" ? undefined : String(data.get("confirmPassword") ?? ""),
      activationCode: typeof activationCode === "string" ? activationCode.trim() : undefined,
      adultConfirmed: rawAdultConfirmed === "on" || rawAdultConfirmed === "true" || rawAdultConfirmed === "1",
    };
    const nextErrors = mode === "register"
      ? validateRegisterInput(input, locale)
      : validateLoginInput(input, locale);

    setErrors(nextErrors);
    setServerError("");
    const firstInvalid = (["activationCode", "displayName", "email", "password", "confirmPassword", "adultConfirmed"] as const)
      .find(name => nextErrors[name]);
    if (firstInvalid) {
      (form.elements.namedItem(firstInvalid) as HTMLInputElement | null)?.focus();
      return;
    }

    requestPending.current = true;
    setSubmitting(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    let authenticated = false;
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "register"
            ? {
                email: input.email,
                password: input.password,
                displayName: input.displayName,
                adultConfirmed: true,
                activationCode: input.activationCode,
              }
            : { email: input.email, password: input.password },
        ),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(error => {
          if (controller.signal.aborted) throw error;
          return null;
        });
        setServerError(authServerErrorMessage(body, locale));
        return;
      }
      authenticated = true;
      const destination = safeAuthReturnPath(returnTo);
      const target = tryContext ? withAuthLocaleQuery(continuedTryHref(tryContext, mode), locale)
        : mode === "register" && !destination?.startsWith("/opening/") ? "/onboarding" : destination ?? "/";
      setNavigationTarget(target);
      router.replace(target);
      router.refresh();
    } catch {
      // Authentication already succeeded. The normal link below recovers a
      // stalled/failed client transition without submitting credentials again.
      if (authenticated) return;
      setServerError(controller.signal.aborted
        ? mode === "register"
          ? copy.timeoutRegisterError
          : copy.timeoutLoginError
        : copy.networkError);
    } finally {
      clearTimeout(timeout);
      if (!authenticated) {
        requestPending.current = false;
        setSubmitting(false);
      }
    }
  }

  const resolvedSyncLocale: AuthLocale | null = syncLocale !== undefined
    ? syncLocale
    : locale === "en"
      ? "en"
      : null;

  return (
    <form onSubmit={handleSubmit} aria-busy={submitting && !navigationTarget} noValidate>
      {resolvedSyncLocale ? <AuthLocaleSync locale={resolvedSyncLocale} /> : null}
      {closed ? (
        <div id="registration-status" className="well-recessed mb-6 rounded-card p-4">
          <p className="text-sm font-medium text-text">{copy.closedTitle}</p>
          <p className="mt-1 text-sm leading-6 text-text-2">{copy.closedDescription}</p>
        </div>
      ) : null}
      <fieldset className="min-w-0 space-y-4" disabled={closed || submitting} aria-describedby={closed ? "registration-status" : undefined}>
        <legend className="sr-only">{mode === "register" ? copy.legendRegister : copy.legendLogin}</legend>
        {mode === "register" && !closed ? <ActivationCodeField locale={locale} error={errors.activationCode} /> : null}
        {mode === "register" && !tryContext ? <PassContext.Consumer>{pass => pass ? null : (
          <Field label={copy.displayNameLabel} name="displayName" error={errors.displayName} autoComplete="name" maxLength={120} hint={copy.displayNameHint} />
        )}</PassContext.Consumer> : null}
        <Field label={copy.emailLabel} name="email" type="email" error={errors.email} autoComplete="email" maxLength={320} />
        <Field
          label={copy.passwordLabel}
          name="password"
          type="password"
          error={errors.password}
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          maxLength={200}
          minLength={mode === "register" ? 8 : 1}
          hint={mode === "register" ? copy.passwordHint : undefined}
          showLabel={copy.showPasswordAriaLabel}
          hideLabel={copy.hidePasswordAriaLabel}
        />
        {mode === "register" ? <PassContext.Consumer>{pass => pass ? null : (
          <Field
            label={copy.confirmPasswordLabel}
            name="confirmPassword"
            type="password"
            error={errors.confirmPassword}
            autoComplete="new-password"
            maxLength={200}
            showLabel={copy.showConfirmPasswordAriaLabel}
            hideLabel={copy.hideConfirmPasswordAriaLabel}
          />
        )}</PassContext.Consumer> : null}
        {mode === "register" ? (
          <div className="grid gap-1.5">
            <label
              htmlFor="auth-adultConfirmed"
              className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-ctl border bg-surface px-3.5 py-2.5 text-sm leading-6 text-text transition-colors duration-150 ease-out-strong hover:border-text-3/60 has-[:disabled]:cursor-not-allowed has-[:disabled]:bg-surface-2 has-[:disabled]:text-text-3 motion-reduce:transition-none ${errors.adultConfirmed ? "border-danger" : "border-line-strong"}`}
            >
              <input
                id="auth-adultConfirmed"
                name="adultConfirmed"
                type="checkbox"
                required
                aria-invalid={Boolean(errors.adultConfirmed)}
                aria-describedby={errors.adultConfirmed ? "auth-adultConfirmed-error" : undefined}
                className="mt-1 size-4 shrink-0 rounded border-line-strong accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed"
              />
              <span>{copy.adultConfirmationLabel}</span>
            </label>
            {errors.adultConfirmed ? (
              <p id="auth-adultConfirmed-error" className="text-sm leading-5 text-danger" role="alert">
                {errors.adultConfirmed}
              </p>
            ) : null}
          </div>
        ) : null}
        {serverError ? <p className="rounded-ctl border border-danger/30 bg-danger-soft p-3 text-sm leading-6 text-danger" role="alert">{serverError}</p> : null}
        <button
          className="keycap-ink inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-ctl px-4 py-2.5 text-sm font-medium transition-[background-color,box-shadow,transform] duration-150 ease-out-strong hover:bg-ink/92 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-text-3 disabled:[box-shadow:none] motion-reduce:transition-none"
          type="submit"
          disabled={closed || submitting}
        >
          {submitting ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" size={18} /> : null}
          {closed ? copy.submitClosed : navigationTarget ? copy.submitNavigating : submitting ? (mode === "register" ? copy.submitRegistering : copy.submitLoggingIn) : (mode === "register" ? copy.submitRegister : copy.submitLogin)}
          {!submitting && !closed ? <ArrowRight aria-hidden="true" size={18} /> : null}
        </button>
      </fieldset>
      {navigationTarget ? <div className="mt-4 text-sm leading-6 text-text-2">
        <p role="status">{tryContext ? copy.statusTry : mode === "register" ? copy.statusRegister : copy.statusLogin}</p>
        <a className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" href={navigationTarget}>{copy.fallbackContinueLink}</a>
      </div> : null}
    </form>
  );
}

function Field({ label, name, type = "text", error, autoComplete, maxLength, minLength, hint, showLabel, hideLabel, defaultValue }: {
  defaultValue?: string;
  label: string;
  name: string;
  type?: string;
  error?: string;
  autoComplete: string;
  maxLength: number;
  minLength?: number;
  hint?: string;
  showLabel?: string;
  hideLabel?: string;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = `auth-${name}`;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const isPassword = type === "password";
  return (
    <div className="grid gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-text">{label}</label>
      <div className="relative">
        <input
          className={`min-h-11 w-full min-w-0 rounded-ctl border bg-surface px-3.5 py-2.5 text-base text-text [box-shadow:var(--field-shadow)] transition-[border-color,box-shadow] duration-150 ease-out-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-3 md:text-sm ${isPassword ? "pr-12" : ""} ${error ? "border-danger" : "border-line-strong"}`}
          id={inputId}
          name={name}
          defaultValue={defaultValue}
          type={isPassword && visible ? "text" : type}
          autoComplete={autoComplete}
          required
          maxLength={maxLength}
          minLength={minLength}
          aria-invalid={Boolean(error)}
          aria-describedby={[hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined}
        />
        {isPassword ? (
          <button
            className="absolute inset-y-0 right-0 flex min-h-11 w-11 items-center justify-center rounded-r-ctl text-text-2 transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:text-text-3"
            type="button"
            aria-label={visible ? (hideLabel ?? `隐藏${label}`) : (showLabel ?? `显示${label}`)}
            aria-pressed={visible}
            aria-controls={inputId}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        ) : null}
      </div>
      {hint ? <p id={hintId} className="text-xs leading-5 text-text-3">{hint}</p> : null}
      {error ? <p id={errorId} className="text-sm leading-5 text-danger">{error}</p> : null}
    </div>
  );
}
