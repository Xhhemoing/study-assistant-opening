import type { ReactNode } from "react";
import { ThemeToggleButton } from "../opening/shell/theme-toggle-button";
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
    <main data-ui="v3" data-skin="frost" data-corner="round" className="app-backdrop flex min-h-dvh flex-col bg-bg text-text">
      <header className="v19-bar-top sticky top-0 z-30 shrink-0 reduced-transparency:bg-surface reduced-transparency:backdrop-blur-none">
        <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between gap-2 px-4 sm:px-6">
          <Link
            className="inline-flex min-h-11 items-center gap-1.5 rounded-pill pr-2 text-cap font-semibold text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-8"
            href="/"
          >
            <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">AI</span>
            <span>AIstudy</span>
          </Link>
          <div className="flex items-center gap-1.5">
            {langSwitchHref ? (
              <Link
                href={langSwitchHref}
                hrefLang={locale === "en" ? "zh-CN" : "en"}
                aria-label={copy.langSwitchAriaLabel}
                className="inline-flex min-h-9 items-center gap-1 rounded-pill border border-line bg-surface-2/70 px-2.5 py-1 text-xs transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <span className={locale === "zh" ? "font-semibold text-text" : "text-text-2"}>中文</span>
                <span aria-hidden="true" className="text-text-3">/</span>
                <span className={locale === "en" ? "font-semibold text-text" : "text-text-2"}>EN</span>
              </Link>
            ) : null}
            <ThemeToggleButton locale={locale} />
          </div>
        </div>
      </header>
      <div className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="desk-mat w-full max-w-[416px] motion-safe:animate-enter">
          <section className="desk-sheet w-full p-6 sm:p-7" aria-labelledby={titleId}>
            <header className="mb-6">
              <h1 id={titleId} className="font-serif text-2xl font-semibold tracking-tight text-text">{title}</h1>
              <p className="mt-2 text-sm leading-6 text-text-2">{description}</p>
            </header>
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
      </div>
    </main>
  );
}
