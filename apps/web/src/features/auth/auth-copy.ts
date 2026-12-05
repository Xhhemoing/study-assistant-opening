import { tryAuthHref, type TryContinuation } from "../opening/public-try/continuation";
import { safeAuthReturnPath } from "./auth-form-model";

export type AuthLocale = "zh" | "en";

export function parseExplicitAuthLocale(raw: string | string[] | undefined): AuthLocale | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "en") return "en";
  if (value === "zh") return "zh";
  return null;
}

export function parseAuthLocale(raw: string | string[] | undefined): AuthLocale {
  return parseExplicitAuthLocale(raw) ?? "zh";
}

export function withAuthLocaleQuery(href: string, locale: AuthLocale): string {
  if (locale !== "en") return href;
  const hashIndex = href.indexOf("#");
  const pathAndQuery = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : href.slice(hashIndex);
  const queryIndex = pathAndQuery.indexOf("?");
  const pathname = queryIndex === -1 ? pathAndQuery : pathAndQuery.slice(0, queryIndex);
  const query = new URLSearchParams(queryIndex === -1 ? "" : pathAndQuery.slice(queryIndex + 1));
  if (!query.has("lang")) {
    query.set("lang", "en");
  }
  const qs = query.toString();
  return `${pathname}${qs ? `?${qs}` : ""}${hash}`;
}

