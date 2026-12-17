"use client";

import { useCallback, useState } from "react";
import { ui } from "../design/ui";
import { ThemeToggleButton } from "../shell/theme-toggle-button";
import { TransitionLink } from "../v3/motion/view-transition";
import { buildPitfallPosterSvg, buildPosterFilename, buildWechatPosterPngDataUrl } from "./poster";
import { toDisplayShareCard, type ShareCardData } from "./schema";

export type PitfallShareCardProps = {
  card: ShareCardData;
  tryAvailable?: boolean;
};

export function PitfallShareCard({ card, tryAvailable = true }: PitfallShareCardProps) {
  const safeCard = toDisplayShareCard(card);
  const [downloadStatus, setDownloadStatus] = useState<"idle" | "saved" | "error">("idle");
  const [pngUrl, setPngUrl] = useState<string | null>(null);

  const handleBuildWechatPng = useCallback(() => {
    const dataUrl = buildWechatPosterPngDataUrl({
      brandTitle: "AIstudy · 防踩坑避雷卡",
      subjectLabel: safeCard.subjectLabel,
      headline: safeCard.pitfallTitle,
      scoreBadge: safeCard.cohortTrapRate !== null ? `约 ${safeCard.cohortTrapRate}% 踩坑` : "高频易错点",
      trapLines: [safeCard.trapSummary],
      ruleLines: [safeCard.takeawayRule],
      footerCta: tryAvailable ? "微信打开 /try · 3 分钟亲自排雷" : "复习时再核对一遍前提条件",
    });
    setPngUrl(dataUrl);
  }, [safeCard, tryAvailable]);

  const handleDownloadPoster = useCallback(() => {
    try {
      const svg = buildPitfallPosterSvg(safeCard, tryAvailable);
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = buildPosterFilename(safeCard);
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDownloadStatus("saved");
    } catch {
      setDownloadStatus("error");
    }
  }, [safeCard, tryAvailable]);

  const showCohortBadge = safeCard.cohortTrapRate !== null;
  const primaryHref = tryAvailable ? "/try" : "/login";
  const primaryLabel = tryAvailable ? "90 秒亲自排雷挑战" : "登录后开启完整诊断";

  return (
    <main className="v19-paper flex min-h-dvh flex-col bg-bg text-text">
      <header className="v19-bar-top sticky top-0 z-30 shrink-0 reduced-transparency:bg-surface reduced-transparency:backdrop-blur-none">
        <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <div className="inline-flex items-center gap-1.5 pr-1 text-cap font-semibold text-text">
              <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">
                AI
              </span>
              <span>AIstudy</span>
            </div>
            <span className="text-meta text-text-3" aria-hidden="true">
              /
            </span>
            <span className="truncate text-meta font-medium text-text-2">防踩坑避雷卡</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-pill border border-line bg-surface px-3 py-1 text-meta font-medium text-text-2">
              {safeCard.subjectLabel}
            </span>
            <ThemeToggleButton />
          </div>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-10 sm:px-6 sm:py-14">

        <article className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
          <div className="h-1.5 w-full bg-accent" aria-hidden="true" />

          <div className="space-y-6 p-6 sm:p-8">
            <div className="space-y-3">
              <h1
                data-page-title=""
                className="font-serif text-display font-semibold tracking-tight text-text sm:text-hero"
              >
                {safeCard.pitfallTitle}
              </h1>

              {showCohortBadge ? (
                <div
                  data-testid="cohort-trap-badge"
                  className="inline-flex flex-wrap items-center gap-1.5 rounded-pill border border-line bg-warn-soft px-3.5 py-1 text-meta font-medium text-warn"
                >
                  <span>
                    约 {safeCard.cohortTrapRate}% 同学曾在此踩坑 · {safeCard.cohortSampleSize} 人样本
                  </span>
                </div>
              ) : null}
            </div>

            <section
              aria-labelledby="pitfall-trap-heading"
              className="space-y-2 rounded-md border border-line bg-warn-soft/70 p-4 sm:p-5"
            >
              <h2
                id="pitfall-trap-heading"
                className="text-meta font-semibold tracking-wide text-warn"
              >
                容易踩的坑
              </h2>
              <p className="text-read leading-relaxed text-text">{safeCard.trapSummary}</p>
            </section>

            <section
              aria-labelledby="pitfall-rule-heading"
              className="space-y-2 rounded-md border border-line bg-accent-soft/75 p-4 sm:p-5"
            >
              <h2
                id="pitfall-rule-heading"
                className="text-meta font-semibold tracking-wide text-accent"
              >
                避坑口诀
              </h2>
              <p className="text-read font-medium leading-relaxed text-text">
                {safeCard.takeawayRule}
              </p>
            </section>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/60 px-6 py-4 sm:px-8">
            <div className="flex flex-wrap items-center gap-2.5">
              <TransitionLink
                href={primaryHref}
                className={ui.primary}
              >
                {primaryLabel}
              </TransitionLink>

              <button
                type="button"
                onClick={handleBuildWechatPng}
                className={ui.secondary}
              >
                生成微信长按保存图
              </button>

              <button
                type="button"
                onClick={handleDownloadPoster}
                className={ui.secondary}
              >
                保存 SVG 海报
              </button>
            </div>

            <span className="text-meta text-text-3" role="status" aria-live="polite">
              {downloadStatus === "saved"
                ? "已生成 SVG 海报"
                : downloadStatus === "error"
                  ? "海报保存未完成，请重试"
                  : ""}
            </span>
          </footer>
          {pngUrl ? (
            <div className="border-t border-line bg-surface p-6 text-center">
              <p className="mb-3 text-meta font-medium text-text-2">长按下方 PNG 图片可直接保存相册或转发微信群</p>
              <img
                data-testid="wechat-poster-png"
                src={pngUrl}
                alt={`${safeCard.pitfallTitle} 微信分享长按保存图`}
                className="mx-auto max-h-96 w-auto rounded-md border border-line"
              />
            </div>
          ) : null}
        </article>

        <p className="mt-5 text-center text-meta text-text-3">
          这是一张匿名学习避雷卡，不含个人账号或成绩信息。
        </p>
      </div>
    </main>
  );
}

