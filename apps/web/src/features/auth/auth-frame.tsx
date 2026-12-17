import type { ReactNode } from "react";
import { TransitionLink as Link } from "../opening/v3/motion/view-transition";
import { getAuthCopy, type AuthLocale } from "./auth-copy";

export function AuthFrame({
  title,
  description,
  titleId,
  children,
  footer,
  tryHref,
  locale = "zh",
  langSwitchHref,
}: {
  title: string;
  description: string;
  titleId: string;
  children: ReactNode;
  footer: ReactNode;
  tryHref?: string;
  locale?: AuthLocale;
  langSwitchHref?: string;
}) {
  const copy = getAuthCopy(locale);
  return (
    <main data-ui="v3" data-skin="frost" data-corner="round" className="app-backdrop flex min-h-dvh items-center justify-center bg-bg px-5 py-10 text-text">
      <div className="desk-mat w-full max-w-[412px] motion-safe:animate-enter">
        <section className="desk-sheet w-full p-6 sm:p-7" aria-labelledby={titleId}>
          <div className="flex items-center justify-between gap-3">
            <Link className="inline-flex items-center gap-2.5 rounded-lg text-sm font-semibold text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface" href="/"><span className="keycap-ink inline-flex size-8 items-center justify-center rounded-lg text-xs" aria-hidden="true">AI</span>AIstudy</Link>
            {langSwitchHref ? (
              <Link
                href={langSwitchHref}
                hrefLang={locale === "en" ? "zh-CN" : "en"}
                aria-label={copy.langSwitchAriaLabel}
                className="inline-flex min-h-9 items-center gap-1 rounded-ctl border border-line bg-surface-2/70 px-2.5 py-1 text-xs transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                <span className={locale === "zh" ? "font-semibold text-text" : "text-text-2"}>中文</span>
                <span aria-hidden="true" className="text-text-3">/</span>
                <span className={locale === "en" ? "font-semibold text-text" : "text-text-2"}>EN</span>
              </Link>
            ) : null}
          </div>
          <header className="mb-6 mt-7"><h1 id={titleId} className="font-serif text-2xl font-semibold tracking-tight text-text">{title}</h1><p className="mt-2 text-sm leading-6 text-text-2">{description}</p></header>
          {children}
          <div className="mt-6 space-y-2 border-t border-line pt-4 text-xs leading-5 text-text-2">
            <div>{footer}</div>
            {tryHref ? (
              <div>
                <Link href={tryHref} className="font-medium text-text-2 underline decoration-line-strong underline-offset-4 hover:text-text">
                  {locale === "en" ? "Or try the interactive demo without signing in →" : "或者先免登录体验交互排错与工作台 →"}
                </Link>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </main>
  );
}
