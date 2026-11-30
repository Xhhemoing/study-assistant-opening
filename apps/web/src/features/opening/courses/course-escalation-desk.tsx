"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Compass,
  HelpCircle,
  RefreshCw,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  tutorEscalationMutationResponseSchema,
  tutorEscalationQueueResponseSchema,
  type TutorAnomalyCategory,
  type TutorAnomalyEscalationRecord,
  type TutorEscalationQueueResponse,
  type TutorEscalationTransitionTargetStatus,
  type TutorMicroProbeChoice,
} from "@aistudy/contracts";
import { redactEscalationText } from "@aistudy/domain";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useConversationObjectHref } from "../assistant/conversation-object-context";
import {
  ContentBlock,
  ContentGrid,
  EmptyState,
  LoadError,
  LoadingRows,
  PageHeader,
  textareaClass,
  tone,
  ui,
} from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";

type QueueFilter = "all" | "pending_probe" | "escalated" | "acknowledged" | "closed";

type MicroProbeChoiceCardOption = {
  choice: TutorMicroProbeChoice;
  title: string;
  hint: string;
};

const PROBE_CHOICE_OPTIONS: readonly MicroProbeChoiceCardOption[] = [
  {
    choice: "prerequisite_gap",
    title: "前置概念缺失",
    hint: "不确定该用哪个前置定义、定理或公式切入第一步",
  },
  {
    choice: "prompt_misread",
    title: "审题误读",
    hint: "刚才漏看了限制条件，或对求解目标理解有偏差",
  },
  {
    choice: "cognitive_overload",
    title: "认知过载",
    hint: "推导链条太长有点绕晕，想先拆成小步骤缓一缓",
  },
  {
    choice: "self_resolved",
    title: "刚理清思路",
    hint: "已经自己找到卡点，不需要升级跟进",
  },
];

export function buildManualEscalationTargetKey(rawLabel: string): string {
  const sanitized = redactEscalationText(rawLabel, 64)
    .replace(/…$/u, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `manual:${sanitized || "current-unit"}`;
}

function createDedupeKey(courseId: string, targetKey: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `desk:${courseId}:${targetKey.slice(0, 48)}:${rand}`;
}

function categoryMeta(category: TutorAnomalyCategory): { label: string; badgeTone: string } {
  switch (category) {
    case "prerequisite_gap":
      return { label: "前置概念缺失", badgeTone: tone.warning };
    case "prompt_misread":
      return { label: "审题误读", badgeTone: tone.neutral };
    case "cognitive_overload":
      return { label: "认知过载", badgeTone: tone.warning };
    case "compound_stall":
      return { label: "复合卡点", badgeTone: tone.danger };
  }
}

function statusMeta(record: TutorAnomalyEscalationRecord): {
  label: string;
  badgeTone: string;
  Icon: typeof Sparkles;
} {
  switch (record.status) {
    case "pending_probe":
      return { label: "阶段一 · 待微探针确认", badgeTone: tone.warning, Icon: HelpCircle };
    case "escalated":
      return { label: "阶段二 · 待协同跟进", badgeTone: tone.danger, Icon: AlertTriangle };
    case "acknowledged":
      return { label: "阶段二 · 跟进处理中", badgeTone: tone.warning, Icon: Compass };
    case "resolved":
      return { label: "已解决闭环", badgeTone: tone.success, Icon: CheckCircle2 };
    case "dismissed":
      return { label: "已暂缓关闭", badgeTone: tone.neutral, Icon: XCircle };
  }
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (
      data &&
      typeof data === "object" &&
      "error" in data &&
      data.error &&
      typeof data.error === "object" &&
      "message" in data.error &&
      typeof data.error.message === "string"
    ) {
      return data.error.message;
    }
  } catch {
    // Ignore malformed error body and fall back to friendly copy.
  }
  return fallback;
}

