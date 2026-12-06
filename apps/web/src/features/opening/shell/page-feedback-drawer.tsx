"use client";

import { Check, Copy, Download, FileJson, MessageSquarePlus, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { OpeningLocale } from "../opening-copy";
import { EscapePriority, useEscapeLayer } from "../v3/input/keyboard-system";
import { ui } from "../v3/ui/controls";
import { copyTextToClipboard } from "../../../lib/clipboard";

export type FeedbackCategory =
  | "performance"
  | "grading_or_hint"
  | "content_or_formula"
  | "other";

export type PageFeedbackContext = {
  pathname: string;
  locale: OpeningLocale;
  viewport: string;
  capturedAt: string;
};

export type PageFeedbackDiagnosticBundle = {
  kind: "aistudy-page-feedback";
  formatVersion: 1;
  capturedAt: string;
  context: {
    pathname: string;
    locale: OpeningLocale;
    viewport: string;
  };
  feedback: {
    category: FeedbackCategory;
    categoryLabel: string;
    observed: string;
    expected: string;
  };
  statusRow: string;
};

export const FEEDBACK_CATEGORIES: ReadonlyArray<{
  id: FeedbackCategory;
  zh: string;
  en: string;
}> = [
  { id: "performance", zh: "体验卡顿", en: "Slow or laggy" },
  { id: "grading_or_hint", zh: "判分或提示异常", en: "Grading or hint issue" },
  { id: "content_or_formula", zh: "内容或公式错误", en: "Content or formula error" },
  { id: "other", zh: "其他建议", en: "Other suggestion" },
];

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const SECRET_PARAM_RE = /\b(?:cookie|set-cookie|authorization|token|access_token|refresh_token|api[_-]?key|aistudy_session)\s*[:=]\s*[^\s;,&]+/gi;
const API_KEY_PREFIX_RE = /\b(?:sk|pk|ghp|gho|pat)-[A-Za-z0-9_-]{8,}\b/g;
const WINDOWS_ABS_PATH_RE = /\b[A-Za-z]:[\\/][^\s"'<>|]+/g;
const UNIX_HOME_PATH_RE = /\/(?:Users|home)\/[^\s"'<>|]+/g;
const URL_WITH_QUERY_OR_HASH_RE = /(https?:\/\/[^\s?#]+)[?#][^\s]*/gi;

const STATIC_ROUTE_SEGMENTS = new Set([
  "opening",
  "agent",
  "assistant",
  "cards",
  "courses",
  "escalations",
  "exam",
  "handouts",
  "study",
  "matrix",
  "span",
  "teachback",
  "cartridges",
  "stack-408",
  "new",
  "library",
  "map",
  "practice",
  "review",
  "search",
  "settings",
  "advanced",
  "ai",
  "connections",
  "export",
  "learning-test",
  "learning",
  "planning",
  "sprint",
  "suggestions",
  "today",
  "login",
  "onboarding",
  "register",
  "s",
  "try",
]);

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const MAX_FEEDBACK_TEXT_LENGTH = 2000;

export function feedbackCategoryLabel(category: FeedbackCategory, locale: OpeningLocale = "zh"): string {
  const found = FEEDBACK_CATEGORIES.find(item => item.id === category);
  return found ? found[locale] : FEEDBACK_CATEGORIES[0]![locale];
}

function safeDecodeUriComponent(value: string): string {
  let current = value;
  for (let pass = 0; pass < 2; pass += 1) {
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      break;
    }
  }
  return current;
}

/**
 * Safely percent-decode and strip query strings, fragments, hostnames, and local paths,
 * then collapse any non-allowlisted dynamic route segment to ":param".
 */
export function sanitizeFeedbackPathname(rawPathname: string): string {
  const trimmed = rawPathname.trim();
  if (!trimmed) return "/";
  let pathOnly = trimmed;
  if (/^https?:\/\//i.test(pathOnly)) {
    try {
      pathOnly = new URL(pathOnly).pathname;
    } catch {
      return "/";
    }
  }
  pathOnly = pathOnly.split(/[?#]/, 1)[0] ?? "/";
  const decodedPath = safeDecodeUriComponent(pathOnly).split(/[?#]/, 1)[0] ?? "/";
  if (/^[A-Za-z]:[\\/]/.test(decodedPath) || /^\/(?:Users|home)(?:\/|$)/i.test(decodedPath.replaceAll("\\", "/"))) {
    return "/";
  }
  const normalized = decodedPath.replaceAll("\\", "/").replace(/\/{2,}/g, "/");
  const segments = normalized
    .split("/")
    .filter(Boolean)
    .map(segment => {
      const decodedSegment = safeDecodeUriComponent(segment);
      return STATIC_ROUTE_SEGMENTS.has(decodedSegment) ? decodedSegment : ":param";
    });
  return segments.length ? `/${segments.join("/")}` : "/";
}

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const disallowed =
      (code >= 0x00 && code <= 0x08)
      || code === 0x0b
      || code === 0x0c
      || (code >= 0x0e && code <= 0x1f)
      || code === 0x7f;
    if (!disallowed) out += value[i]!;
  }
  return out;
}

/** Redact accidental emails, UUIDs, tokens, cookies, URL query/hash, and local absolute paths from text. */
export function sanitizeFeedbackText(raw: string): string {
  return stripControlChars(
    raw
      .replace(URL_WITH_QUERY_OR_HASH_RE, "$1")
      .replace(BEARER_RE, "[redacted]")
      .replace(SECRET_PARAM_RE, "[redacted]")
      .replace(API_KEY_PREFIX_RE, "[redacted]")
      .replace(EMAIL_RE, "[redacted]")
      .replace(UUID_RE, "[redacted]")
      .replace(WINDOWS_ABS_PATH_RE, "[redacted]")
      .replace(UNIX_HOME_PATH_RE, "[redacted]"),
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FEEDBACK_TEXT_LENGTH);
}

export function capturePageFeedbackContext(input: {
  pathname: string;
  locale: OpeningLocale;
  viewportWidth?: number;
  viewportHeight?: number;
  capturedAt?: string;
}): PageFeedbackContext {
  const width = typeof input.viewportWidth === "number" && Number.isFinite(input.viewportWidth) && input.viewportWidth > 0
    ? Math.round(input.viewportWidth)
    : null;
  const height = typeof input.viewportHeight === "number" && Number.isFinite(input.viewportHeight) && input.viewportHeight > 0
    ? Math.round(input.viewportHeight)
    : null;
  const parsedDate = input.capturedAt && Number.isFinite(Date.parse(input.capturedAt))
    ? new Date(input.capturedAt).toISOString()
    : new Date().toISOString();
  return {
    pathname: sanitizeFeedbackPathname(input.pathname),
    locale: input.locale,
    viewport: width && height ? `${width} x ${height}` : "unknown",
    capturedAt: parsedDate,
  };
}

function escapeStatusCell(value: string): string {
  return sanitizeFeedbackText(value).replaceAll("|", "／");
}

export function formatStatusFeedbackRow(input: {
  context: PageFeedbackContext;
  category: FeedbackCategory;
  observed: string;
  expected: string;
}): string {
  const date = input.context.capturedAt.slice(0, 10);
  const categoryZh = feedbackCategoryLabel(input.category, "zh");
  const entry = `${sanitizeFeedbackPathname(input.context.pathname)}（${categoryZh}）`;
  const observed = escapeStatusCell(input.observed);
  const expected = escapeStatusCell(input.expected);
  return `${date} | ${entry} | ${observed} | ${expected}`;
}

export function buildFeedbackTriageBundle(input: {
  context: PageFeedbackContext;
  category: FeedbackCategory;
  observed: string;
  expected: string;
}): PageFeedbackDiagnosticBundle {
  const safeContext: PageFeedbackContext = {
    pathname: sanitizeFeedbackPathname(input.context.pathname),
    locale: input.context.locale,
    viewport: input.context.viewport,
    capturedAt: input.context.capturedAt,
  };
  const observed = sanitizeFeedbackText(input.observed);
  const expected = sanitizeFeedbackText(input.expected);
  const statusRow = formatStatusFeedbackRow({
    context: safeContext,
    category: input.category,
    observed,
    expected,
  });
  return {
    kind: "aistudy-page-feedback",
    formatVersion: 1,
    capturedAt: safeContext.capturedAt,
    context: {
      pathname: safeContext.pathname,
      locale: safeContext.locale,
      viewport: safeContext.viewport,
    },
    feedback: {
      category: input.category,
      categoryLabel: feedbackCategoryLabel(input.category, safeContext.locale),
      observed,
      expected,
    },
    statusRow,
  };
}

const DRAWER_COPY = {
  zh: {
    title: "反馈此页",
    closeLabel: "关闭反馈抽屉",
    subtitle: "仅在本地整理脱敏信息，不会自动上传。",
    contextHeading: "自动附带的页面信息（已脱敏）",
    privacyNote: "仅含页面路径、语言、窗口尺寸与时间，不会包含地址参数、登录凭证、邮箱或本机路径。",
    pathLabel: "路径",
    localeLabel: "语言",
    viewportLabel: "窗口",
    categoryLabel: "问题分类",
    observedLabel: "遇到了什么现象",
    observedPlaceholder: "例如：点击提交答案后页面停住超过 3 秒，没有出现批改结果…",
    expectedLabel: "期望怎样表现",
    expectedPlaceholder: "例如：期望 1 秒内给出明确判分，并标出出错步骤…",
    missingError: "请先填写“现象”和“期望”，再复制或下载反馈。",
    copyStatusRow: "复制 STATUS 反馈行",
    copiedStatusRow: "已复制反馈行",
    copyJson: "复制脱敏 JSON",
    copiedJson: "已复制脱敏 JSON",
    downloadJson: "下载 JSON",
    downloadedJson: "已下载脱敏 JSON 诊断包。",
    clipboardUnavailable: "当前浏览器无法直接复制，请从下方预览区手动复制。",
    previewLabel: "STATUS 反馈行预览",
  },
  en: {
    title: "Page feedback",
    closeLabel: "Close feedback drawer",
    subtitle: "Prepared locally with sensitive details removed; nothing is uploaded automatically.",
    contextHeading: "Auto-captured page context (sanitized)",
    privacyNote: "Includes only route path, language, viewport size, and timestamp—never query parameters, cookies, tokens, emails, or local paths.",
    pathLabel: "Path",
    localeLabel: "Language",
    viewportLabel: "Viewport",
    categoryLabel: "Category",
    observedLabel: "What happened",
    observedPlaceholder: "e.g. Submitting an answer froze for over 3 seconds without showing feedback…",
    expectedLabel: "What you expected",
    expectedPlaceholder: "e.g. Clear grading within 1 second highlighting the first mistake…",
    missingError: "Please fill in both what happened and what you expected first.",
    copyStatusRow: "Copy STATUS row",
    copiedStatusRow: "STATUS row copied",
    copyJson: "Copy diagnostic JSON",
    copiedJson: "JSON copied",
    downloadJson: "Download JSON",
    downloadedJson: "Sanitized JSON diagnostic bundle downloaded.",
    clipboardUnavailable: "Clipboard access is unavailable here; copy from the preview below.",
    previewLabel: "STATUS row preview",
  },
} as const;

export function PageFeedbackDrawer({
  open,
  onClose,
  pathname,
  locale,
}: {
  open: boolean;
  onClose: () => void;
  pathname: string;
  locale: OpeningLocale;
}) {
  const copy = DRAWER_COPY[locale];
  const titleId = useId();
  const categoryGroupId = useId();
  const observedId = useId();
  const expectedId = useId();

  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const observedRef = useRef<HTMLTextAreaElement | null>(null);
  const expectedRef = useRef<HTMLTextAreaElement | null>(null);

  const [category, setCategory] = useState<FeedbackCategory>("performance");
  const [observed, setObserved] = useState("");
  const [expected, setExpected] = useState("");
  const [validationError, setValidationError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [copiedAction, setCopiedAction] = useState<"status" | "json" | null>(null);
  const [context, setContext] = useState<PageFeedbackContext>(() =>
    capturePageFeedbackContext({ pathname, locale }),
  );

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setValidationError("");
    setStatusNotice("");
    setCopiedAction(null);
    queueMicrotask(() => {
      closeButtonRef.current?.focus();
    });
    return () => {
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      if (target?.isConnected) {
        target.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setContext(
      capturePageFeedbackContext({
        pathname,
        locale,
        viewportWidth: typeof window !== "undefined" ? window.innerWidth : undefined,
        viewportHeight: typeof window !== "undefined" ? window.innerHeight : undefined,
      }),
    );
  }, [open, pathname, locale]);

  useEscapeLayer(EscapePriority.OVERLAY_MODAL_OR_SHEET, open, onClose);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
        element => element.tabIndex >= 0 && !element.hasAttribute("hidden"),
      );
      if (!focusables.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      const inside = Boolean(active && dialog.contains(active));
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const bundle = useMemo(
    () => buildFeedbackTriageBundle({ context, category, observed, expected }),
    [context, category, observed, expected],
  );

  if (!open) return null;

  function validateInputs(): boolean {
    const cleanObserved = sanitizeFeedbackText(observed);
    const cleanExpected = sanitizeFeedbackText(expected);
    if (!cleanObserved || !cleanExpected) {
      setValidationError(copy.missingError);
      setStatusNotice("");
      if (!cleanObserved) observedRef.current?.focus();
      else expectedRef.current?.focus();
      return false;
    }
    setValidationError("");
    return true;
  }

  async function copyText(text: string, action: "status" | "json") {
    if (!validateInputs()) return;
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      setCopiedAction(null);
      setStatusNotice(
        action === "json"
          ? locale === "en"
            ? "Clipboard is unavailable; use Download JSON instead."
            : "当前浏览器不支持自动复制，请直接点击「下载 JSON」。"
          : copy.clipboardUnavailable,
      );
      return;
    }
    setCopiedAction(action);
    setStatusNotice(action === "status" ? copy.copiedStatusRow : copy.copiedJson);
  }

  function downloadDiagnosticJson() {
    if (!validateInputs()) return;
    const payload = `${JSON.stringify(bundle, null, 2)}\n`;
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    let url = "";
    try {
      url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `aistudy-feedback-${bundle.capturedAt.slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setCopiedAction(null);
      setStatusNotice(copy.downloadedJson);
    } catch {
      setCopiedAction(null);
      setStatusNotice(
        locale === "en"
          ? "Download failed; try copying the diagnostic JSON instead."
          : "下载 JSON 失败，请尝试复制或稍后重试。",
      );
    } finally {
      if (url) {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end sm:items-stretch">
      <div
        aria-hidden="true"
        data-feedback-backdrop="true"
        onClick={onClose}
        className="fixed inset-0 bg-ink/25 backdrop-blur-[2px]"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        data-state="open"
        aria-labelledby={titleId}
        className="glass relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-sheet border border-line bg-bg text-text shadow-overlay outline-none sm:m-2 sm:max-h-none sm:w-[min(440px,calc(100vw-16px))] sm:rounded-panel"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold tracking-tight text-text">
              <MessageSquarePlus size={17} aria-hidden="true" className="shrink-0 text-accent" />
              <span className="truncate">{copy.title}</span>
            </h2>
            <p className="mt-0.5 text-xs leading-5 text-text-2">{copy.subtitle}</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={copy.closeLabel}
            className={ui.iconSm}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-card border border-line bg-surface p-3.5">
            <p className="text-xs font-medium text-text">{copy.contextHeading}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs leading-5">
              <dt className="text-text-3">{copy.pathLabel}</dt>
              <dd className="truncate font-mono text-text-2" data-feedback-context="pathname">{context.pathname}</dd>
              <dt className="text-text-3">{copy.localeLabel}</dt>
              <dd className="font-mono text-text-2" data-feedback-context="locale">{context.locale}</dd>
              <dt className="text-text-3">{copy.viewportLabel}</dt>
              <dd className="font-mono tabular-nums text-text-2" data-feedback-context="viewport">{context.viewport}</dd>
            </dl>
            <p className="mt-2 text-xs leading-5 text-text-3">{copy.privacyNote}</p>
          </div>

          <div>
            <p id={categoryGroupId} className="mb-2 text-sm font-medium text-text">
              {copy.categoryLabel}
            </p>
            <div role="radiogroup" aria-labelledby={categoryGroupId} className="grid grid-cols-2 gap-2">
              {FEEDBACK_CATEGORIES.map(item => {
                const selected = category === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setCategory(item.id)}
                    className={`min-h-10 rounded-ctl border px-3 py-2 text-left text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none ${
                      selected
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-surface text-text-2 hover:border-line-strong hover:text-text"
                    }`}
                  >
                    {item[locale]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={observedId} className="text-sm font-medium text-text">
              {copy.observedLabel}
            </label>
            <textarea
              ref={observedRef}
              id={observedId}
              rows={3}
              value={observed}
              onChange={event => {
                setObserved(event.target.value);
                if (validationError) setValidationError("");
              }}
              placeholder={copy.observedPlaceholder}
              maxLength={MAX_FEEDBACK_TEXT_LENGTH}
              className="w-full resize-y rounded-ctl border border-line-strong bg-surface px-3 py-2 text-sm leading-6 text-text placeholder:text-text-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={expectedId} className="text-sm font-medium text-text">
              {copy.expectedLabel}
            </label>
            <textarea
              ref={expectedRef}
              id={expectedId}
              rows={2}
              value={expected}
              onChange={event => {
                setExpected(event.target.value);
                if (validationError) setValidationError("");
              }}
              placeholder={copy.expectedPlaceholder}
              maxLength={MAX_FEEDBACK_TEXT_LENGTH}
              className="w-full resize-y rounded-ctl border border-line-strong bg-surface px-3 py-2 text-sm leading-6 text-text placeholder:text-text-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
            />
          </div>

          {validationError ? (
            <p role="alert" className="rounded-ctl border border-danger/30 bg-danger-soft px-3 py-2 text-xs leading-5 text-danger">
              {validationError}
            </p>
          ) : null}

          {statusNotice ? (
            <p role="status" className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-xs leading-5 text-text">
              {statusNotice}
            </p>
          ) : null}

          <div className="rounded-card border border-line bg-surface-2/70 p-3">
            <p className="text-xs font-medium text-text-2">{copy.previewLabel}</p>
            <p className="mt-1 break-all font-mono text-xs leading-5 text-text-2" data-feedback-status-preview="true">
              {bundle.statusRow}
            </p>
          </div>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-surface/80 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void copyText(bundle.statusRow, "status")}
            className={`${ui.primary} flex-1`}
          >
            {copiedAction === "status" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            <span>{copiedAction === "status" ? copy.copiedStatusRow : copy.copyStatusRow}</span>
          </button>
          <button
            type="button"
            onClick={() => void copyText(`${JSON.stringify(bundle, null, 2)}\n`, "json")}
            className={ui.secondary}
          >
            {copiedAction === "json" ? <Check size={15} aria-hidden="true" /> : <FileJson size={15} aria-hidden="true" />}
            <span>{copiedAction === "json" ? copy.copiedJson : copy.copyJson}</span>
          </button>
          <button
            type="button"
            onClick={downloadDiagnosticJson}
            className={ui.quiet}
          >
            <Download size={15} aria-hidden="true" />
            <span>{copy.downloadJson}</span>
          </button>
        </footer>
      </section>
    </div>
  );
}
