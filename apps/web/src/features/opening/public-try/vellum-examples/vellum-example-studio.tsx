"use client";

import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  HelpCircle,
  Info,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AnonSealClaimTicket, BuiltinVellumExampleId } from "@aistudy/contracts";
import {
  BUILTIN_VELLUM_EXAMPLES,
  GREEN_HOLE_RADIUS_OPTIONS,
  TRANSFORMER_DK_OPTIONS,
  VELLUM_SEAL_TICKET_STORAGE_KEY,
  computeGreenTheoremLabState,
  computeTransformerEq1LabState,
  gradeBuiltinVellumBlindAnswer,
  readStoredVellumSealTickets,
  type BuiltinBlindOptionId,
  type BuiltinFollowupChoiceId,
  type BuiltinVellumGradeResult,
  type GreenContourOrientation,
  type GreenHoleRadiusEpsilon,
  type GreenSingularityLocation,
  type StoredVellumSealTicketMap,
  type TransformerDkOption,
  type VellumLocale,
} from "./builtin-examples";

type AccountEntry = "/login" | "/register";

type ClaimFeedbackState =
  | { kind: "idle" }
  | { kind: "claiming" }
  | { kind: "claimed"; message: string }
  | { kind: "error"; message: string };

const studioCopy = {
  zh: {
    backToChallenge: "返回 90 秒错步挑战",
    kicker: "3 秒免上传预解析精读 · 零算力消耗",
    toggleLocaleAria: "Switch studio language to English",
    sealBadgeVerified: "青瓷实印 · 已独立印证",
    sealBadgePending: "未核验 · 待合卷盲测",
    paperSectionHeading: "原页精读与符号锚点",
    labSectionHeading: "活体公式微实验",
    labZeroCostNote: "纯前端确定性演算 · 0 单位消耗",
    blindSectionHeading: "自愿合卷盲测 · 透明三元评分尺",
    blindSectionSub:
      "不锁死解析、零强制阻断。独立答对即落青瓷实印，并签发 24 小时免登录认领票据。",
    submitBlind: "提交合卷印证",
    resetBlind: "重新合卷作答",
    rubricHeading: "透明三元评分尺核对",
    rubricPassedTag: "已印证",
    rubricMissingTag: "待补齐",
    followupHeading: "15 秒定向微追问",
    submitFollowup: "补齐边界前提并落印",
    slipBadge: "笔误提醒 · 不记入错因记忆库",
    misconceptionBadge: "概念盲区 · 登录后可纳入双时态错因追踪",
    ticketReadyNote: "已在本地暂存单次加密认领票据（全程零数据库写入）。",
    ticketOfflineNote: "本地青瓷印已点亮（票据暂存于当前会话）。",
    loginToClaim: "登录并永久认领此枚青瓷印",
    registerToClaim: "注册并永久认领此枚青瓷印",
    claimNowButton: "已登录？一键认领至当前学习空间",
    claimingLabel: "正在核验票据…",
    claimedOk: "青瓷实印已归档至你的学习空间（高水位保护生效）。",
    claimedAlready: "该票据已认领过，无需重复操作。",
    claimedHighWatermark: "你已有该知识点的更高水位学习记录，系统已完整保留原进度。",
    claimedCapReached: "免登录破冰印认领已达 2 枚上限，欢迎在空间内继续精读自传资料。",
    claimFailed: "请先登录学习空间后再认领此枚青瓷印。",
    greenDomainLabel: "奇点 (0, 0) 位置",
    greenInside: "奇点在域内 (0,0) ∈ D",
    greenOutside: "奇点在域外 (0,0) ∉ D",
    greenRadiusLabel: "挖洞半径 ε",
    greenOrientationLabel: "外边界 L 绕行方向",
    greenCcw: "正向逆时针 (+)",
    greenCw: "反向顺时针 (−)",
    greenResultCurl: "挖洞后复连通域旋度",
    greenResultIntegral: "外闭曲线环量 ∮_L",
    greenResultInvariance: "孔径 ε 形变敏感度",
    greenInvariantValue: "与 ε 完全无关",
    greenDirectApplies: "全域满足 C¹，可直接套格林公式得 0",
    greenHoleRequired: "奇点破坏全域 C¹，须挖去 D_ε 转内圆积分",
    tfDkLabel: "键向量维度 dₖ",
    tfScalingLabel: "公式 (1) 缩放开关",
    tfScalingOn: "启用 1/√dₖ 缩放",
    tfScalingOff: "关闭缩放 · 观察方差爆炸",
    tfRawVarLabel: "未缩放点积方差 Var(QKᵀ)",
    tfActiveVarLabel: "当前输入方差",
    tfMaxWeightLabel: "最大注意力权重",
    tfGradLabel: "Softmax 梯度灵敏度",
    tfMatrixCaption: "4×4 自注意力权重矩阵（行：Query 词元 → 列：Key 词元）",
    tfRegimeHealthy: "梯度健康 · 多词元平滑聚焦",
    tfRegimePeaking: "分布尖锐 · 梯度开始衰减",
    tfRegimeSaturated: "独热坍缩 · 梯度趋近于零",
  },
  en: {
    backToChallenge: "Back to 90s Broken-Step Challenge",
    kicker: "3-Second Zero-Upload Interactive Paper · 0 Compute Units",
    toggleLocaleAria: "切换精读台语言为中文",
    sealBadgeVerified: "Verified Celadon Seal",
    sealBadgePending: "Unverified · Ready for Blind Check",
    paperSectionHeading: "Annotated Excerpt & Source Anchors",
    labSectionHeading: "Live Formula Micro-Lab",
    labZeroCostNote: "Deterministic client math · 0 dCU",
    blindSectionHeading: "Voluntary Blind Check · Transparent 3-Point Rubric",
    blindSectionSub:
      "Zero forced lockouts. Nail the blind check to earn a solid celadon seal and a 24h stateless claim ticket.",
    submitBlind: "Seal Blind Answer",
    resetBlind: "Try Blind Check Again",
    rubricHeading: "Transparent 3-Point Rubric Evidence",
    rubricPassedTag: "Verified",
    rubricMissingTag: "Missing",
    followupHeading: "15-Second Targeted Micro-Followup",
    submitFollowup: "Confirm Boundary & Mint Seal",
    slipBadge: "Algebraic / Sign Slip · Excluded from misconception ledger",
    misconceptionBadge: "Conceptual Misconception · Trackable after sign-in",
    ticketReadyNote: "Single-use signed claim ticket stored in session (0 DB writes).",
    ticketOfflineNote: "Local celadon seal awarded in this tab session.",
    loginToClaim: "Sign in to claim this celadon seal",
    registerToClaim: "Create account to claim this celadon seal",
    claimNowButton: "Already signed in? Claim seal to workspace",
    claimingLabel: "Verifying ticket…",
    claimedOk: "Celadon seal archived to your workspace with high-watermark protection.",
    claimedAlready: "This seal ticket was already claimed idempotently.",
    claimedHighWatermark: "Existing mastery record preserved without downgrade.",
    claimedCapReached: "Reached the 2-icebreaker-seal limit; continue inside your workspace.",
    claimFailed: "Sign in to your study space first to claim this celadon seal.",
    greenDomainLabel: "Singularity (0, 0) Position",
    greenInside: "Inside Domain (0,0) ∈ D",
    greenOutside: "Outside Domain (0,0) ∉ D",
    greenRadiusLabel: "Excised Hole Radius ε",
    greenOrientationLabel: "Outer Contour L Orientation",
    greenCcw: "Counter-Clockwise (+)",
    greenCw: "Clockwise (−)",
    greenResultCurl: "Curl on Punctured Domain",
    greenResultIntegral: "Line Integral ∮_L",
    greenResultInvariance: "Sensitivity to Hole Radius ε",
    greenInvariantValue: "Strictly ε-invariant",
    greenDirectApplies: "C¹ holds across D — direct Green’s theorem yields 0",
    greenHoleRequired: "Interior singularity breaks C¹ — excise D_ε to match inner circle",
    tfDkLabel: "Key Dimension dₖ",
    tfScalingLabel: "Eq.(1) Scaling Toggle",
    tfScalingOn: "1/√dₖ Scaling ON",
    tfScalingOff: "Scaling OFF · Watch Variance Explode",
    tfRawVarLabel: "Unscaled Variance Var(QKᵀ)",
    tfActiveVarLabel: "Active Logit Variance",
    tfMaxWeightLabel: "Max Softmax Weight",
    tfGradLabel: "Softmax Gradient Sensitivity",
    tfMatrixCaption: "4×4 Self-Attention Softmax Matrix (Rows: Query → Cols: Key)",
    tfRegimeHealthy: "Healthy gradients · Smooth multi-token attention",
    tfRegimePeaking: "Peaking logits · Gradient attenuation",
    tfRegimeSaturated: "Near one-hot saturation · Vanishing gradients",
  },
} as const;