function EscalationItemCard({
  courseId,
  item,
  busyId,
  onRespondProbe,
  onTransitionStatus,
}: {
  courseId: string;
  item: TutorAnomalyEscalationRecord;
  busyId: string | null;
  onRespondProbe: (
    escalationId: string,
    choice: TutorMicroProbeChoice,
    learnerNote: string,
  ) => Promise<void>;
  onTransitionStatus: (
    escalationId: string,
    nextStatus: TutorEscalationTransitionTargetStatus,
    resolutionNote: string,
  ) => Promise<void>;
}) {
  const withConversation = useConversationObjectHref();
  const headingId = useId();
  const noteInputId = useId();
  const [selectedChoice, setSelectedChoice] = useState<TutorMicroProbeChoice>("prerequisite_gap");
  const [noteText, setNoteText] = useState(item.resolutionNote ?? "");

  const statusInfo = statusMeta(item);
  const categoryInfo = categoryMeta(item.category);
  const StatusIcon = statusInfo.Icon;
  const isBusy = busyId === item.id;
  const dwellMinutes = Math.max(1, Math.round(item.activeDwellMs / 60_000));

  return (
    <article
      aria-labelledby={headingId}
      className={`${ui.panel} space-y-4 p-5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`${ui.badge} ${statusInfo.badgeTone}`}>
              <StatusIcon size={13} aria-hidden="true" />
              {statusInfo.label}
            </span>
            <span className={`${ui.badge} ${categoryInfo.badgeTone}`}>
              {categoryInfo.label}
            </span>
            {item.escalationTrigger ? (
              <span className={`${ui.badge} ${tone.neutral}`}>
                {item.escalationTrigger === "probe_confirmed_blocker"
                  ? "微探针确认受阻"
                  : "探针期间再次受阻"}
              </span>
            ) : null}
          </div>
          <h3 id={headingId} className="break-words text-base font-semibold text-text">
            {item.targetLabel}
          </h3>
        </div>
        <p className="text-xs tabular-nums text-text-3">
          连续受阻 {item.consecutiveFailures} 次 · 专注约 {dwellMinutes} 分钟 · 提示 {item.hintEscalations} 步
        </p>
      </div>

      {item.status === "pending_probe" ? (
        <div className="space-y-4 rounded-card border border-line bg-surface-2/60 p-4">
          <p className="text-sm font-medium leading-6 text-text">{item.probePrompt}</p>
          <div
            role="radiogroup"
            aria-label="选择当前最接近的受阻原因"
            className="grid gap-2.5 sm:grid-cols-2"
          >
            {PROBE_CHOICE_OPTIONS.map((option) => {
              const checked = selectedChoice === option.choice;
              return (
                <button
                  key={option.choice}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={isBusy}
                  onClick={() => setSelectedChoice(option.choice)}
                  className={`rounded-card border p-3 text-left transition-colors ${
                    checked
                      ? "border-accent bg-accent-soft/45 text-text"
                      : "border-line bg-surface text-text-2 hover:border-line-strong hover:text-text"
                  }`}
                >
                  <span className="block text-sm font-medium text-text">{option.title}</span>
                  <span className="mt-1 block text-xs leading-5 text-text-2">{option.hint}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <label htmlFor={noteInputId} className={ui.label}>
              补充一句你卡住的位置（选填，个人联系方式会自动脱敏）
            </label>
            <textarea
              id={noteInputId}
              rows={2}
              maxLength={400}
              disabled={isBusy}
              value={noteText}
              onChange={(event) => setNoteText(event.target.value)}
              placeholder="例如：不确定第二步递推边界为什么取开区间"
              className={textareaClass}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onRespondProbe(item.id, selectedChoice, noteText)}
              className={ui.primary}
            >
              <Sparkles size={15} aria-hidden="true" />
              {selectedChoice === "self_resolved"
                ? "确认已理清并结束探针"
                : "确认卡点并生成阶段二跟进方案"}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onTransitionStatus(item.id, "dismissed", noteText)}
              className={ui.quiet}
            >
              暂不处理
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2 rounded-card border border-line bg-surface-2/50 p-4">
            <p className="text-xs font-medium text-text-2">脱敏诊断摘要</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-text">
              {item.redactedSummary}
            </p>
          </div>

          <div className="space-y-1.5 rounded-card border border-accent/35 bg-accent-soft/35 p-4">
            <p className="text-xs font-medium text-accent">助教协同建议行动</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-text">
              {item.recommendedAction}
            </p>
          </div>

          {item.status === "escalated" || item.status === "acknowledged" ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor={noteInputId} className={ui.label}>
                  跟进备注或解决心得（选填，敏感个人信息会自动脱敏）
                </label>
                <textarea
                  id={noteInputId}
                  rows={2}
                  maxLength={500}
                  disabled={isBusy}
                  value={noteText}
                  onChange={(event) => setNoteText(event.target.value)}
                  placeholder="记录本次拆解后的关键突破点，方便后续复习回顾"
                  className={textareaClass}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {item.status === "escalated" ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onTransitionStatus(item.id, "acknowledged", noteText)}
                    className={ui.secondary}
                  >
                    接手跟进
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onTransitionStatus(item.id, "resolved", noteText)}
                  className={ui.primary}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  标记已解决
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onTransitionStatus(item.id, "dismissed", noteText)}
                  className={ui.quiet}
                >
                  暂缓关闭
                </button>
                <Link
                  href={withConversation(`/opening/courses/${encodeURIComponent(courseId)}/study`)}
                  className={ui.quiet}
                >
                  <BookOpen size={14} aria-hidden="true" />
                  回到课程学习
                </Link>
                <Link
                  href={withConversation(
                    `/opening/courses/${encodeURIComponent(courseId)}/teachback`,
                  )}
                  className={ui.quiet}
                >
                  进入费曼讲台复盘
                </Link>
              </div>
            </div>
          ) : item.resolutionNote ? (
            <p className="text-xs leading-5 text-text-2">闭环记录：{item.resolutionNote}</p>
          ) : null}
        </div>
      )}
    </article>
  );
}

export function CourseEscalationDesk({
  courseId,
  initialTargetKey,
  initialTargetLabel,
}: {
  courseId: string;
  initialTargetKey?: string;
  initialTargetLabel?: string;
}) {
  const withConversation = useConversationObjectHref();
  const targetInputId = useId();
  const noteInputId = useId();

  const [queue, setQueue] = useState<TutorEscalationQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submittingCheck, setSubmittingCheck] = useState(false);

  const [targetLabelInput, setTargetLabelInput] = useState(initialTargetLabel ?? "");
  const [contextNoteInput, setContextNoteInput] = useState("");

  const endpoint = useMemo(
    () => `/api/opening/courses/${encodeURIComponent(courseId)}/escalations`,
    [courseId],
  );

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(endpoint, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "升级队列暂时无法读取，请稍后重试。"));
      }
      const raw: unknown = await response.json();
      setQueue(tutorEscalationQueueResponseSchema.parse(raw));
    } catch (error) {
      setLoadError(userFacingMessage(error, "升级队列暂时无法读取，请稍后重试。"));
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const filteredItems = useMemo(() => {
    const items = queue?.items ?? [];
    if (filter === "all") return items;
    if (filter === "closed") {
      return items.filter((item) => item.status === "resolved" || item.status === "dismissed");
    }
    return items.filter((item) => item.status === filter);
  }, [filter, queue]);

  async function handleStartMicroProbe() {
    const trimmedLabel = targetLabelInput.trim() || initialTargetLabel?.trim() || "当前学习单元";
    const trimmedInitialKey = initialTargetKey?.trim();
    const resolvedKey = trimmedInitialKey
      ? trimmedInitialKey.toLowerCase().startsWith("manual:")
        ? buildManualEscalationTargetKey(trimmedInitialKey.slice("manual:".length))
        : trimmedInitialKey
      : buildManualEscalationTargetKey(trimmedLabel);

    setSubmittingCheck(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const nowMs = Date.now();
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "evaluate_attempt",
          targetKey: resolvedKey,
          targetLabel: trimmedLabel,
          dedupeKey: createDedupeKey(courseId, resolvedKey),
          nowMs,
          learnerContextNote: contextNoteInput.trim() || undefined,
          events: [
            {
              timestampMs: nowMs - 14 * 60_000,
              isCorrect: false,
              assisted: true,
              hasValidIntermediateSteps: false,
              dwellMs: 4 * 60_000,
              latencyMs: 240_000,
              hintEscalations: 1,
            },
            {
              timestampMs: nowMs - 8 * 60_000,
              isCorrect: false,
              assisted: true,
              hasValidIntermediateSteps: false,
              dwellMs: 5 * 60_000,
              latencyMs: 250_000,
              hintEscalations: 1,
            },
            {
              timestampMs: nowMs - 2 * 60_000,
              isCorrect: false,
              assisted: true,
              hasValidIntermediateSteps: false,
              dwellMs: 4 * 60_000,
              latencyMs: 250_000,
              hintEscalations: 1,
              bottomOutReached: true,
            },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "无法发起微探针诊断，请稍后重试。"));
      }
      const parsed = tutorEscalationMutationResponseSchema.parse(await response.json());
      if (parsed.outcome === "stage1_probe_issued") {
        setActionNotice("已开启阶段一低打扰微探针，请在下方选择最接近的受阻原因。");
      } else if (parsed.outcome === "stage2_escalated") {
        setActionNotice("检测到同一目标再次受阻，已自动生成阶段二协同跟进方案。");
      } else if (parsed.outcome === "existing_active") {
        setActionNotice("该学习目标已有进行中的诊断记录，可直接继续处理。");
      }
      setContextNoteInput("");
      await loadQueue();
    } catch (error) {
      setActionError(userFacingMessage(error, "无法发起微探针诊断，请稍后重试。"));
    } finally {
      setSubmittingCheck(false);
    }
  }

  async function handleRespondProbe(
    escalationId: string,
    probeChoice: TutorMicroProbeChoice,
    learnerNote: string,
  ) {
    setBusyId(escalationId);
    setActionError(null);
    setActionNotice(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "respond_probe",
          escalationId,
          probeChoice,
          learnerNote: learnerNote.trim() || undefined,
        }),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "微探针反馈保存失败，请重试。"));
      }
      const parsed = tutorEscalationMutationResponseSchema.parse(await response.json());
      setActionNotice(
        parsed.outcome === "probe_self_resolved"
          ? "已记录自行理清思路，本次微探针已闭环。"
          : "阶段二脱敏升级方案已生成，可按协同建议分步推进。",
      );
      await loadQueue();
    } catch (error) {
      setActionError(userFacingMessage(error, "微探针反馈保存失败，请重试。"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleTransitionStatus(
    escalationId: string,
    nextStatus: TutorEscalationTransitionTargetStatus,
    resolutionNote: string,
  ) {
    setBusyId(escalationId);
    setActionError(null);
    setActionNotice(null);
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          escalationId,
          nextStatus,
          resolutionNote: resolutionNote.trim() || undefined,
        }),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "状态更新失败，请刷新后重试。"));
      }
      tutorEscalationMutationResponseSchema.parse(await response.json());
      setActionNotice(
        nextStatus === "acknowledged"
          ? "已标记为跟进处理中。"
          : nextStatus === "resolved"
            ? "已标记为解决闭环。"
            : "已暂缓并关闭该条升级记录。",
      );
      await loadQueue();
    } catch (error) {
      setActionError(userFacingMessage(error, "状态更新失败，请刷新后重试。"));
    } finally {
      setBusyId(null);
    }
  }

  const headerFact = queue ? (
    <span className={`${ui.badge} ${queue.counts.activeTotal > 0 ? tone.warning : tone.neutral}`}>
      待探针 {queue.counts.pendingProbe} · 待跟进 {queue.counts.escalated + queue.counts.acknowledged}
    </span>
  ) : undefined;

  return (
    <ContentGrid className="px-4 pb-12 pt-4 sm:px-8">
      <PageHeader
        title={queue?.courseTitle ? `${queue.courseTitle} · 卡点微探针与升级台` : "卡点微探针与升级台"}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {headerFact}
            <button
              type="button"
              onClick={() => void loadQueue()}
              disabled={loading}
              className={ui.quiet}
            >
              <RefreshCw size={14} aria-hidden="true" />
              刷新队列
            </button>
            <Link
              href={withConversation(`/opening/courses/${encodeURIComponent(courseId)}`)}
              className={ui.secondary}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              返回课程
            </Link>
          </div>
        }
      />

      <ContentBlock width="wide" className="space-y-6">
        <section
          aria-labelledby="escalation-Launcher-heading"
          className={`${ui.panel} space-y-4 p-5`}
        >
          <div className="space-y-1">
            <h2 id="escalation-Launcher-heading" className="text-sm font-semibold text-text">
              两阶段打转自检与低打扰微探针
            </h2>
            <p className="text-xs leading-5 text-text-2">
              在同一学习目标连续受阻时，先通过阶段一微探针区分「前置概念缺失 / 审题误读 / 认知过载」，确认阻塞后再生成脱敏跟进方案。
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={targetInputId} className={ui.label}>
                当前卡住的学习目标
              </label>
              <input
                id={targetInputId}
                type="text"
                maxLength={200}
                value={targetLabelInput}
                onChange={(event) => setTargetLabelInput(event.target.value)}
                placeholder="例如：红黑树双黑修复旋转条件"
                className={ui.input}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={noteInputId} className={ui.label}>
                当前疑惑简述（选填，自动脱敏）
              </label>
              <input
                id={noteInputId}
                type="text"
                maxLength={240}
                value={contextNoteInput}
                onChange={(event) => setContextNoteInput(event.target.value)}
                placeholder="例如：看了两次提示还是不确定兄节点为红时怎么转"
                className={ui.input}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-text-3">
              记录仅限本课程本人可见，邮箱、电话与链接等敏感信息会自动脱敏。
            </p>
            <button
              type="button"
              disabled={submittingCheck}
              onClick={() => void handleStartMicroProbe()}
              className={ui.primary}
            >
              <Sparkles size={15} aria-hidden="true" />
              {submittingCheck ? "正在生成微探针…" : "发起卡点微探针"}
            </button>
          </div>
        </section>

        {actionNotice ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-card border border-accent/40 bg-accent-soft/45 px-4 py-3 text-sm text-text"
          >
            {actionNotice}
          </div>
        ) : null}

        {actionError ? (
          <div
            role="alert"
            className="rounded-card border border-danger/40 bg-danger-soft/50 px-4 py-3 text-sm text-danger"
          >
            {actionError}
          </div>
        ) : null}

        <div
          role="toolbar"
          aria-label="按处理阶段筛选升级队列"
          className={ui.segment}
        >
          {(
            [
              { id: "all", label: `全部 (${queue?.items.length ?? 0})` },
              { id: "pending_probe", label: `待微探针 (${queue?.counts.pendingProbe ?? 0})` },
              { id: "escalated", label: `待跟进 (${queue?.counts.escalated ?? 0})` },
              { id: "acknowledged", label: `处理中 (${queue?.counts.acknowledged ?? 0})` },
              {
                id: "closed",
                label: `已闭环 (${(queue?.counts.resolved ?? 0) + (queue?.counts.dismissed ?? 0)})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={ui.segmentItem}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <LoadingRows label="正在读取升级队列…" />
        ) : loadError ? (
          <LoadError message={loadError} onRetry={() => void loadQueue()} />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            title="当前筛选下暂无卡点升级记录"
            description="当你在同一学习目标反复受阻时，可从学习栏或上方入口发起低打扰微探针，定位问题并获得分步跟进建议。"
          />
        ) : (
          <div className="space-y-4">
            {filteredItems.map((item) => (
              <EscalationItemCard
                key={item.id}
                courseId={courseId}
                item={item}
                busyId={busyId}
                onRespondProbe={handleRespondProbe}
                onTransitionStatus={handleTransitionStatus}
              />
            ))}
          </div>
        )}
      </ContentBlock>
    </ContentGrid>
  );
}
