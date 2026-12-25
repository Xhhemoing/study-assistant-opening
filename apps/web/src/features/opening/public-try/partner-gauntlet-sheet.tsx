"use client";

import { useEffect, useMemo, useState } from "react";
import { buildWechatPosterPngDataUrl } from "../share/poster";
import { TransitionLink } from "../v3/motion/view-transition";
import { gradeTry, resolveGauntletPack, TRY_GAUNTLET_PACKS, type GauntletPackKey, type TryChallenge, type TryLocale } from "./challenges";
import { tryAuthHref } from "./continuation";
import type { CohortReportSummary, PartnerProfile } from "./partner-cohort";
import { PublicTopBar } from "./public-top-bar";

type GauntletAnswerRecord = {
  challengeId: TryChallenge["id"];
  step: number;
  reason: number;
  stepCorrect: boolean;
  reasonCorrect: boolean;
  honestSkipped?: boolean;
};

type SocraticAngle = "rule" | "lure" | "retest";

export type PartnerGauntletSheetProps = {
  entry: "/login" | "/register";
  authenticated?: boolean;
  partner: PartnerProfile;
  locale?: TryLocale;
  viewMode?: "gauntlet" | "report";
  initialReport?: CohortReportSummary | null;
};

function readOrCreateAnonClientKey(): string {
  if (typeof window === "undefined") return "ssr";
  const keyName = "opening:try-anon-client:v1";
  try {
    const existing = window.sessionStorage.getItem(keyName);
    if (existing && /^[a-z0-9]{8,32}$/.test(existing)) return existing;
    const next = Math.random().toString(36).slice(2, 14) + Date.now().toString(36).slice(-6);
    window.sessionStorage.setItem(keyName, next);
    return next;
  } catch {
    return "ephemeral";
  }
}