function attentionCellClass(weight: number): string {
  if (weight >= 0.85) {
    return "bg-accent font-semibold text-on-accent";
  }
  if (weight >= 0.5) {
    return "bg-accent-soft font-semibold text-text";
  }
  if (weight >= 0.25) {
    return "bg-surface-2 font-medium text-text";
  }
  return "bg-surface text-text-2";
}

export function VellumExampleStudio({
  entry,
  initialExampleId = "cn-green-theorem",
  initialLocale,
  autoClaimOnMount = false,
}: {
  entry: AccountEntry;
  initialExampleId?: BuiltinVellumExampleId;
  initialLocale?: VellumLocale;
  autoClaimOnMount?: boolean;
}) {
  const [exampleId, setExampleId] = useState<BuiltinVellumExampleId>(initialExampleId);
  const [locale, setLocale] = useState<VellumLocale>(
    initialLocale ?? (initialExampleId === "global-transformer-eq1" ? "en" : "zh"),
  );

  // Interactive micro-lab state: CN Green's Theorem
  const [singularityLocation, setSingularityLocation] =
    useState<GreenSingularityLocation>("inside");
  const [holeRadiusEpsilon, setHoleRadiusEpsilon] = useState<GreenHoleRadiusEpsilon>(0.3);
  const [orientation, setOrientation] = useState<GreenContourOrientation>("ccw");

  // Interactive micro-lab state: GLOBAL Transformer Eq.(1)
  const [dk, setDk] = useState<TransformerDkOption>(64);
  const [applySqrtDkScaling, setApplySqrtDkScaling] = useState<boolean>(true);

  // Blind verification & ticket state per example
  const [selectedOption, setSelectedOption] = useState<BuiltinBlindOptionId | null>(null);
  const [followupChoice, setFollowupChoice] = useState<BuiltinFollowupChoiceId | null>(null);
  const [gradeResults, setGradeResults] = useState<
    Partial<Record<BuiltinVellumExampleId, BuiltinVellumGradeResult>>
  >({});
  const [storedTickets, setStoredTickets] = useState<StoredVellumSealTicketMap>({});
  const [claimState, setClaimState] = useState<ClaimFeedbackState>({ kind: "idle" });
  const autoClaimTriggeredRef = useRef(false);

  const example = BUILTIN_VELLUM_EXAMPLES[exampleId];
  const copy = studioCopy[locale];
  const activeGrade = gradeResults[exampleId] ?? null;
  const activeTicket = storedTickets[exampleId] ?? null;
  const isSealed = activeGrade?.sealState === "verified_celadon" || Boolean(activeTicket);

  useEffect(() => {
    try {
      const saved = readStoredVellumSealTickets(
        window.sessionStorage.getItem(VELLUM_SEAL_TICKET_STORAGE_KEY),
      );
      setStoredTickets(saved);
    } catch {
      /* sessionStorage can be unavailable in restricted contexts */
    }
  }, []);

  function switchExample(nextId: BuiltinVellumExampleId) {
    setExampleId(nextId);
    setSelectedOption(null);
    setFollowupChoice(null);
    setClaimState({ kind: "idle" });
  }

  function persistTicketToSession(
    targetExampleId: BuiltinVellumExampleId,
    token: string,
    ticket: AnonSealClaimTicket,
  ) {
    setStoredTickets((prev) => {
      const next: StoredVellumSealTicketMap = {
        ...prev,
        [targetExampleId]: { token, ticket },
      };
      try {
        window.sessionStorage.setItem(VELLUM_SEAL_TICKET_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* Keep in-memory state even if storage quota/policy blocks write */
      }
      return next;
    });
  }

  async function requestStatelessSealTicket(payload: {
    exampleId: BuiltinVellumExampleId;
    selectedOptionId: BuiltinBlindOptionId;
    followupChoiceId?: BuiltinFollowupChoiceId;
  }) {
    try {
      const response = await fetch("/api/opening/public-try/seal-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ...payload, locale }),
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        passed?: boolean;
        token?: string | null;
        ticket?: AnonSealClaimTicket | null;
      };
      if (data.passed && data.token && data.ticket) {
        persistTicketToSession(payload.exampleId, data.token, data.ticket);
      }
    } catch {
      /* Local celadon seal remains visible even offline */
    }
  }

  function handleSubmitBlind() {
    if (!selectedOption) return;
    const evaluated = gradeBuiltinVellumBlindAnswer({
      exampleId,
      selectedOptionId: selectedOption,
      locale,
    });
    if (!evaluated) return;
    setGradeResults((prev) => ({ ...prev, [exampleId]: evaluated }));
    if (evaluated.passed) {
      void requestStatelessSealTicket({
        exampleId,
        selectedOptionId: selectedOption,
      });
    }
  }

  function handleSubmitFollowup() {
    if (!selectedOption || !followupChoice) return;
    const evaluated = gradeBuiltinVellumBlindAnswer({
      exampleId,
      selectedOptionId: selectedOption,
      followupChoiceId: followupChoice,
      locale,
    });
    if (!evaluated) return;
    setGradeResults((prev) => ({ ...prev, [exampleId]: evaluated }));
    if (evaluated.passed) {
      void requestStatelessSealTicket({
        exampleId,
        selectedOptionId: selectedOption,
        followupChoiceId: followupChoice,
      });
    }
  }

  function handleResetBlind() {
    setSelectedOption(null);
    setFollowupChoice(null);
    setGradeResults((prev) => {
      const next = { ...prev };
      delete next[exampleId];
      return next;
    });
  }

  async function handleClaimTicket(tokenToClaim: string) {
    setClaimState({ kind: "claiming" });
    try {
      const response = await fetch("/api/opening/public-try/seal-claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ token: tokenToClaim }),
      });
      if (!response.ok) {
        setClaimState({ kind: "error", message: copy.claimFailed });
        return;
      }
      const body = (await response.json()) as { status?: string };
      if (body.status === "already_claimed") {
        setClaimState({ kind: "claimed", message: copy.claimedAlready });
      } else if (body.status === "skipped_existing_high_watermark") {
        setClaimState({ kind: "claimed", message: copy.claimedHighWatermark });
      } else if (body.status === "cap_reached") {
        setClaimState({ kind: "claimed", message: copy.claimedCapReached });
      } else {
        setClaimState({ kind: "claimed", message: copy.claimedOk });
      }
    } catch {
      setClaimState({ kind: "error", message: copy.claimFailed });
    }
  }

  useEffect(() => {
    if (
      autoClaimOnMount &&
      !autoClaimTriggeredRef.current &&
      activeTicket?.token
    ) {
      autoClaimTriggeredRef.current = true;
      void handleClaimTicket(activeTicket.token);
    }
  });

  const greenState = computeGreenTheoremLabState({
    singularityLocation,
    holeRadiusEpsilon,
    orientation,
  });
  const transformerState = computeTransformerEq1LabState({
    dk,
    applySqrtDkScaling,
  });

  const returnQuery = new URLSearchParams({
    studio: "vellum",
    example: exampleId,
    lang: locale,
    claim: "1",
  });
  const authClaimHref = `${entry}?returnTo=${encodeURIComponent(`/try?${returnQuery.toString()}`)}`;

  return (
    <main
      lang={locale}
      data-skin="vellum"
      data-vellum-studio={exampleId}
      className="min-h-screen bg-bg text-text"
    >
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-8 sm:py-12">
        <nav className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={locale === "en" ? "/try?lang=en" : "/try"}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-ctl border border-line bg-surface px-3 py-1.5 text-ui font-medium text-text-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            <span>{copy.backToChallenge}</span>
          </Link>

          <div className="flex items-center gap-2">
            <span
              data-seal-state={isSealed ? "verified_celadon" : "unverified"}
              className={
                isSealed
                  ? "inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-accent bg-accent-soft px-3 py-1 text-ui font-semibold text-accent"
                  : "inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 py-1 text-ui font-medium text-text-2"
              }
            >
              <ShieldCheck aria-hidden="true" className="h-4 w-4" />
              <span>{isSealed ? copy.sealBadgeVerified : copy.sealBadgePending}</span>
            </span>

            <button
              type="button"
              onClick={() => setLocale((current) => (current === "zh" ? "en" : "zh"))}
              aria-label={copy.toggleLocaleAria}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-ctl border border-line-strong bg-surface px-3 py-1.5 text-ui font-medium text-text-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <span className={locale === "zh" ? "font-semibold text-text" : undefined}>中文</span>
              <span aria-hidden="true" className="text-text-3">
                /
              </span>
              <span className={locale === "en" ? "font-semibold text-text" : undefined}>EN</span>
            </button>
          </div>
        </nav>

        <header className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-7">
          <p className="text-meta font-medium text-text-3">{copy.kicker}</p>
          <div
            role="group"
            aria-label="Flagship interactive paper examples"
            className="mt-3 flex flex-wrap gap-2"
          >
            {(["cn-green-theorem", "global-transformer-eq1"] as const).map((id) => {
              const item = BUILTIN_VELLUM_EXAMPLES[id];
              const active = exampleId === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-example-tab={id}
                  aria-pressed={active}
                  onClick={() => switchExample(id)}
                  className={
                    active
                      ? "inline-flex min-h-11 items-center gap-2 rounded-ctl bg-ink px-4 py-2 text-ui font-semibold text-on-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                      : "inline-flex min-h-11 items-center gap-2 rounded-ctl border border-line-strong bg-surface-2 px-4 py-2 text-ui font-medium text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus-ring"
                  }
                >
                  <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span>{item.title[locale]}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-5 border-t border-line pt-5">
            <p className="text-meta font-medium text-text-3">{example.sourceCitation[locale]}</p>
            <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-text sm:text-3xl">
              {example.title[locale]}
            </h1>
            <p className="mt-2 text-read text-text-2">{example.subtitle[locale]}</p>
          </div>
        </header>

        {/* Paper Excerpt Stage with 4-field SourceAnchorV1 DOM attributes */}
        <section
          aria-labelledby="vellum-paper-heading"
          className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-7"
        >
          <h2 id="vellum-paper-heading" className="font-serif text-xl font-semibold text-text">
            {copy.paperSectionHeading}
          </h2>

          <div className="mt-4 space-y-5">
            {example.paperBlocks.map((block) => (
              <article
                key={block.anchor.segId ?? block.anchor.page}
                data-page={block.anchor.page}
                data-seg-id={block.anchor.segId}
                className="space-y-2.5 rounded-md border border-line bg-bg p-4"
              >
                <h3 className="font-serif text-lg font-semibold text-text">
                  {block.heading[locale]}
                </h3>
                <p className="font-serif text-read leading-relaxed text-text">
                  {block.body[locale]}
                </p>
                <div
                  data-eq-hash={block.anchor.eqHash}
                  className="rounded-sm border border-line bg-surface-2 px-4 py-2.5 font-mono text-ui font-medium text-text"
                >
                  {block.formulaDisplay[locale]}
                </div>
              </article>
            ))}

            {/* Pre-verified Celadon Human Sovereign Note */}
            <aside className="rounded-sm border-l-2 border-ink bg-surface-2 px-4 py-3">
              <p className="flex items-center gap-1.5 text-meta font-semibold text-accent">
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{example.preSealedMarginalNote.authorTag[locale]}</span>
              </p>
              <p className="mt-1 font-serif text-read text-text">
                {example.preSealedMarginalNote.text[locale]}
              </p>
            </aside>
          </div>
        </section>

        {/* Live Deterministic Formula Micro-Lab */}
        <section
          aria-labelledby="vellum-lab-heading"
          className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-7"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="vellum-lab-heading" className="font-serif text-xl font-semibold text-text">
              {copy.labSectionHeading}
            </h2>
            <span className="text-meta font-medium text-text-3">{copy.labZeroCostNote}</span>
          </div>

          {exampleId === "cn-green-theorem" ? (
            <div className="mt-5 grid gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <div>
                  <p className="mb-2 text-ui font-semibold text-text">{copy.greenDomainLabel}</p>
                  <div className="flex flex-wrap gap-2">
                    {(["inside", "outside"] as const).map((loc) => (
                      <button
                        key={loc}
                        type="button"
                        data-green-singularity={loc}
                        aria-pressed={singularityLocation === loc}
                        onClick={() => setSingularityLocation(loc)}
                        className={
                          singularityLocation === loc
                            ? "min-h-10 rounded-ctl bg-ink px-3.5 py-2 text-ui font-semibold text-on-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                            : "min-h-10 rounded-ctl border border-line-strong bg-surface px-3.5 py-2 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                        }
                      >
                        {loc === "inside" ? copy.greenInside : copy.greenOutside}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-ui font-semibold text-text">{copy.greenRadiusLabel}</p>
                  <div className="flex flex-wrap gap-2">
                    {GREEN_HOLE_RADIUS_OPTIONS.map((eps) => (
                      <button
                        key={eps}
                        type="button"
                        data-green-epsilon={String(eps)}
                        aria-pressed={holeRadiusEpsilon === eps}
                        onClick={() => setHoleRadiusEpsilon(eps)}
                        className={
                          holeRadiusEpsilon === eps
                            ? "min-h-10 rounded-ctl bg-ink px-3.5 py-2 font-mono text-ui font-semibold text-on-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                            : "min-h-10 rounded-ctl border border-line-strong bg-surface px-3.5 py-2 font-mono text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                        }
                      >
                        ε = {eps.toFixed(2)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-ui font-semibold text-text">
                    {copy.greenOrientationLabel}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(["ccw", "cw"] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        data-green-orientation={dir}
                        aria-pressed={orientation === dir}
                        onClick={() => setOrientation(dir)}
                        className={
                          orientation === dir
                            ? "min-h-10 rounded-ctl bg-ink px-3.5 py-2 text-ui font-semibold text-on-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                            : "min-h-10 rounded-ctl border border-line-strong bg-surface px-3.5 py-2 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                        }
                      >
                        {dir === "ccw" ? copy.greenCcw : copy.greenCw}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-4 rounded-md border border-line bg-bg p-4">
                <svg
                  viewBox={greenState.svg.viewBox}
                  role="img"
                  aria-label="Green theorem domain and singularity contour diagram"
                  className="h-44 w-full rounded-sm border border-line bg-surface"
                >
                  <ellipse
                    cx={greenState.svg.outerCenterCx}
                    cy={greenState.svg.outerCenterCy}
                    rx={greenState.svg.outerRx}
                    ry={greenState.svg.outerRy}
                    className="fill-accent-soft stroke-ink stroke-2"
                  />
                  {greenState.svg.showPunchedHole && (
                    <circle
                      cx={greenState.svg.singularityCx}
                      cy={greenState.svg.singularityCy}
                      r={greenState.svg.holeRadiusPx}
                      strokeDasharray="4 3"
                      className="fill-surface stroke-accent stroke-2"
                    />
                  )}
                  <circle
                    cx={greenState.svg.singularityCx}
                    cy={greenState.svg.singularityCy}
                    r={5}
                    className="fill-danger"
                  />
                  <text
                    x={greenState.svg.singularityCx + 9}
                    y={greenState.svg.singularityCy - 8}
                    className="fill-text font-mono text-xs"
                  >
                    (0,0)
                  </text>
                  <text x={246} y={44} className="fill-text font-serif text-xs font-semibold">
                    L ({greenState.orientation === "ccw" ? "↺ +" : "↻ −"})
                  </text>
                </svg>

                <dl className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-sm border border-line bg-surface p-2.5">
                    <dt className="text-meta text-text-3">{copy.greenResultCurl}</dt>
                    <dd className="mt-1 font-mono text-base font-semibold text-text">0</dd>
                  </div>
                  <div className="rounded-sm border border-line bg-surface p-2.5">
                    <dt className="text-meta text-text-3">{copy.greenResultIntegral}</dt>
                    <dd
                      data-green-integral-symbolic={greenState.lineIntegralSymbolic}
                      className="mt-1 font-mono text-base font-semibold text-accent"
                    >
                      {greenState.lineIntegralSymbolic}
                    </dd>
                  </div>
                  <div className="rounded-sm border border-line bg-surface p-2.5">
                    <dt className="text-meta text-text-3">{copy.greenResultInvariance}</dt>
                    <dd className="mt-1 text-ui font-semibold text-text">
                      {copy.greenInvariantValue}
                    </dd>
                  </div>
                </dl>

                <p className="text-ui text-text-2">
                  {greenState.canApplyDirectGreenOnFullDomain
                    ? copy.greenDirectApplies
                    : copy.greenHoleRequired}
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="mb-2 text-ui font-semibold text-text">{copy.tfDkLabel}</p>
                  <div className="flex flex-wrap gap-2">
                    {TRANSFORMER_DK_OPTIONS.map((optionDk) => (
                      <button
                        key={optionDk}
                        type="button"
                        data-dk-option={String(optionDk)}
                        aria-pressed={dk === optionDk}
                        onClick={() => setDk(optionDk)}
                        className={
                          dk === optionDk
                            ? "min-h-10 rounded-ctl bg-ink px-4 py-2 font-mono text-ui font-semibold text-on-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                            : "min-h-10 rounded-ctl border border-line-strong bg-surface px-4 py-2 font-mono text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                        }
                      >
                        dₖ = {optionDk}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-ui font-semibold text-text">{copy.tfScalingLabel}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-scaling-toggle="on"
                      aria-pressed={applySqrtDkScaling}
                      onClick={() => setApplySqrtDkScaling(true)}
                      className={
                        applySqrtDkScaling
                          ? "min-h-10 rounded-ctl bg-ink px-3.5 py-2 text-ui font-semibold text-on-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                          : "min-h-10 rounded-ctl border border-line-strong bg-surface px-3.5 py-2 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                      }
                    >
                      {copy.tfScalingOn}
                    </button>
                    <button
                      type="button"
                      data-scaling-toggle="off"
                      aria-pressed={!applySqrtDkScaling}
                      onClick={() => setApplySqrtDkScaling(false)}
                      className={
                        !applySqrtDkScaling
                          ? "min-h-10 rounded-ctl bg-warn px-3.5 py-2 text-ui font-semibold text-on-accent focus-visible:outline-2 focus-visible:outline-focus-ring"
                          : "min-h-10 rounded-ctl border border-line-strong bg-surface px-3.5 py-2 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                      }
                    >
                      {copy.tfScalingOff}
                    </button>
                  </div>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-sm border border-line bg-bg p-3">
                  <dt className="text-meta text-text-3">{copy.tfRawVarLabel}</dt>
                  <dd
                    data-raw-variance={String(transformerState.rawLogitVariance)}
                    className="mt-1 font-mono text-lg font-semibold text-warn"
                  >
                    {transformerState.rawLogitVariance.toFixed(2)} ({transformerState.dk}×)
                  </dd>
                </div>
                <div className="rounded-sm border border-line bg-bg p-3">
                  <dt className="text-meta text-text-3">{copy.tfActiveVarLabel}</dt>
                  <dd
                    data-active-variance={String(transformerState.activeLogitVariance)}
                    className="mt-1 font-mono text-lg font-semibold text-text"
                  >
                    {transformerState.activeLogitVariance.toFixed(2)}
                  </dd>
                </div>
                <div className="rounded-sm border border-line bg-bg p-3">
                  <dt className="text-meta text-text-3">{copy.tfMaxWeightLabel}</dt>
                  <dd
                    data-max-weight={transformerState.activeMaxWeight.toFixed(4)}
                    className="mt-1 font-mono text-lg font-semibold text-accent"
                  >
                    {transformerState.activeMaxWeight.toFixed(4)}
                  </dd>
                </div>
                <div className="rounded-sm border border-line bg-bg p-3">
                  <dt className="text-meta text-text-3">{copy.tfGradLabel}</dt>
                  <dd className="mt-1 font-mono text-lg font-semibold text-text">
                    {transformerState.meanSoftmaxGradientSensitivity.toFixed(4)}
                  </dd>
                </div>
              </dl>

              <div className="overflow-x-auto rounded-md border border-line bg-bg p-4">
                <p className="mb-3 text-meta font-medium text-text-2">{copy.tfMatrixCaption}</p>
                <table
                  data-attention-matrix={String(transformerState.dk)}
                  className="w-full border-collapse text-center font-mono text-ui"
                >
                  <thead>
                    <tr>
                      <th className="border border-line bg-surface-2 px-2.5 py-2 text-left text-meta text-text-3">
                        Q \ K
                      </th>
                      {transformerState.tokens.map((token) => (
                        <th
                          key={token}
                          scope="col"
                          className="border border-line bg-surface-2 px-2.5 py-2 font-semibold text-text"
                        >
                          {token}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {transformerState.activeWeights.map((row, rowIdx) => (
                      <tr key={transformerState.tokens[rowIdx]}>
                        <th
                          scope="row"
                          className="border border-line bg-surface-2 px-2.5 py-2 text-left font-semibold text-text"
                        >
                          {transformerState.tokens[rowIdx]}
                        </th>
                        {row.map((weight, colIdx) => (
                          <td
                            key={`${rowIdx}-${colIdx}`}
                            className={`border border-line px-2.5 py-2 tabular-nums ${attentionCellClass(weight)}`}
                          >
                            {weight.toFixed(3)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-3 text-ui font-medium text-text-2">
                  {transformerState.saturationRegime === "saturated"
                    ? copy.tfRegimeSaturated
                    : transformerState.saturationRegime === "peaking"
                      ? copy.tfRegimePeaking
                      : copy.tfRegimeHealthy}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Voluntary Blind-Test Verification Card & Transparent 3-Point Rubric */}
        <section
          aria-labelledby="vellum-blind-heading"
          className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-7"
        >
          <h2 id="vellum-blind-heading" className="font-serif text-xl font-semibold text-text">
            {copy.blindSectionHeading}
          </h2>
          <p className="mt-1.5 text-ui text-text-2">{copy.blindSectionSub}</p>

          <fieldset
            disabled={activeGrade !== null}
            className="mt-5 min-w-0 space-y-3"
          >
            <legend className="font-serif text-read font-semibold text-text">
              {example.blindQuestion[locale]}
            </legend>
            <div className="divide-y divide-line rounded-md border border-line">
              {example.blindOptions.map((opt) => (
                <label
                  key={opt.id}
                  className="flex min-h-12 items-baseline gap-3 px-4 py-3 has-checked:bg-accent-soft has-enabled:cursor-pointer has-enabled:hover:bg-surface-2"
                >
                  <input
                    type="radio"
                    name={`blind-${example.id}`}
                    value={opt.id}
                    checked={selectedOption === opt.id}
                    onChange={() => setSelectedOption(opt.id)}
                    className="shrink-0 accent-accent"
                  />
                  <span className="text-read text-text">{opt.label[locale]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {!activeGrade && (
            <div className="mt-5">
              <button
                type="button"
                data-submit-blind=""
                disabled={selectedOption === null}
                onClick={handleSubmitBlind}
                className="inline-flex min-h-11 items-center gap-2 rounded-ctl bg-ink px-5 py-2.5 text-ui font-semibold text-on-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-45"
              >
                <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                <span>{copy.submitBlind}</span>
              </button>
            </div>
          )}

          {activeGrade && (
            <div className="mt-6 space-y-5 border-t border-line-strong pt-5">
              {/* 15s Micro-Followup when 2/3 rubric points pass */}
              {activeGrade.followupDecision.outcome === "trigger_micro_followup" && (
                <div
                  data-micro-followup=""
                  className="rounded-md border border-warn bg-warn-soft p-4"
                >
                  <p className="flex items-center gap-1.5 text-ui font-semibold text-warn">
                    <HelpCircle aria-hidden="true" className="h-4 w-4" />
                    <span>{copy.followupHeading}</span>
                  </p>
                  <p className="mt-2 font-serif text-read text-text">
                    {activeGrade.followupDecision.promptHint}
                  </p>
                  <div className="mt-3 space-y-2">
                    {example.microFollowup.choices.map((choice) => (
                      <label
                        key={choice.id}
                        className="flex min-h-11 cursor-pointer items-baseline gap-2.5 rounded-sm border border-line bg-surface px-3 py-2.5 has-checked:border-accent has-checked:bg-accent-soft"
                      >
                        <input
                          type="radio"
                          name={`followup-${example.id}`}
                          value={choice.id}
                          checked={followupChoice === choice.id}
                          onChange={() => setFollowupChoice(choice.id)}
                          className="shrink-0 accent-accent"
                        />
                        <span className="text-ui text-text">{choice.label[locale]}</span>
                      </label>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-submit-followup=""
                      disabled={followupChoice === null}
                      onClick={handleSubmitFollowup}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-ctl bg-ink px-4 py-2 text-ui font-semibold text-on-ink disabled:opacity-45"
                    >
                      <span>{copy.submitFollowup}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetBlind}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-ctl border border-line-strong bg-surface px-3.5 py-2 text-ui font-medium text-text"
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>{copy.resetBlind}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Diagnosis & Error Classification Banner */}
              <div
                role="status"
                aria-live="polite"
                className={
                  activeGrade.passed
                    ? "rounded-md border border-accent bg-accent-soft p-4"
                    : "rounded-md border border-line bg-surface-2 p-4"
                }
              >
                {activeGrade.errorClassification && (
                  <p className="mb-1.5 inline-flex items-center gap-1.5 text-meta font-semibold text-text-2">
                    <Info aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>
                      {activeGrade.errorClassification === "slip"
                        ? copy.slipBadge
                        : copy.misconceptionBadge}
                    </span>
                  </p>
                )}
                <p className="font-serif text-read font-medium text-text">
                  {activeGrade.diagnosis}
                </p>
                {activeGrade.passed && (
                  <p className="mt-1.5 text-meta text-text-2">
                    {activeTicket ? copy.ticketReadyNote : copy.ticketOfflineNote}
                  </p>
                )}
              </div>

              {/* 3 Transparent Rubric Checkpoints */}
              <div>
                <h3 className="text-ui font-semibold text-text">{copy.rubricHeading}</h3>
                <ul className="mt-3 grid gap-3 sm:grid-cols-3">
                  {activeGrade.rubric.map((cp) => (
                    <li
                      key={cp.id}
                      data-rubric-point={cp.id}
                      data-rubric-passed={String(cp.passed)}
                      className="rounded-md border border-line bg-bg p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-meta font-semibold text-text">{cp.label}</span>
                        <span
                          className={
                            cp.passed
                              ? "rounded-pill bg-accent-soft px-2 py-0.5 text-micro font-semibold text-accent"
                              : "rounded-pill bg-surface-2 px-2 py-0.5 text-micro font-medium text-text-3"
                          }
                        >
                          {cp.passed ? copy.rubricPassedTag : copy.rubricMissingTag}
                        </span>
                      </div>
                      <p className="mt-2 text-ui text-text-2">{cp.explanation}</p>
                      {cp.evidenceQuote && (
                        <blockquote className="mt-2 border-l-2 border-line-strong pl-2.5 font-mono text-micro text-text-3">
                          {cp.evidenceQuote}
                        </blockquote>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Post-Seal Claim Actions or Retry */}
              <div className="flex flex-wrap items-center gap-3">
                {activeGrade.passed ? (
                  <>
                    <Link
                      href={authClaimHref}
                      className="inline-flex min-h-11 items-center gap-2 rounded-ctl bg-ink px-5 py-2.5 text-ui font-semibold text-on-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      <span>{entry === "/login" ? copy.loginToClaim : copy.registerToClaim}</span>
                      <ArrowRight aria-hidden="true" className="h-4 w-4" />
                    </Link>

                    {activeTicket && (
                      <button
                        type="button"
                        data-claim-seal-now=""
                        disabled={claimState.kind === "claiming"}
                        onClick={() => {
                          void handleClaimTicket(activeTicket.token);
                        }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl border border-line-strong bg-surface px-4 py-2 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
                      >
                        <span>
                          {claimState.kind === "claiming"
                            ? copy.claimingLabel
                            : copy.claimNowButton}
                        </span>
                      </button>
                    )}
                  </>
                ) : (
                  activeGrade.followupDecision.outcome !== "trigger_micro_followup" && (
                    <button
                      type="button"
                      onClick={handleResetBlind}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl border border-line-strong bg-surface px-4 py-2 text-ui font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      <RotateCcw aria-hidden="true" className="h-4 w-4" />
                      <span>{copy.resetBlind}</span>
                    </button>
                  )
                )}
              </div>

              {(claimState.kind === "claimed" || claimState.kind === "error") && (
                <p
                  role="status"
                  className={
                    claimState.kind === "claimed"
                      ? "text-ui font-medium text-accent"
                      : "text-ui font-medium text-warn"
                  }
                >
                  {claimState.message}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
