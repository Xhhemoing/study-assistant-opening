import type { AuthLocale } from "./auth-copy";

export const ADULT_CONFIRMATION_LABEL =
  "我确认已年满 18 周岁（当前 Beta 仅面向 18+ 成人自主学习者开放，不采集出生日期）";
export const ADULT_CONFIRMATION_ERROR = "请先确认已年满 18 周岁后再创建账户";

export type LoginInput = { email: string; password: string };
export type RegisterInput = LoginInput & {
  activationCode?: string;
  displayName: string;
  confirmPassword: string | undefined;
  adultConfirmed: boolean;
};

export type FormErrors = Partial<Record<keyof RegisterInput, string>>;

const VALIDATION_COPY: Record<AuthLocale, {
  invalidEmail: string;
  missingPassword: string;
  missingDisplayName: string;
  shortPassword: string;
  passwordMismatch: string;
  adultRequired: string;
}> = {
  zh: {
    invalidEmail: "请输入有效的邮箱地址",
    missingPassword: "请输入密码",
    missingDisplayName: "请输入显示名称",
    shortPassword: "密码至少需要 8 个字符",
    passwordMismatch: "两次输入的密码不一致",
    adultRequired: ADULT_CONFIRMATION_ERROR,
  },
  en: {
    invalidEmail: "Please enter a valid email address",
    missingPassword: "Please enter your password",
    missingDisplayName: "Please enter a display name",
    shortPassword: "Password must be at least 8 characters",
    passwordMismatch: "Passwords do not match",
    adultRequired: "Please confirm you are 18 or older before creating an account",
  },
};

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function validateLoginInput(input: LoginInput, locale: AuthLocale = "zh"): FormErrors {
  const copy = VALIDATION_COPY[locale];
  const errors: FormErrors = {};
  if (!isEmail(input.email.trim())) errors.email = copy.invalidEmail;
  if (!input.password) errors.password = copy.missingPassword;
  return errors;
}

export function validateRegisterInput(input: RegisterInput, locale: AuthLocale = "zh"): FormErrors {
  const copy = VALIDATION_COPY[locale];
  const errors = validateLoginInput(input, locale);
  if (input.activationCode !== undefined && !input.activationCode.trim()) {
    errors.activationCode = locale === "en" ? "Enter your activation code" : "请输入激活码";
  }
  if (!input.displayName.trim()) errors.displayName = copy.missingDisplayName;
  if (input.password.length < 8) errors.password = copy.shortPassword;
  if ((input.activationCode === undefined || input.confirmPassword !== undefined) && input.confirmPassword !== input.password) {
    errors.confirmPassword = copy.passwordMismatch;
  }
  if (!input.adultConfirmed) {
    errors.adultConfirmed = copy.adultRequired;
  }
  return errors;
}
/** Accept only local return destinations, including their query and fragment. */
export function safeAuthReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null;
  try {
    const decoded = decodeURIComponent(value);
    if (decoded.startsWith("//") || decoded.includes("\\") || [...decoded].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return null;
    const url = new URL(value, "https://aistudy.invalid");
    if (url.origin !== "https://aistudy.invalid" || url.pathname.startsWith("//") || /^\/(login|register)\/?$/.test(url.pathname)) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

export function loginHrefForReturn(value: string): string {
  const destination = safeAuthReturnPath(value);
  if (!destination) return "/login";
  const locale = new URL(destination, "https://aistudy.invalid").searchParams.get("lang");
  const language = locale === "en" || locale === "zh" ? `&lang=${locale}` : "";
  return `/login?returnTo=${encodeURIComponent(destination)}${language}`;
}

const AUTH_ERROR_COPY: Record<AuthLocale, Record<string, string>> = {
  zh: {
    INVALID_CREDENTIALS: "邮箱或密码不正确",
    CONFLICT: "该邮箱已注册，请直接登录",
    VALIDATION: "请检查填写内容后重试",
    FORBIDDEN: "请求来源不受信任，请刷新页面后重试",
  },
  en: {
    INVALID_CREDENTIALS: "Incorrect email or password",
    PASS_CODE_ALREADY_USED: "This activation code has already been used.",
    PASS_CODE_INVALID: "Check your activation code and try again.",
    CONFLICT: "This email is already registered. Please sign in instead.",
    VALIDATION: "Please check your details and try again.",
    FORBIDDEN: "Untrusted request origin. Please refresh the page and try again.",
    RATE_LIMITED: "Too many attempts. Please wait a moment and try again.",
  },
};

const AUTH_FALLBACK_ERROR: Record<AuthLocale, string> = {
  zh: "暂时无法完成请求，请稍后重试",
  en: "Unable to complete your request right now. Please try again shortly.",
};

/** Server auth messages are English/internal; show localized copy keyed by the error code. */
export function authServerErrorMessage(body: unknown, locale: AuthLocale = "zh"): string {
  const error = body && typeof body === "object" && "error" in body ? (body as { error?: { code?: unknown; message?: unknown } }).error : undefined;
  const code = typeof error?.code === "string" ? error.code : "";
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  const localized = AUTH_ERROR_COPY[locale][code];
  if (localized) return localized;
  // Rate-limit / availability errors already carry localized server copy in Chinese.
  if (locale === "zh" && message && /[\u4e00-\u9fff]/.test(message)) return message;
  return AUTH_FALLBACK_ERROR[locale];
}