function postCohortEvent(payload: Record<string, unknown>): void {
  if (typeof fetch !== "function") return;
  void fetch("/api/opening/public-try/cohort", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}

function CohortReportView({ partner, report }: { partner: PartnerProfile; report: CohortReportSummary }) {
  const [liveReport, setLiveReport] = useState<CohortReportSummary>(report);
  useEffect(() => {
    setLiveReport(report);
    if (!partner.ref || typeof fetch !== "function") return;
    let active = true;
    void fetch(`/api/opening/public-try/cohort?ref=${encodeURIComponent(partner.ref)}`, { cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { summary?: CohortReportSummary } | null) => {
        if (active && data?.summary) setLiveReport(data.summary);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [partner.ref, report]);
  const retryHref = partner.ref ? `/try?ref=${encodeURIComponent(partner.ref)}` : "/try";
  return (
    <main className="min-h-dvh bg-bg px-4 py-8 text-text sm:px-6 sm:py-12">
      <div className="mx-auto max-w-[64ch] space-y-6">
        <header className="border-b border-line-strong pb-4">
          <p className="text-meta font-medium text-text-3">匿名群体学情统计 · 零个人信息采集</p>
          <h1 className="mt-1 font-serif text-2xl font-semibold text-text">{partner.brandTitle}</h1>
          <p className="mt-1 text-read text-text-2">同一匿名标识答过一套题中的每一题就计一次，答错也计入。旧记录无法补算，换设备可能重复。</p>
        </header>
        <section className="grid grid-cols-2 gap-3 rounded-card border border-line bg-surface p-4 tabular-nums sm:grid-cols-3">
          <div>
            <p className="text-meta text-text-3">作答的匿名访客</p>
            <p className="mt-1 font-serif text-2xl font-semibold text-text">{liveReport.uniqueVisitors} 位</p>
            <p className="text-meta text-text-3">其中答完整套题的访客 {liveReport.completedVisitors ?? "—"} 位</p>
          </div>
          <div>
            <p className="text-meta text-text-3">累计排雷题次</p>
            <p className="mt-1 font-serif text-2xl font-semibold text-text">{liveReport.totalAttempts} 题</p>
          </div>
          {partner.mode === "teacher" ? (
            <div>
              <p className="text-meta text-text-3">点击领讲义加微</p>
              <p className="mt-1 font-serif text-2xl font-semibold text-accent">{liveReport.ctaClicks} 人</p>
            </div>
          ) : null}
        </section>
        <section className="space-y-3">
          <h2 className="font-serif text-lg font-semibold text-text">各题阵亡率与最集中错步</h2>
          {liveReport.questionStats.length === 0 ? (
            <p className="rounded-md border border-line bg-surface p-4 text-read text-text-2">
              当前渠道暂无作答样本，将测试链接发入群聊后刷新即可查看实时阵亡率。
            </p>
          ) : (
            liveReport.questionStats.map(stat => (
              <article key={stat.challengeId} className="rounded-md border border-line bg-surface p-4 tabular-nums">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="font-medium text-text">{stat.topic}</h3>
                  <span className="font-mono text-ui-lg font-semibold text-warn">阵亡率 {stat.trapRatePct}%</span>
                </div>
                <p className="mt-1 text-meta text-text-2">
                  {stat.trappedCount} / {stat.attempts} 人踩坑
                  {stat.topWrongStep !== null ? ` · 最集中死穴：第 ${stat.topWrongStep + 1} 步` : ""}
                </p>
              </article>
            ))
          )}
        </section>
        <TransitionLink
          href={retryHref}
          className="inline-flex min-h-11 items-center justify-center rounded-ctl bg-ink px-5 py-2.5 font-medium text-on-ink hover:opacity-90"
        >
          亲自体验这 3 道排雷题
        </TransitionLink>
      </div>
    </main>
  );
}

export function PartnerGauntletSheet({ entry, authenticated = false, partner, locale = "zh", viewMode = "gauntlet", initialReport = null }: PartnerGauntletSheetProps) {
  const studioHref = authenticated ? "/opening/practice" : locale === "en" ? "/try?studio=1&lang=en" : "/try?studio=1";
  const [packKey, setPackKey] = useState<GauntletPackKey>(partner.packId);
  useEffect(() => { setPackKey(partner.packId); }, [partner.packId]);
  const pack = useMemo(() => resolveGauntletPack(packKey), [packKey]);
  const [index, setIndex] = useState(0);
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const [selectedReason, setSelectedReason] = useState<number | null>(null);
  const [records, setRecords] = useState<GauntletAnswerRecord[]>([]);
  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [wechatCopied, setWechatCopied] = useState(false);
  const [posterPng, setPosterPng] = useState<string | null>(null);
  const [socraticAngle, setSocraticAngle] = useState<SocraticAngle>("rule");

  const currentQuestion = pack.items[index] ?? pack.items[0]!;
  // Rotate display positions while preserving the original grading IDs.
  const [offset, setOffset] = useState(0);
  const [direction, setDirection] = useState(1);
  const reasons = currentQuestion.reasons.map((_, pos, all) => {
    const id = (pos + currentQuestion.correctReason - direction * index - offset + 2 * all.length) % all.length;
    return { id, text: currentQuestion.reasons[id]! };
  });
  const currentRecord = records[index] ?? null;
  const allThreeDone = records.length >= pack.items.length;
  const fullPassCount = records.filter(r => r.stepCorrect && r.reasonCorrect).length;
  const continueHref = useMemo(() => {
    if (authenticated) return "/opening/today";
    const target =
      records.find(r => (!r.stepCorrect || !r.reasonCorrect) && r.step >= 0) ??
      records.find(r => r.step >= 0);
    return tryAuthHref(entry, target ? { challenge: target.challengeId, step: target.step } : null);
  }, [authenticated, entry, records]);

  useEffect(() => {
    if (!allThreeDone) { setPosterPng(null); return; }
    const missed = pack.items.filter((_, idx) => !records[idx]?.stepCorrect || !records[idx]?.reasonCorrect);
    setPosterPng(buildWechatPosterPngDataUrl({
      brandTitle: partner.brandTitle,
      subjectLabel: pack.shortLabel,
      headline: `3 题排雷体检单 · 一次识破 ${fullPassCount} / ${pack.items.length} 题`,
      scoreBadge: `识破 ${fullPassCount}/${pack.items.length}`,
      trapLines: missed.length > 0
        ? missed.map(item => `${item.topic}：易漏第 ${item.brokenStep + 1} 步前提`)
        : ["3 道高频推导陷阱全部一眼识破，未掉入伪前提陷阱"],
      ruleLines: pack.items.map(item => item.reasons[item.correctReason]!),
      footerCta: partner.mode === "teacher" && partner.teacherName
        ? `领 3 题满分避坑讲义：加${partner.teacherName}微信`
        : "微信打开 /try · 3 分钟自测期末与考研推导盲区",
      wechatBadge: partner.mode === "teacher" && partner.wechatId ? `老师微信号：${partner.wechatId}` : null,
    }));
  }, [allThreeDone, fullPassCount, pack, partner, records]);

  if (viewMode === "report") {
    return (
      <CohortReportView
        partner={partner}
        report={initialReport ?? { ref: partner.ref ?? "public", uniqueVisitors: 0, completedVisitors: 0, totalAttempts: 0, ctaClicks: 0, questionStats: [] }}
      />
    );
  }

  function handleCheckCurrent() {
    if (selectedStep === null || selectedReason === null || currentRecord) return;
    if (index === 0) setDirection(Math.random() < 0.5 ? 1 : -1);
    const { stepCorrect, reasonCorrect } = gradeTry(currentQuestion, selectedStep, selectedReason);
    setSocraticAngle("rule");
    setRecords(prev => [...prev, { challengeId: currentQuestion.id, step: selectedStep, reason: selectedReason, stepCorrect, reasonCorrect }]);
    if (partner.ref) {
      postCohortEvent({ kind: "attempt", ref: partner.ref, packId: pack.id, challengeId: currentQuestion.id, step: selectedStep, reason: selectedReason, clientKey: readOrCreateAnonClientKey() });
    }
  }

  function handleHonestReveal() {
    if (currentRecord) return;
    if (index === 0) setDirection(Math.random() < 0.5 ? 1 : -1);
    setSocraticAngle("rule");
    // Store sentinel -1 so neither step nor reason radio buttons render a ghost selection,
    // and never emit a fabricated wrong-step index into cohort topWrongStep statistics.
    setRecords(prev => [
      ...prev,
      {
        challengeId: currentQuestion.id,
        step: -1,
        reason: -1,
        stepCorrect: false,
        reasonCorrect: false,
        honestSkipped: true,
      },
    ]);
  }

  function handleRestartAll(nextPackKey: GauntletPackKey = packKey) {
    setOffset(n => (n + 1) % currentQuestion.reasons.length);
    setPackKey(nextPackKey); setIndex(0); setSelectedStep(null); setSelectedReason(null);
    setRecords([]); setTeacherModalOpen(false); setWechatCopied(false); setSocraticAngle("rule");
  }

  return (
    <div className="v19-paper min-h-dvh text-text">
      {partner.mode === "public" ? <PublicTopBar entry={entry} locale={locale} authenticated={authenticated} /> : null}
      <main className="px-4 py-6 sm:px-6 sm:py-10">
        <div className="mx-auto max-w-[760px] space-y-6">
          <header className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-pill bg-accent-soft px-3 py-1 text-xs font-medium text-accent tabular-nums">
                3 分钟免登录闭卷排雷 · 第 {index + 1} / {pack.items.length} 题
              </span>
              {partner.ref === null ? (
                <div className="inline-flex rounded-pill border border-line bg-surface p-0.5 shadow-card" role="group" aria-label="切换科目题包">
                  {(Object.keys(TRY_GAUNTLET_PACKS) as GauntletPackKey[]).map(key => (
                    <button key={key} type="button" onClick={() => handleRestartAll(key)} aria-pressed={packKey === key}
                      className={`min-h-9 rounded-pill px-3.5 py-1 text-xs font-medium transition-colors ${packKey === key ? "bg-ink text-on-ink" : "text-text-2 hover:text-text"}`}>
                      {TRY_GAUNTLET_PACKS[key].shortLabel}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <h1 className="font-serif text-2xl font-semibold tracking-tight text-text sm:text-3xl">{partner.brandTitle}</h1>
              <p className="max-w-[62ch] text-sm leading-6 text-text-2">{partner.subtitle}</p>
            </div>

            {partner.mode === "public" ? (
              <div className="space-y-2.5">
                <section
                  aria-label="进入完整学习空间"
                  data-testid="public-try-workspace-cta"
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-card border border-line-strong bg-surface px-3.5 py-2.5 shadow-card sm:px-5 sm:py-3.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold text-text sm:text-sm">
                      直接进入完整 AI 学习空间
                    </p>
                    <p className="hidden text-xs leading-5 text-text-2 sm:block">
                      无需做完下方体验题，注册或登录后即可自建课程、沉淀资料笔记、安排间隔复习与调用 AI 助手。
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <TransitionLink
                      href={entry}
                      className="inline-flex min-h-9 items-center justify-center rounded-ctl bg-ink px-3.5 py-1.5 text-xs font-medium text-on-ink transition-opacity hover:opacity-90 sm:min-h-10 sm:px-4 sm:py-2"
                    >
                      {entry === "/register" ? "免费注册并建课 →" : "进入学习空间 →"}
                    </TransitionLink>
                    {entry !== "/login" ? (
                      <TransitionLink
                        href="/login"
                        className="inline-flex min-h-9 items-center justify-center rounded-ctl border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-surface-2 sm:min-h-10 sm:px-3.5 sm:py-2"
                      >
                        已有账号登录
                      </TransitionLink>
                    ) : null}
                  </div>
                </section>

                <section
                  aria-label="通用学习空间核心能力"
                  className="hidden gap-2.5 sm:grid sm:grid-cols-3"
                >
                  <div className="rounded-card border border-line bg-surface px-3.5 py-3 shadow-card">
                    <p className="text-xs font-semibold text-text">01 · 导入资料自建课程</p>
                    <p className="mt-1 text-xs leading-5 text-text-2">支持自建课程、粘贴讲义与整理双链笔记，自动编排学习单元。</p>
                  </div>
                  <div className="rounded-card border border-line bg-surface px-3.5 py-3 shadow-card">
                    <p className="text-xs font-semibold text-text">02 · 间隔重复防遗忘</p>
                    <p className="mt-1 text-xs leading-5 text-text-2">FSRS 记忆队列配合 48h 变式盲测，告别“看懂答案假学会”。</p>
                  </div>
                  <div className="rounded-card border border-line bg-surface px-3.5 py-3 shadow-card">
                    <p className="text-xs font-semibold text-text">03 · 手写推导无答案盲批</p>
                    <p className="mt-1 text-xs leading-5 text-text-2">
                      先体验下方 3 题排雷，或打开{" "}
                      <TransitionLink href={studioHref} className="font-medium text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent">
                        闭卷演武台 →
                      </TransitionLink>
                    </p>
                  </div>
                </section>
              </div>
            ) : null}
            <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
              {pack.items.map((item, stepIdx) => (
                <span
                  key={item.id}
                  className={`h-1.5 rounded-pill transition-colors ${
                    stepIdx < records.length
                      ? "bg-accent"
                      : stepIdx === index
                        ? "bg-ink/70"
                        : "bg-line"
                  }`}
                />
              ))}
            </div>
          </header>

        <article className="rounded-card border border-line bg-surface p-5 shadow-float sm:p-7">
          <div className="mb-2.5 flex items-center justify-between text-xs font-medium text-accent tabular-nums">
            <span>{currentQuestion.topic}</span>
            <span>进度 {index + 1} / {pack.items.length}</span>
          </div>
          <h2 className="font-serif text-xl font-semibold leading-relaxed text-text">{currentQuestion.question}</h2>

          <fieldset disabled={Boolean(currentRecord)} className="mt-5 min-w-0">
            <legend className="mb-2.5 text-sm font-semibold text-text">1. 哪一步推导开始掉坑？</legend>
            <div className="space-y-2">
              {currentQuestion.steps.map((stepText, sIdx) => {
                const isRevealedBreak = Boolean(currentRecord) && sIdx === currentQuestion.brokenStep;
                return (
                  <label
                    key={`s-${sIdx}`}
                    className={`flex min-h-11 items-baseline gap-3 rounded-ctl border px-3.5 py-2.5 transition-colors ${
                      isRevealedBreak
                        ? "border-vermilion bg-vermilion-soft/55"
                        : "border-line bg-surface hover:border-line-strong has-checked:border-accent has-checked:bg-accent-soft/65 has-enabled:cursor-pointer"
                    }`}
                  >
                    <input type="radio" name="gauntlet-step" value={sIdx} checked={(currentRecord ? currentRecord.step : selectedStep) === sIdx} onChange={() => setSelectedStep(sIdx)} className="shrink-0 accent-accent" />
                    <span className="flex-1 text-read">
                      <span className="mr-2 font-medium text-text-2 tabular-nums">第 {sIdx + 1} 步</span>
                      {stepText}
                      {isRevealedBreak ? (
                        <span className="ml-2 inline-flex rounded-pill bg-vermilion-soft px-2 py-0.5 text-xs font-semibold text-vermilion">
                          断链处
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset disabled={Boolean(currentRecord)} className="mt-5 min-w-0">
            <legend className="mb-2.5 text-sm font-semibold text-text">2. 为什么这一步会扣分？</legend>
            <div className="space-y-2">
              {reasons.map(({ text: reasonText, id: rIdx }) => (
                <label key={`r-${rIdx}`} className="flex min-h-11 items-baseline gap-3 rounded-ctl border border-line bg-surface px-3.5 py-2.5 transition-colors hover:border-line-strong has-checked:border-accent has-checked:bg-accent-soft/65 has-enabled:cursor-pointer">
                  <input type="radio" name="gauntlet-reason" value={rIdx} checked={(currentRecord ? currentRecord.reason : selectedReason) === rIdx} onChange={() => setSelectedReason(rIdx)} className="shrink-0 accent-accent" />
                  <span className="text-read">{reasonText}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {!currentRecord ? (
            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <button type="button" disabled={selectedStep === null || selectedReason === null} onClick={handleCheckCurrent}
                className="min-h-11 flex-1 rounded-ctl bg-ink px-4 py-2.5 font-medium text-on-ink hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-focus-ring">
                看这题死在哪
              </button>
              <button
                type="button"
                data-testid="gauntlet-honest-reveal"
                onClick={handleHonestReveal}
                className="min-h-11 rounded-ctl border border-line-strong bg-surface px-4 py-2.5 text-sm font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                没看出来，不瞎猜直接点破
              </button>
            </div>
          ) : (
            <section className="mt-5 space-y-3 border-t border-line pt-4">
              <p className={`font-semibold ${currentRecord.stepCorrect && currentRecord.reasonCorrect ? "text-verified" : "text-vermilion"}`}>
                {currentRecord.stepCorrect && currentRecord.reasonCorrect
                  ? "一眼揪出真凶：错步和原因全部命中。"
                  : currentRecord.honestSkipped
                    ? `卡住很正常，考场十个人有七个会漏看这里 —— 真正断在第 ${currentQuestion.brokenStep + 1} 步。`
                    : `掉坑提醒：真正断在第 ${currentQuestion.brokenStep + 1} 步。`}
              </p>
              <p className="text-read text-text-2">{currentQuestion.diagnosis}</p>

              <div
                data-testid="gauntlet-socratic-pills"
                data-ink-owner="ai"
                data-epistemic-tier="zero-weight-hint"
                className="space-y-2.5 border-l-2 border-dashed border-line-strong pl-3.5 pt-1"
              >
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="免打字追问切口">
                  {(
                    [
                      { id: "rule", label: "一句话防坑铁律" },
                      { id: "lure", label: "为什么前面像对的" },
                      { id: "retest", label: "48h 变式怎么考" },
                    ] as const
                  ).map(pill => (
                    <button
                      key={pill.id}
                      type="button"
                      aria-pressed={socraticAngle === pill.id}
                      onClick={() => setSocraticAngle(pill.id)}
                      className={`min-h-10 rounded-pill px-3.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                        socraticAngle === pill.id
                          ? "bg-studio-pine text-studio-on-pine"
                          : "border border-line-strong bg-surface text-text-2 hover:text-text"
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
                <p aria-live="polite" className="text-xs leading-5 text-text-2">
                  {socraticAngle === "rule"
                    ? `动笔前必查：${currentQuestion.reasons[currentQuestion.correctReason]}`
                    : socraticAngle === "lure"
                      ? (currentQuestion.brokenStep as number) < 1
                        ? "起手第 1 步看似直接套用熟记公式，真正的考场杀招恰恰藏在动笔前未经检查的适用前提。"
                        : `前 ${currentQuestion.brokenStep} 步的局部变形本身没有算错，最容易让人放松警惕；真正的考场陷阱恰恰藏在跨入第 ${currentQuestion.brokenStep + 1} 步时未经检查的前提条件。`
                      : `48 小时脱拐盲测预告：${currentQuestion.retest}`}
                </p>
              </div>

              {index + 1 < pack.items.length ? (
                <button type="button" onClick={() => { setIndex(i => i + 1); setSelectedStep(null); setSelectedReason(null); setSocraticAngle("rule"); }}
                  className="min-h-11 w-full rounded-ctl bg-ink px-4 py-2.5 font-medium text-on-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring">
                  下一题 ({index + 2} / {pack.items.length})
                </button>
              ) : null}
            </section>
          )}
        </article>

        {allThreeDone ? (
          <section aria-labelledby="gauntlet-final-heading" className="space-y-4 rounded-card border border-line-strong bg-surface p-5 shadow-card sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="gauntlet-final-heading" className="font-serif text-xl font-semibold text-text">3 题排雷体检单</h2>
              <span className="font-mono text-ui-lg font-semibold text-accent tabular-nums">一次识破 {fullPassCount} / {pack.items.length} 题</span>
            </div>
            {posterPng ? (
              <div className="space-y-2 rounded-md bg-surface-2 p-4 text-center">
                <p className="text-meta font-medium text-text-2">长按下方 PNG 战报图 → 直接保存手机相册或发微信群比拼</p>
                <img data-testid="wechat-poster-png" src={posterPng} alt="3 题排雷体检单微信长按保存海报" className="mx-auto max-h-96 w-auto rounded-md border border-line" />
              </div>
            ) : null}
            <div className="flex flex-col gap-2.5 pt-1">
              {partner.mode === "teacher" && partner.ctaLabel ? (
                <>
                  <button type="button" onClick={() => {
                    setTeacherModalOpen(true);
                    if (partner.ref) postCohortEvent({ kind: "cta_click", ref: partner.ref, clientKey: readOrCreateAnonClientKey() });
                  }} className="min-h-11 w-full rounded-ctl bg-ink px-5 py-3 font-medium text-on-ink hover:opacity-90">
                    {partner.ctaLabel}
                  </button>
                  {teacherModalOpen ? (
                    <div className="space-y-3 rounded-md border border-line-strong bg-surface-2 p-4">
                      <p className="font-medium text-text">添加{partner.teacherName ?? "辅导老师"}微信，备注「排雷讲义」直接领完整解析：</p>
                      {partner.wechatId ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="rounded bg-surface px-3 py-1.5 font-mono text-ui-lg font-semibold text-text">{partner.wechatId}</code>
                          <button type="button" onClick={() => { void navigator.clipboard?.writeText(partner.wechatId!).then(() => setWechatCopied(true), () => setWechatCopied(false)); }}
                            className="min-h-11 rounded-ctl border border-line-strong bg-surface px-3.5 py-1.5 text-ui font-medium text-text">
                            {wechatCopied ? "已复制微信号" : "复制老师微信号"}
                          </button>
                        </div>
                      ) : null}
                      {partner.qrImageUrl ? <img src={partner.qrImageUrl} alt={`${partner.teacherName ?? "老师"}微信二维码`} className="max-h-52 w-auto rounded border border-line" /> : null}
                    </div>
                  ) : null}
                </>
              ) : partner.mode === "club" && partner.ref ? (
                <TransitionLink href={`/try?ref=${encodeURIComponent(partner.ref)}&view=report`} className="inline-flex min-h-11 w-full items-center justify-center rounded-ctl bg-ink px-5 py-2.5 font-medium text-on-ink hover:opacity-90">
                  查看本群匿名错题率汇总战报
                </TransitionLink>
              ) : (
                <TransitionLink data-testid="gauntlet-continue-cta" href={continueHref} className="inline-flex min-h-11 w-full items-center justify-center rounded-ctl bg-ink px-5 py-2.5 font-medium text-on-ink hover:opacity-90">
                  保存错因记录并开启 48 小时防遗忘盲测
                </TransitionLink>
              )}
              <button type="button" onClick={() => handleRestartAll(packKey)} className="min-h-11 w-full rounded-ctl border border-line-strong bg-surface px-4 py-2 font-medium text-text hover:bg-surface-2">
                重新排雷一遍
              </button>
            </div>
            {partner.mode === "public" ? (
              <p className="pt-1 text-center text-meta text-text-3">
                在电脑大屏上刷完整真题库？ <TransitionLink href={studioHref} className="underline">进入电脑端完整练习舱</TransitionLink>
              </p>
            ) : null}
          </section>
        ) : null}
        </div>
      </main>
    </div>
  );
}
