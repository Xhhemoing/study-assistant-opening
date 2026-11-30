/**
 * Closed-Core Two-Stage Wheel-Spinning Micro-Probe & Tutor Anomaly Escalation.
 *
 * Stage 1: Detects wheel-spinning on a single learning target via the 20-minute
 * sliding-window guard and issues a low-intrusion micro-probe distinguishing:
 *   - prerequisite_gap (missing prerequisite concept)
 *   - prompt_misread (misreading conditions/goal)
 *   - cognitive_overload (too many steps / working-memory saturation)
 *
 * Stage 2: Escalates into a de-identified structured CoPilot record only when
 * either the learner confirms a blocker on the micro-probe OR another
 * non-productive failure occurs while Stage 1 is pending.
 *
 * Pure browser-safe deterministic TypeScript — zero Node/DB/AI imports.
 */
import type { WheelSpinningAttemptEvent, WheelSpinningGuardDecision, WheelSpinningThresholds } from "./types";
import { wheelSpinningGuard } from "./wheel-spinning-guard";

export type AnomalyEscalationCategory =
  | "prerequisite_gap"
  | "prompt_misread"
  | "cognitive_overload"
  | "compound_stall";

export type MicroProbeChoice =
  | "prerequisite_gap"
  | "prompt_misread"
  | "cognitive_overload"
  | "still_blocked"
  | "self_resolved";

export type AnomalyEscalationTrigger =
  | "probe_confirmed_blocker"
  | "post_probe_repeated_failure";

export type AnomalyEscalationSignalsSummary = Readonly<{
  repeatedFailure: boolean;
  dwellStall: boolean;
  hintSaturation: boolean;
  lowVelocity: boolean;
  trailingNonProductiveErrors: number;
  activeWindowDwellMs: number;
  hintEscalationCount: number;
}>;

export type MicroProbeOption = Readonly<{
  choice: MicroProbeChoice;
  label: string;
  description: string;
}>;

export type Stage1MicroProbeSpec = Readonly<{
  prompt: string;
  options: readonly MicroProbeOption[];
}>;

export type ExistingStage1PendingState = Readonly<{
  targetKey: string;
  targetLabel: string;
  tentativeCategory: AnomalyEscalationCategory;
  consecutiveFailures: number;
  activeDwellMs: number;
  hintEscalations: number;
  createdAtMs: number;
  signals: AnomalyEscalationSignalsSummary;
}>;

export type TwoStageAnomalyEvaluationInput = {
  targetKey: string;
  targetLabel: string;
  nowMs: number;
  events?: readonly WheelSpinningAttemptEvent[];
  thresholds?: WheelSpinningThresholds;
  learnerContextNote?: string | null;
  existingStage1?: ExistingStage1PendingState | null;
  probeResponse?: {
    choice: MicroProbeChoice;
    learnerNote?: string | null;
  } | null;
};

export type TwoStageAnomalyEvaluationDecision =
  | Readonly<{
      stage: 0;
      action: "continue";
      targetKey: string;
      targetLabel: string;
      guardDecision: WheelSpinningGuardDecision | null;
    }>
  | Readonly<{
      stage: 1;
      action: "issue_micro_probe";
      status: "pending_probe";
      targetKey: string;
      targetLabel: string;
      category: AnomalyEscalationCategory;
      consecutiveFailures: number;
      activeDwellMs: number;
      hintEscalations: number;
      probe: Stage1MicroProbeSpec;
      redactedSummary: string;
      recommendedAction: string;
      signals: AnomalyEscalationSignalsSummary;
      guardDecision: WheelSpinningGuardDecision;
    }>
  | Readonly<{
      stage: 1;
      action: "resolve_at_probe";
      status: "resolved";
      targetKey: string;
      targetLabel: string;
      category: AnomalyEscalationCategory;
      probeChoice: MicroProbeChoice | null;
      redactedSummary: string;
      recommendedAction: string;
      resolutionNote: string;
      signals: AnomalyEscalationSignalsSummary;
    }>
  | Readonly<{
      stage: 2;
      action: "escalate_to_desk";
      status: "escalated";
      targetKey: string;
      targetLabel: string;
      category: AnomalyEscalationCategory;
      escalationTrigger: AnomalyEscalationTrigger;
      probeChoice: MicroProbeChoice | null;
      consecutiveFailures: number;
      activeDwellMs: number;
      hintEscalations: number;
      redactedSummary: string;
      recommendedAction: string;
      signals: AnomalyEscalationSignalsSummary;
    }>;

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_PATTERN = /https?:\/\/[^\s)\]]+/gi;
const SECRET_TOKEN_PATTERN = /\b(?:sk|rk|pk|ghp|gho|eyJ)[A-Za-z0-9_.-]{12,}\b/g;
const PHONE_PATTERN = /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)|(?<!\d)\d{3}[-\s]\d{4}[-\s]\d{4}(?!\d)/g;
const LONG_ID_NUMBER_PATTERN = /(?<!\d)\d{8,18}[Xx]?(?!\d)/g;