export function buildAuthLocaleHref(
  basePath: "/login" | "/register",
  params: {
    returnTo?: string | null;
    tryContext?: TryContinuation | null;
    locale: AuthLocale;
    includeDefaultZh?: boolean;
  },
): string {
  const { returnTo, tryContext = null, locale, includeDefaultZh = false } = params;
  const base = tryAuthHref(basePath, tryContext);
  const queryIndex = base.indexOf("?");
  const pathname = queryIndex === -1 ? base : base.slice(0, queryIndex);
  const query = new URLSearchParams(queryIndex === -1 ? "" : base.slice(queryIndex + 1));
  if (!tryContext) {
    const safeReturn = safeAuthReturnPath(returnTo);
    if (safeReturn) {
      query.set("returnTo", safeReturn);
    }
  }
  if (locale === "en") {
    query.set("lang", "en");
  } else if (includeDefaultZh) {
    query.set("lang", "zh");
  } else {
    query.delete("lang");
  }
  const qs = query.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export type AuthCopy = {
  locale: AuthLocale;
  homeAriaLabel: string;
  langSwitchAriaLabel: string;
  login: {
    title: string;
    tryDescription: string;
    defaultDescription: string;
    closedFooter: string;
    noAccountPrompt: string;
    createAccountLink: string;
  };
  register: {
    tryTitle: string;
    tryClosedDescription: string;
    tryOpenDescription: string;
    hasAccountPrompt: string;
    signInLink: string;
    storyTitleLine1: string;
    storyTitleLine2: string;
    storyLead: string;
    pillars: readonly [
      { title: string; description: string },
      { title: string; description: string },
      { title: string; description: string },
    ];
    cardTitle: string;
    cardLead: string;
    adultNotice: string;
  };
  form: {
    closedTitle: string;
    closedDescription: string;
    legendRegister: string;
    legendLogin: string;
    displayNameLabel: string;
    displayNameHint: string;
    emailLabel: string;
    passwordLabel: string;
    passwordHint: string;
    confirmPasswordLabel: string;
    showPasswordAriaLabel: string;
    hidePasswordAriaLabel: string;
    showConfirmPasswordAriaLabel: string;
    hideConfirmPasswordAriaLabel: string;
    adultConfirmationLabel: string;
    submitClosed: string;
    submitNavigating: string;
    submitRegistering: string;
    submitLoggingIn: string;
    submitRegister: string;
    submitLogin: string;
    statusTry: string;
    statusRegister: string;
    statusLogin: string;
    fallbackContinueLink: string;
    timeoutRegisterError: string;
    timeoutLoginError: string;
    networkError: string;
  };
};

const AUTH_COPY: Record<AuthLocale, AuthCopy> = {
  zh: {
    locale: "zh",
    homeAriaLabel: "AIstudy 首页",
    langSwitchAriaLabel: "Switch to English",
    login: {
      title: "欢迎回来",
      tryDescription: "登录后可接着查看刚才的错步诊断。",
      defaultDescription: "继续你的学习、探索和长期知识积累。",
      closedFooter: "当前版本仅对已有账户开放。",
      noAccountPrompt: "还没有账户？",
      createAccountLink: "创建账户",
    },
    register: {
      tryTitle: "创建账户",
      tryClosedDescription: "已有账户可以登录后继续。",
      tryOpenDescription: "注册后可接着查看刚才的错步诊断。",
      hasAccountPrompt: "已有账户？",
      signInLink: "登录",
      storyTitleLine1: "为好奇，",
      storyTitleLine2: "留一个位置。",
      storyLead: "从一个问题开始，把探索、笔记和练习连起来。让每次想明白的事，成为自己的积累。",
      pillars: [
        { title: "带着问题探索", description: "从好奇的地方出发，逐步梳理思路。" },
        { title: "把理解写进笔记", description: "留下线索与想法，接着上一次继续。" },
        { title: "用练习巩固所学", description: "在回忆和尝试中，找到下一步的方向。" },
      ],
      cardTitle: "创建你的学习空间",
      cardLead: "用一个账户，留下你的问题、笔记与练习。",
      adultNotice: "当前 Beta 仅面向年满 18 周岁的成人自主学习者开放，不采集出生日期。",
    },
    form: {
      closedTitle: "注册暂未开放",
      closedDescription: "当前版本仅对已有账户开放。",
      legendRegister: "注册信息",
      legendLogin: "登录信息",
      displayNameLabel: "显示名称",
      displayNameHint: "希望我们如何称呼你",
      emailLabel: "邮箱",
      passwordLabel: "密码",
      passwordHint: "使用 8–200 个字符，建议混合字母、数字和符号。",
      confirmPasswordLabel: "确认密码",
      showPasswordAriaLabel: "显示密码",
      hidePasswordAriaLabel: "隐藏密码",
      showConfirmPasswordAriaLabel: "显示确认密码",
      hideConfirmPasswordAriaLabel: "隐藏确认密码",
      adultConfirmationLabel: "我确认已年满 18 周岁（当前 Beta 仅面向 18+ 成人自主学习者开放，不采集出生日期）",
      submitClosed: "注册暂未开放",
      submitNavigating: "正在进入…",
      submitRegistering: "正在创建账户…",
      submitLoggingIn: "正在登录…",
      submitRegister: "创建账户",
      submitLogin: "登录",
      statusTry: "正在返回刚才的挑战。",
      statusRegister: "账户已创建，正在进入设置。",
      statusLogin: "登录成功，正在进入学习空间。",
      fallbackContinueLink: "若页面未跳转，点此继续",
      timeoutRegisterError: "请求超时，账户可能已创建，请先尝试登录",
      timeoutLoginError: "请求超时，请检查连接后重试",
      networkError: "无法连接到服务，请检查网络后重试",
    },
  },
  en: {
    locale: "en",
    homeAriaLabel: "AIstudy home",
    langSwitchAriaLabel: "Switch to 中文",
    login: {
      title: "Welcome back",
      tryDescription: "Sign in to continue reviewing your blind-spot check.",
      defaultDescription: "Continue your learning, exploration, and long-term mastery.",
      closedFooter: "This release is currently open to existing accounts only.",
      noAccountPrompt: "New here?",
      createAccountLink: "Create account",
    },
    register: {
      tryTitle: "Create account",
      tryClosedDescription: "Existing accounts can sign in to continue.",
      tryOpenDescription: "Create an account to continue reviewing your blind-spot check.",
      hasAccountPrompt: "Already have an account?",
      signInLink: "Sign in",
      storyTitleLine1: "Leave room",
      storyTitleLine2: "for curiosity.",
      storyLead: "Start with one question—connect exploration, notes, and practice so every insight compounds.",
      pillars: [
        { title: "Explore with a question", description: "Start from what sparks curiosity and untangle ideas step by step." },
        { title: "Turn clarity into notes", description: "Keep clues and takeaways together so you can pick up right where you left off." },
        { title: "Lock in understanding through practice", description: "Use recall and active attempts to surface what to learn next." },
      ],
      cardTitle: "Create your study space",
      cardLead: "One account to keep your questions, notes, and practice together.",
      adultNotice: "This beta is for autonomous adult learners (18+). Date of birth is never collected.",
    },
    form: {
      closedTitle: "Registration is currently closed",
      closedDescription: "This release is currently open to existing accounts only.",
      legendRegister: "Sign up details",
      legendLogin: "Sign in details",
      displayNameLabel: "Display name",
      displayNameHint: "What should we call you?",
      emailLabel: "Email",
      passwordLabel: "Password",
      passwordHint: "Use 8–200 characters with a mix of letters, numbers, and symbols.",
      confirmPasswordLabel: "Confirm password",
      showPasswordAriaLabel: "Show password",
      hidePasswordAriaLabel: "Hide password",
      showConfirmPasswordAriaLabel: "Show confirm password",
      hideConfirmPasswordAriaLabel: "Hide confirm password",
      adultConfirmationLabel: "I confirm I am 18 or older (this beta is open to adult learners 18+ only; date of birth is never collected)",
      submitClosed: "Registration is currently closed",
      submitNavigating: "Opening…",
      submitRegistering: "Creating account…",
      submitLoggingIn: "Signing in…",
      submitRegister: "Create account",
      submitLogin: "Sign in",
      statusTry: "Returning to your challenge.",
      statusRegister: "Account created. Opening onboarding.",
      statusLogin: "Signed in. Opening your study space.",
      fallbackContinueLink: "Continue",
      timeoutRegisterError: "Request timed out. Your account may already be created—try signing in first.",
      timeoutLoginError: "Request timed out. Check your connection and try again.",
      networkError: "Unable to reach the service. Check your connection and try again.",
    },
  },
};

export function getAuthCopy(locale: AuthLocale): AuthCopy {
  return AUTH_COPY[locale];
}