export type InvalidShareCardProps = {
  tryAvailable?: boolean;
};

export function InvalidShareCard({ tryAvailable = true }: InvalidShareCardProps) {
  const primaryHref = tryAvailable ? "/try" : "/login";
  const primaryLabel = tryAvailable ? "90 秒亲自排雷挑战" : "登录后开启完整诊断";
  const bodyCopy = tryAvailable
    ? "分享链接可能已过期，或复制时缺少了部分字符。你可以直接前往挑战页，亲自做一题热身。"
    : "分享链接可能已过期，或复制时缺少了部分字符。你可以直接登录进入完整学习空间。";

  return (
    <main className="v19-paper flex min-h-dvh flex-col bg-bg text-text">
      <header className="v19-bar-top sticky top-0 z-30 shrink-0 reduced-transparency:bg-surface reduced-transparency:backdrop-blur-none">
        <div className="mx-auto flex h-[44px] max-w-[1040px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="inline-flex items-center gap-1.5 text-cap font-semibold text-text">
            <span className="keycap-ink inline-flex size-6 items-center justify-center rounded-md text-[10px]" aria-hidden="true">AI</span>
            <span>AIstudy</span>
          </div>
          <ThemeToggleButton />
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-12 sm:px-6">
        <article className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
          <div className="h-1.5 w-full bg-line-strong" aria-hidden="true" />
          <div className="space-y-4 p-6 sm:p-8">
            <p className="text-meta font-medium text-text-3">AIstudy · 防踩坑避雷卡</p>
            <h1
              data-page-title=""
              className="font-serif text-display font-semibold tracking-tight text-text"
            >
              这张避雷卡已失效或链接不完整
            </h1>
            <p className="text-read leading-relaxed text-text-2">{bodyCopy}</p>
            <div className="pt-2">
              <TransitionLink
                href={primaryHref}
                className={ui.primary}
              >
                {primaryLabel}
              </TransitionLink>
            </div>
          </div>
        </article>
      </div>
    </main>
  );
}