const MICRO_PROBE_OPTIONS: readonly MicroProbeOption[] = Object.freeze([
  Object.freeze({
    choice: "prerequisite_gap",
    label: "前置概念缺失",
    description: "不确定该用哪个前置定义或公式切入第一步",
  }),
  Object.freeze({
    choice: "prompt_misread",
    label: "审题误读",
    description: "可能漏看了题干限制条件或误解了求解目标",
  }),
  Object.freeze({
    choice: "cognitive_overload",
    label: "认知过载",
    description: "推导步骤较多有点绕晕，想先拆成小步缓一缓",
  }),
  Object.freeze({
    choice: "self_resolved",
    label: "刚理清思路",
    description: "已经找到卡点，可以继续独立尝试",
  }),
]);

/**
 * Strips direct personal identifiers, URLs, credentials, and long numeric IDs
 * so stored escalation records remain strictly de-identified.
 */
export function redactEscalationText(
  raw: string | null | undefined,
  maxLength = 240,
): string {
  if (typeof raw !== "string") return "";
  const sanitized = raw
    .replace(URL_PATTERN, "[已脱敏链接]")
    .replace(EMAIL_PATTERN, "[已脱敏邮箱]")
    .replace(SECRET_TOKEN_PATTERN, "[已脱敏凭据]")
    .replace(PHONE_PATTERN, "[已脱敏电话]")
    .replace(LONG_ID_NUMBER_PATTERN, "[已脱敏编号]")
    .replace(/\s+/g, " ")
    .trim();

  if (sanitized.length <= maxLength) {
    return sanitized;
  }
  return `${sanitized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function anomalyCategoryLabel(category: AnomalyEscalationCategory): string {
  switch (category) {
    case "prerequisite_gap":
      return "前置概念缺失";
    case "prompt_misread":
      return "审题误读";
    case "cognitive_overload":
      return "认知过载";
    case "compound_stall":
      return "复合卡点";
  }
}

/**
 * Maps sliding-window wheel-spinning signals/metrics to an initial Stage 1
 * diagnostic hypothesis before the learner answers the micro-probe.
 */
export function inferTentativeAnomalyCategory(
  decision: WheelSpinningGuardDecision,
): AnomalyEscalationCategory {
  const { signals, metrics } = decision;
  if (
    signals.repeatedFailure &&
    signals.dwellStall &&
    signals.hintSaturation &&
    signals.lowVelocity
  ) {
    return "compound_stall";
  }
  if (
    signals.repeatedFailure &&
    !signals.hintSaturation &&
    metrics.medianLatencyMs !== null &&
    metrics.medianLatencyMs > 0 &&
    metrics.medianLatencyMs <= 45_000
  ) {
    return "prompt_misread";
  }
  if (metrics.latencySpikeDetected || (signals.dwellStall && !signals.hintSaturation)) {
    return "cognitive_overload";
  }
  if (signals.hintSaturation) {
    return "prerequisite_gap";
  }
  return metrics.activeWindowDwellMs >= 600_000 ? "cognitive_overload" : "prerequisite_gap";
}

export function buildStage1MicroProbe(
  category: AnomalyEscalationCategory,
  targetLabel: string,
): Stage1MicroProbeSpec {
  const safeTarget = redactEscalationText(targetLabel, 80) || "当前学习目标";
  const focusHint =
    category === "prompt_misread"
      ? "先别急着重算，花 10 秒核对一下是不是题干条件有歧义："
      : category === "cognitive_overload"
        ? "你已经在同一目标专注思考了一会儿，先停一下减轻负担："
        : "发现你在同一目标连续受阻，先用一个小问题定位卡点：";

  return Object.freeze({
    prompt: `围绕「${safeTarget}」，${focusHint}此刻最接近哪种情况？`,
    options: MICRO_PROBE_OPTIONS,
  });
}

export function buildRecommendedCoPilotAction(
  category: AnomalyEscalationCategory,
  stage: 1 | 2,
): string {
  if (stage === 1) {
    switch (category) {
      case "prerequisite_gap":
        return "先通过微探针确认是否缺少前置概念，避免直接铺开整道题的完整解答。";
      case "prompt_misread":
        return "先引导逐条圈出已知条件与目标量，确认题意后再继续作答。";
      case "cognitive_overload":
        return "先暂停长链路推导，确认是否需要将当前任务拆成 2–3 分钟微步骤。";
      case "compound_stall":
        return "先用微探针区分是题意偏差还是前置概念受阻，再决定跟进策略。";
    }
  }

  switch (category) {
    case "prerequisite_gap":
      return "暂停同难度重复练习，先用 2–3 分钟回归前置概念最小例题，完成一步填空微巩固后再回到原目标。";
    case "prompt_misread":
      return "将题干拆为「已知条件 / 隐含限制 / 求解目标」三项清单逐一核对，修正审题偏差后重做关键一步。";
    case "cognitive_overload":
      return "立即收束当前长推导，只保留第一个可独立完成的子步骤作为成功支点，其余部分顺延至下一学习时段。";
    case "compound_stall":
      return "切换为分步协同诊断：先对齐题意边界，再补齐一个核心前置概念，并把原综合题顺延复测。";
  }
}

export function buildRedactedEscalationSummary(input: {
  stage: 1 | 2;
  targetLabel: string;
  category: AnomalyEscalationCategory;
  consecutiveFailures: number;
  activeDwellMs: number;
  hintEscalations: number;
  escalationTrigger?: AnomalyEscalationTrigger | null;
  learnerNote?: string | null;
}): string {
  const safeTarget = redactEscalationText(input.targetLabel, 80) || "当前学习目标";
  const dwellMinutes = Math.max(1, Math.round(input.activeDwellMs / 60_000));
  const categoryText = anomalyCategoryLabel(input.category);
  const note = redactEscalationText(input.learnerNote, 140);

  if (input.stage === 1) {
    const base = `阶段一微探针已触发：在「${safeTarget}」连续受阻 ${input.consecutiveFailures} 次（有效停留约 ${dwellMinutes} 分钟，提示步数 ${input.hintEscalations}），初步倾向「${categoryText}」，等待微探针反馈。`;
    return note ? `${base} 备注摘要：${note}` : base;
  }

  const triggerText =
    input.escalationTrigger === "probe_confirmed_blocker"
      ? "微探针确认受阻"
      : "微探针待反馈期间再次受阻";
  const base = `阶段二协同升级（${triggerText}）：在「${safeTarget}」累计连续受阻 ${input.consecutiveFailures} 次（有效停留约 ${dwellMinutes} 分钟，提示步数 ${input.hintEscalations}），归类为「${categoryText}」。`;
  return note ? `${base} 脱敏补充：${note}` : base;
}

function summarizeGuardSignals(decision: WheelSpinningGuardDecision): AnomalyEscalationSignalsSummary {
  return Object.freeze({
    repeatedFailure: decision.signals.repeatedFailure,
    dwellStall: decision.signals.dwellStall,
    hintSaturation: decision.signals.hintSaturation,
    lowVelocity: decision.signals.lowVelocity,
    trailingNonProductiveErrors: Math.max(0, Math.trunc(decision.metrics.trailingNonProductiveErrors)),
    activeWindowDwellMs: Math.max(0, Math.round(decision.metrics.activeWindowDwellMs)),
    hintEscalationCount: Math.max(0, Math.trunc(decision.metrics.hintEscalationCount)),
  });
}

function resolveCategoryFromProbeChoice(
  choice: Exclude<MicroProbeChoice, "self_resolved">,
  fallback: AnomalyEscalationCategory,
): AnomalyEscalationCategory {
  if (choice === "still_blocked") {
    return fallback === "compound_stall" ? "compound_stall" : "compound_stall";
  }
  return choice;
}

/**
 * Deterministic two-stage wheel-spinning evaluation & escalation state machine.
 */
export function evaluateTwoStageAnomalyEscalation(
  input: TwoStageAnomalyEvaluationInput,
): TwoStageAnomalyEvaluationDecision {
  const targetKey = input.targetKey.trim();
  if (!targetKey) {
    throw new RangeError("targetKey must be a non-empty string");
  }
  if (!Number.isFinite(input.nowMs)) {
    throw new RangeError("nowMs must be a finite timestamp");
  }
  const safeTargetLabel = redactEscalationText(input.targetLabel, 200) || "当前学习目标";

  // Stage 2 Path A: Learner responded to an active Stage 1 micro-probe.
  if (input.existingStage1 && input.probeResponse) {
    const existing = input.existingStage1;
    const { choice, learnerNote } = input.probeResponse;

    if (choice === "self_resolved") {
      const note = redactEscalationText(learnerNote, 180);
      return Object.freeze({
        stage: 1,
        action: "resolve_at_probe",
        status: "resolved",
        targetKey,
        targetLabel: safeTargetLabel,
        category: existing.tentativeCategory,
        probeChoice: "self_resolved",
        redactedSummary: `微探针自检已解开：在「${redactEscalationText(safeTargetLabel, 80)}」通过微探针理清思路，无需升级。`,
        recommendedAction: "保持当前节奏，独立完成下一步验证以巩固理解。",
        resolutionNote: note || "通过微探针自行理清思路并恢复作答。",
        signals: existing.signals,
      });
    }

    const confirmedCategory = resolveCategoryFromProbeChoice(
      choice,
      existing.tentativeCategory,
    );
    const consecutiveFailures = Math.max(1, existing.consecutiveFailures);
    return Object.freeze({
      stage: 2,
      action: "escalate_to_desk",
      status: "escalated",
      targetKey,
      targetLabel: safeTargetLabel,
      category: confirmedCategory,
      escalationTrigger: "probe_confirmed_blocker",
      probeChoice: choice,
      consecutiveFailures,
      activeDwellMs: existing.activeDwellMs,
      hintEscalations: existing.hintEscalations,
      redactedSummary: buildRedactedEscalationSummary({
        stage: 2,
        targetLabel: safeTargetLabel,
        category: confirmedCategory,
        consecutiveFailures,
        activeDwellMs: existing.activeDwellMs,
        hintEscalations: existing.hintEscalations,
        escalationTrigger: "probe_confirmed_blocker",
        learnerNote,
      }),
      recommendedAction: buildRecommendedCoPilotAction(confirmedCategory, 2),
      signals: existing.signals,
    });
  }

  const events = input.events ?? [];

  // Stage 2 Path B: Stage 1 micro-probe is pending, and new attempt events arrived.
  if (input.existingStage1) {
    const existing = input.existingStage1;
    if (events.length === 0) {
      return Object.freeze({
        stage: 0,
        action: "continue",
        targetKey,
        targetLabel: safeTargetLabel,
        guardDecision: null,
      });
    }

    const guardDecision = wheelSpinningGuard({
      taskId: targetKey,
      nowMs: input.nowMs,
      events,
      thresholds: input.thresholds,
    });

    const postProbeEvents = events.filter(
      (event) => event.timestampMs > existing.createdAtMs && event.timestampMs <= input.nowMs,
    );
    const latestEvent =
      postProbeEvents.length > 0
        ? postProbeEvents[postProbeEvents.length - 1]!
        : events[events.length - 1]!;

    if (latestEvent.isCorrect && !latestEvent.assisted) {
      return Object.freeze({
        stage: 1,
        action: "resolve_at_probe",
        status: "resolved",
        targetKey,
        targetLabel: safeTargetLabel,
        category: existing.tentativeCategory,
        probeChoice: null,
        redactedSummary: `独立作答通过：在「${redactEscalationText(safeTargetLabel, 80)}」已完成独立正确作答，微探针自动闭环。`,
        recommendedAction: "已完成独立验证，可推进下一学习目标。",
        resolutionNote: "学习者已完成无提示正确作答，自动结束待探针状态。",
        signals: summarizeGuardSignals(guardDecision),
      });
    }

    const postProbeFailureCount = postProbeEvents.filter(
      (event) => !event.isCorrect && !event.hasValidIntermediateSteps,
    ).length;
    const totalFailuresIncreased =
      guardDecision.metrics.trailingNonProductiveErrors > existing.consecutiveFailures;
    const latestFailedAgain = !latestEvent.isCorrect && !latestEvent.hasValidIntermediateSteps;

    if (latestFailedAgain && (postProbeFailureCount >= 1 || totalFailuresIncreased)) {
      const signals = summarizeGuardSignals(guardDecision);
      const category = guardDecision.triggered
        ? inferTentativeAnomalyCategory(guardDecision)
        : existing.tentativeCategory;
      const consecutiveFailures = Math.max(
        existing.consecutiveFailures + 1,
        signals.trailingNonProductiveErrors,
      );
      const activeDwellMs = Math.max(existing.activeDwellMs, signals.activeWindowDwellMs);
      const hintEscalations = Math.max(existing.hintEscalations, signals.hintEscalationCount);

      return Object.freeze({
        stage: 2,
        action: "escalate_to_desk",
        status: "escalated",
        targetKey,
        targetLabel: safeTargetLabel,
        category,
        escalationTrigger: "post_probe_repeated_failure",
        probeChoice: null,
        consecutiveFailures,
        activeDwellMs,
        hintEscalations,
        redactedSummary: buildRedactedEscalationSummary({
          stage: 2,
          targetLabel: safeTargetLabel,
          category,
          consecutiveFailures,
          activeDwellMs,
          hintEscalations,
          escalationTrigger: "post_probe_repeated_failure",
          learnerNote: input.learnerContextNote,
        }),
        recommendedAction: buildRecommendedCoPilotAction(category, 2),
        signals,
      });
    }

    return Object.freeze({
      stage: 0,
      action: "continue",
      targetKey,
      targetLabel: safeTargetLabel,
      guardDecision,
    });
  }

  // Stage 1 Path: Fresh evaluation when no pending Stage 1 probe exists for targetKey.
  if (events.length === 0) {
    return Object.freeze({
      stage: 0,
      action: "continue",
      targetKey,
      targetLabel: safeTargetLabel,
      guardDecision: null,
    });
  }

  const guardDecision = wheelSpinningGuard({
    taskId: targetKey,
    nowMs: input.nowMs,
    events,
    thresholds: input.thresholds,
  });

  if (!guardDecision.triggered) {
    return Object.freeze({
      stage: 0,
      action: "continue",
      targetKey,
      targetLabel: safeTargetLabel,
      guardDecision,
    });
  }

  const category = inferTentativeAnomalyCategory(guardDecision);
  const signals = summarizeGuardSignals(guardDecision);
  const consecutiveFailures = Math.max(1, signals.trailingNonProductiveErrors);
  const probe = buildStage1MicroProbe(category, safeTargetLabel);

  return Object.freeze({
    stage: 1,
    action: "issue_micro_probe",
    status: "pending_probe",
    targetKey,
    targetLabel: safeTargetLabel,
    category,
    consecutiveFailures,
    activeDwellMs: signals.activeWindowDwellMs,
    hintEscalations: signals.hintEscalationCount,
    probe,
    redactedSummary: buildRedactedEscalationSummary({
      stage: 1,
      targetLabel: safeTargetLabel,
      category,
      consecutiveFailures,
      activeDwellMs: signals.activeWindowDwellMs,
      hintEscalations: signals.hintEscalationCount,
      learnerNote: input.learnerContextNote,
    }),
    recommendedAction: buildRecommendedCoPilotAction(category, 1),
    signals,
    guardDecision,
  });
}
