"use client";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  learningLifecycleCommitmentsResultSchema,
  learningLifecycleWriteCommandSchema,
  type DebtWriteDownSummary,
  type GoalLongTermCommitment,
  type LearningGoal,
  type LearningGoalList,
  type SynthesisArtifactKind,
  type SynthesisArtifactStatus,
} from "@aistudy/contracts";
import {
  addLocalDays,
  DEFAULT_DEBT_WRITE_DOWN_DAILY_CAP_CARDS,
  DEFAULT_DEBT_WRITE_DOWN_SPREAD_DAYS,
  DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS,
  SYNTHESIS_ARTIFACT_KIND_LABELS,
  SYNTHESIS_ARTIFACT_STATUS_LABELS,
} from "@aistudy/domain";
import { z } from "zod";
import { conversationObjectHref, validConversationId } from "../assistant/conversation-links";
import { ObjectConversationContext } from "../assistant/conversation-object-context";
import { createLearningGoalClient, type LearningGoalClient } from "./learning-goal-client";
import { createLearningManagementClient, LearningManagementRequestError, type LearningManagementClient } from "../planning/learning-management-client";
import { textareaClass, tone, ui } from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";

type Command = z.infer<typeof learningLifecycleWriteCommandSchema>;
const labels = {
  active: "继续推进",
  maintenance: "定期维护",
  reduced: "减负",
  paused: "暂停",
  archived: "归档目标",
  stopped: "停止目标",
};

function key(courseId: string) {
  return `aistudy:lifecycle-command:${courseId}`;
}
function restore(courseId: string): Command | null {
  try {
    const raw = sessionStorage.getItem(key(courseId));
    const value = raw ? learningLifecycleWriteCommandSchema.safeParse(JSON.parse(raw)) : null;
    return value?.success ? value.data : null;
  } catch {
    return null;
  }
}
function defaultIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

type LifecycleControlProps = {
  courseId: string;
  grouped?: boolean;
  originalConversationId?: string | null;
  goalsClient?: Pick<LearningGoalClient, "list">;
  client?: Pick<LearningManagementClient, "lifecycle">;
};

export function CourseLifecycleControl(props: LifecycleControlProps) {
  return <LifecycleControl key={props.courseId} {...props} />;
}

function LifecycleControl({
  courseId,
  grouped = false,
  originalConversationId,
  goalsClient,
  client: suppliedClient,
}: LifecycleControlProps) {
  const contextConversationId = useContext(ObjectConversationContext);
  const conversationId = originalConversationId ?? contextConversationId;
  const client = useMemo(() => suppliedClient ?? createLearningManagementClient(), [suppliedClient]);
  const goalClient = useMemo(() => goalsClient ?? createLearningGoalClient(), [goalsClient]);

  const [data, setData] = useState<LearningGoalList | null>(null);
  const [commitments, setCommitments] = useState<Record<string, GoalLongTermCommitment>>({});
  const [goalId, setGoalId] = useState("");
  const [lifecycle, setLifecycle] = useState<LearningGoal["lifecycle"]>("active");
  const [interval, setInterval] = useState("7");
  const [hibernationReason, setHibernationReason] = useState("");
  const [enableWriteDown, setEnableWriteDown] = useState(false);
  const [spreadDays, setSpreadDays] = useState(String(DEFAULT_DEBT_WRITE_DOWN_SPREAD_DAYS));
  const [dailyCapCards, setDailyCapCards] = useState(String(DEFAULT_DEBT_WRITE_DOWN_DAILY_CAP_CARDS));
  const [lastWriteDown, setLastWriteDown] = useState<DebtWriteDownSummary | null>(null);

  const [includeWoop, setIncludeWoop] = useState(false);
  const [wish, setWish] = useState("");
  const [outcome, setOutcome] = useState("");
  const [obstacle, setObstacle] = useState("");
  const [ifThenPlan, setIfThenPlan] = useState("");

  const [includeArtifact, setIncludeArtifact] = useState(false);
  const [artifactKind, setArtifactKind] = useState<SynthesisArtifactKind>("structured_critique_note");
  const [artifactTitle, setArtifactTitle] = useState("");
  const [cycleStartDate, setCycleStartDate] = useState(defaultIsoDate);
  const [dueDate, setDueDate] = useState(() => addLocalDays(defaultIsoDate(), DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS));
  const [artifactStatus, setArtifactStatus] = useState<SynthesisArtifactStatus>("planned");
  const [artifactSummary, setArtifactSummary] = useState("");

  const [pending, setPending] = useState<Command | null>(() => restore(courseId));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [storageWarning, setStorageWarning] = useState(false);

  const writing = useRef(false);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  function remember(command: Command | null) {
    try {
      if (command) sessionStorage.setItem(key(courseId), JSON.stringify(command));
      else sessionStorage.removeItem(key(courseId));
      return true;
    } catch {
      return false;
    }
  }

  function applyCommitmentFields(commitment: GoalLongTermCommitment | undefined) {
    setHibernationReason(commitment?.hibernation.reason ?? "");
    setLastWriteDown(commitment?.lastDebtWriteDown ?? null);
    if (commitment?.woop) {
      setIncludeWoop(true);
      setWish(commitment.woop.wish);
      setOutcome(commitment.woop.outcome);
      setObstacle(commitment.woop.obstacle);
      setIfThenPlan(commitment.woop.ifThenPlan);
    } else {
      setIncludeWoop(false);
      setWish("");
      setOutcome("");
      setObstacle("");
      setIfThenPlan("");
    }
    if (commitment?.artifactCycle) {
      setIncludeArtifact(true);
      setArtifactKind(commitment.artifactCycle.artifactKind);
      setArtifactTitle(commitment.artifactCycle.title);
      setCycleStartDate(commitment.artifactCycle.cycleStartDate);
      setDueDate(commitment.artifactCycle.dueDate);
      setArtifactStatus(commitment.artifactCycle.status);
      setArtifactSummary(commitment.artifactCycle.summary ?? "");
    } else {
      const start = defaultIsoDate();
      setIncludeArtifact(false);
      setArtifactKind("structured_critique_note");
      setArtifactTitle("");
      setCycleStartDate(start);
      setDueDate(addLocalDays(start, DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS));
      setArtifactStatus("planned");
      setArtifactSummary("");
    }
  }

  function choose(goal: LearningGoal | undefined, map = commitments) {
    setGoalId(goal?.id ?? "");
    setLifecycle(goal?.lifecycle ?? "active");
    setInterval(String(goal?.maintenanceIntervalDays ?? 7));
    setEnableWriteDown(false);
    applyCommitmentFields(goal ? map[goal.id] : undefined);
  }

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    const commitmentsPromise = suppliedClient
      ? Promise.resolve<Record<string, GoalLongTermCommitment>>({})
      : fetch(`/api/opening/planning/long-term/lifecycle?courseId=${encodeURIComponent(courseId)}`, {
          cache: "no-store",
        })
          .then(async (res) => (res.ok ? learningLifecycleCommitmentsResultSchema.safeParse(await res.json()) : null))
          .then((parsed) =>
            parsed?.success
              ? Object.fromEntries(parsed.data.commitments.map((item) => [item.goalId, item]))
              : {},
          )
          .catch(() => ({}));

    void Promise.all([goalClient.list(courseId), commitmentsPromise])
      .then(([value, loadedCommitments]) => {
        if (!live) return;
        setCommitments(loadedCommitments);
        setData(value);
        const command = pendingRef.current;
        const selected =
          value.goals.find((goal) => goal.id === (command?.goalId ?? value.selectedGoalIds[courseId]))
          ?? value.goals[0];
        choose(selected, loadedCommitments);
        const fresh = command && value.goals.find((goal) => goal.id === command.goalId);
        if (fresh && fresh.revision > command.expectedRevision) {
          remember(null);
          setPending(null);
          setMessage("目标版本已前进，旧状态请求已不能应用。请核对当前状态。");
        }
      })
      .catch((reason) => {
        if (live) {
          setData(null);
          setError(userFacingMessage(reason, "目标状态暂不可读取。"));
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // A fresh read cannot clear a pending CAS that still has the same revision.
  }, [goalClient, suppliedClient, courseId, reload]);

  const goal = data?.goals.find((value) => value.id === goalId);
  const currentCommitment = goal ? commitments[goal.id] : undefined;
  const locked = busy || Boolean(pending);
  const goalsTarget = `?tab=${grouped ? "overview" : "progress"}#course-goals`;
  const goalsHref =
    conversationId && validConversationId(conversationId)
      ? conversationObjectHref(`/opening/courses/${encodeURIComponent(courseId)}${goalsTarget}`, conversationId)
      : goalsTarget;

  async function execute(command: Command) {
    if (writing.current) return;
    const retryingUnknown = pending !== null;
    writing.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setPending(command);
    setStorageWarning(!remember(command));
    try {
      const result = await client.lifecycle(command);
      remember(null);
      setPending(null);
      const shouldUpdateCommitment =
        Boolean(currentCommitment)
        || result.hibernation !== undefined
        || result.woop !== undefined
        || result.artifactCycle !== undefined
        || result.debtWriteDown !== undefined;
      const updatedMap: Record<string, GoalLongTermCommitment> = {
        ...commitments,
        ...(shouldUpdateCommitment
          ? {
              [result.goal.id]: {
                goalId: result.goal.id,
                title: result.goal.title,
                courseIds: result.goal.courseIds,
                revision: result.goal.revision,
                lifecycle: result.goal.lifecycle,
                maintenanceIntervalDays: result.goal.maintenanceIntervalDays,
                hibernation: result.hibernation ?? {
                  hibernating: result.goal.lifecycle === "paused",
                  hibernatedAt: currentCommitment?.hibernation.hibernatedAt ?? null,
                  resumedAt: currentCommitment?.hibernation.resumedAt ?? null,
                  reason: result.goal.lifecycle === "paused" ? (currentCommitment?.hibernation.reason ?? null) : null,
                },
                woop: result.woop !== undefined ? result.woop : (currentCommitment?.woop ?? null),
                artifactCycle:
                  result.artifactCycle !== undefined ? result.artifactCycle : (currentCommitment?.artifactCycle ?? null),
                lastDebtWriteDown: result.debtWriteDown ?? currentCommitment?.lastDebtWriteDown ?? null,
              },
            }
          : {}),
      };
      setCommitments(updatedMap);
      setData((previous) =>
        previous
          ? { ...previous, goals: previous.goals.map((item) => (item.id === result.goal.id ? result.goal : item)) }
          : previous,
      );
      choose(result.goal, updatedMap);
      if (result.debtWriteDown) setLastWriteDown(result.debtWriteDown);
      setMessage(result.message);
    } catch (reason) {
      if (
        reason instanceof LearningManagementRequestError
        && reason.status >= 400
        && reason.status < 500
        && reason.status !== 408
        && !retryingUnknown
      ) {
        remember(null);
        setPending(null);
        setData(null);
      }
      setError(userFacingMessage(reason, "状态保存待确认，请原样重新确认。"));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function save() {
    if (!goal || locked) return;
    const days = Number(interval);
    if (["maintenance", "reduced"].includes(lifecycle) && (!Number.isInteger(days) || days < 1 || days > 365)) {
      setError("维护间隔须为 1–365 天。");
      return;
    }

    let debtWriteDown: Command["debtWriteDown"];
    if (enableWriteDown && ["active", "maintenance", "reduced"].includes(lifecycle)) {
      const spread = Number(spreadDays);
      const cap = Number(dailyCapCards);
      if (!Number.isInteger(spread) || spread < 1 || spread > 90 || !Number.isInteger(cap) || cap < 1 || cap > 200) {
        setError("债务减记分摊天数须为 1–90 天，每日唤醒上限须为 1–200 张。");
        return;
      }
      debtWriteDown = { enabled: true, spreadDays: spread, dailyCapCards: cap };
    }

    let woop: Command["woop"];
    if (includeWoop) {
      if (!wish.trim() || !outcome.trim() || !obstacle.trim() || !ifThenPlan.trim()) {
        setError("请完整填写 WOOP 的愿望、结果、障碍与「若遇障碍则…」执行意图。");
        return;
      }
      woop = {
        wish: wish.trim(),
        outcome: outcome.trim(),
        obstacle: obstacle.trim(),
        ifThenPlan: ifThenPlan.trim(),
      };
    } else if (currentCommitment?.woop) {
      woop = null;
    }

    let artifactCycle: Command["artifactCycle"];
    if (includeArtifact) {
      if (!artifactTitle.trim() || !cycleStartDate || !dueDate || dueDate < cycleStartDate) {
        setError("请填写 14 天综合作品标题，且截止日期不得早于周期开始日。");
        return;
      }
      artifactCycle = {
        artifactKind,
        cycleStartDate,
        dueDate,
        title: artifactTitle.trim(),
        status: artifactStatus,
        ...(artifactSummary.trim() ? { summary: artifactSummary.trim() } : {}),
      };
    } else if (currentCommitment?.artifactCycle) {
      artifactCycle = null;
    }

    const trimmedReason = hibernationReason.trim();
    const hibernation =
      lifecycle === "paused" && (trimmedReason || currentCommitment?.hibernation.reason)
        ? { hibernating: true, reason: trimmedReason || null }
        : undefined;
    const hasExtended =
      hibernation !== undefined
      || debtWriteDown !== undefined
      || woop !== undefined
      || artifactCycle !== undefined;

    void execute({
      goalId: goal.id,
      expectedRevision: goal.revision,
      lifecycle,
      acceptedPolicy: "keep",
      ...(["maintenance", "reduced"].includes(lifecycle) ? { maintenanceIntervalDays: days } : {}),
      ...(hibernation ? { hibernation } : {}),
      ...(debtWriteDown ? { debtWriteDown } : {}),
      ...(woop !== undefined ? { woop } : {}),
      ...(artifactCycle !== undefined ? { artifactCycle } : {}),
      ...(hasExtended ? { clientKey: `course-lifecycle:${safeRandomUUID()}` } : {}),
    });
  }

  return (
    <details className="space-y-3 border-t border-line pt-3">
      <summary className="cursor-pointer text-sm font-medium">长期目标状态与维护</summary>
      <div className="space-y-3 pt-2">
        <p className="text-xs leading-6 text-text-3">
          维护、减负、暂停或停止只改变后续推进；已接受任务保留，取消请到今日任务逐项操作。材料、历史作答和证据保留；课程归档与账号开关仍单独生效。
        </p>
        {loading ? (
          <p role="status" className="text-xs text-text-3">正在读取目标状态…</p>
        ) : data ? (
          data.goals.length ? (
            <>
              <label className="block space-y-1">
                <span className={ui.label}>要管理的目标</span>
                <select
                  className={ui.input}
                  disabled={locked}
                  value={goalId}
                  onChange={(event) => choose(data.goals.find((item) => item.id === event.target.value))}
                >
                  {data.goals.map((item) => (
                    <option value={item.id} key={item.id}>{item.title}</option>
                  ))}
                </select>
              </label>
              {goal ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-2">
                  <span>
                    当前：{labels[goal.lifecycle]}。这次修改会影响该目标关联的 {goal.courseIds.length} 门课程；不会修改其他目标。
                  </span>
                  {currentCommitment?.hibernation.hibernating || goal.lifecycle === "paused" ? (
                    <span className={`${ui.badge} ${tone.warning}`}>休眠暂停中</span>
                  ) : null}
                </div>
              ) : null}
              <label className="block space-y-1">
                <span className={ui.label}>目标状态</span>
                <select
                  className={ui.input}
                  aria-label="目标状态"
                  disabled={locked}
                  value={lifecycle}
                  onChange={(event) => setLifecycle(event.target.value as LearningGoal["lifecycle"])}
                >
                  {Object.entries(labels).map(([value, label]) => (
                    <option value={value} key={value}>{label}</option>
                  ))}
                </select>
              </label>
              {["maintenance", "reduced"].includes(lifecycle) ? (
                <label className="block space-y-1">
                  <span className={ui.label}>维护间隔（天）</span>
                  <input
                    className={`${ui.input} tabular-nums`}
                    disabled={locked}
                    type="number"
                    min={1}
                    max={365}
                    value={interval}
                    onChange={(event) => setInterval(event.target.value)}
                  />
                </label>
              ) : null}
              {lifecycle === "paused" ? (
                <label className="block space-y-1">
                  <span className={ui.label}>休眠原因备注（可选）</span>
                  <input
                    className={ui.input}
                    disabled={locked}
                    maxLength={500}
                    placeholder="例如：先专注另一门考试两周，之后回来唤醒"
                    value={hibernationReason}
                    onChange={(event) => setHibernationReason(event.target.value)}
                  />
                </label>
              ) : null}
              {["active", "maintenance", "reduced"].includes(lifecycle) ? (
                <div className="space-y-2 rounded-xl border border-line bg-surface-2/50 p-3">
                  <label className="flex cursor-pointer items-start gap-2 text-xs text-text">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-accent"
                      disabled={locked}
                      checked={enableWriteDown}
                      onChange={(event) => setEnableWriteDown(event.target.checked)}
                    />
                    <span>
                      启用诚实唤醒债务减记（按低可提取性与目标优先级错峰分摊逾期卡片，绝不伪造复习记录或篡改记忆稳定性）
                    </span>
                  </label>
                  {enableWriteDown ? (
                    <div className="flex flex-wrap gap-3 pt-1">
                      <label className="min-w-0 flex-1 basis-28 space-y-1">
                        <span className={ui.label}>分摊天数（1–90）</span>
                        <input
                          className={`${ui.input} tabular-nums`}
                          type="number"
                          min={1}
                          max={90}
                          disabled={locked}
                          value={spreadDays}
                          onChange={(event) => setSpreadDays(event.target.value)}
                        />
                      </label>
                      <label className="min-w-0 flex-1 basis-28 space-y-1">
                        <span className={ui.label}>每日唤醒上限（张）</span>
                        <input
                          className={`${ui.input} tabular-nums`}
                          type="number"
                          min={1}
                          max={200}
                          disabled={locked}
                          value={dailyCapCards}
                          onChange={(event) => setDailyCapCards(event.target.value)}
                        />
                      </label>
                    </div>
                  ) : null}
                  {lastWriteDown ? (
                    <p className="text-xs tabular-nums text-text-2">
                      最近诚实减记：评估逾期 {lastWriteDown.evaluatedOverdueCards} 张 · 首日保留 {lastWriteDown.retainedTodayCards} 张 · 错峰改排 {lastWriteDown.rescheduledCards} 张（分摊 {lastWriteDown.spreadDays} 天，底层稳定性未改动）
                    </p>
                  ) : null}
                </div>
              ) : null}

              <details className="space-y-3 rounded-xl border border-line bg-surface-2/35 p-3">
                <summary className="cursor-pointer text-xs font-medium text-text">
                  WOOP 执行意图与 14 天综合作品（可选）
                </summary>
                <div className="space-y-3 pt-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-text">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      disabled={locked}
                      checked={includeWoop}
                      onChange={(event) => setIncludeWoop(event.target.checked)}
                    />
                    <span>配置 WOOP 执行意图（Wish / Outcome / Obstacle / If-Then）</span>
                  </label>
                  {includeWoop ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className={ui.label}>愿望（Wish）</span>
                        <input
                          className={ui.input}
                          disabled={locked}
                          maxLength={500}
                          placeholder="本阶段最想达成的具体学习愿望"
                          value={wish}
                          onChange={(event) => setWish(event.target.value)}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={ui.label}>最佳结果（Outcome）</span>
                        <input
                          className={ui.input}
                          disabled={locked}
                          maxLength={500}
                          placeholder="达成后可独立验证的表现"
                          value={outcome}
                          onChange={(event) => setOutcome(event.target.value)}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={ui.label}>核心内部障碍（Obstacle）</span>
                        <input
                          className={ui.input}
                          disabled={locked}
                          maxLength={500}
                          placeholder="最容易导致中断或拖延的真实阻力"
                          value={obstacle}
                          onChange={(event) => setObstacle(event.target.value)}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={ui.label}>执行意图（If-Then 最小动作）</span>
                        <input
                          className={ui.input}
                          disabled={locked}
                          maxLength={500}
                          placeholder="若遇到上述障碍，则立即执行 5 分钟最小动作…"
                          value={ifThenPlan}
                          onChange={(event) => setIfThenPlan(event.target.value)}
                        />
                      </label>
                    </div>
                  ) : null}

                  <label className="flex cursor-pointer items-center gap-2 border-t border-line pt-3 text-xs font-medium text-text">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      disabled={locked}
                      checked={includeArtifact}
                      onChange={(event) => setIncludeArtifact(event.target.checked)}
                    />
                    <span>配置 14 天综合作品产出周期</span>
                  </label>
                  {includeArtifact ? (
                    <div className="space-y-2">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className={ui.label}>综合作品形态</span>
                          <select
                            className={ui.input}
                            disabled={locked}
                            value={artifactKind}
                            onChange={(event) => setArtifactKind(event.target.value as SynthesisArtifactKind)}
                          >
                            {Object.entries(SYNTHESIS_ARTIFACT_KIND_LABELS).map(([kind, label]) => (
                              <option value={kind} key={kind}>{label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className={ui.label}>作品状态</span>
                          <select
                            className={ui.input}
                            disabled={locked}
                            value={artifactStatus}
                            onChange={(event) => setArtifactStatus(event.target.value as SynthesisArtifactStatus)}
                          >
                            {Object.entries(SYNTHESIS_ARTIFACT_STATUS_LABELS).map(([status, label]) => (
                              <option value={status} key={status}>{label}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label className="block space-y-1">
                        <span className={ui.label}>作品标题</span>
                        <input
                          className={ui.input}
                          disabled={locked}
                          maxLength={240}
                          placeholder="例如：特征值分解与动力系统稳定性独立讲回"
                          value={artifactTitle}
                          onChange={(event) => setArtifactTitle(event.target.value)}
                        />
                      </label>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className={ui.label}>周期开始日</span>
                          <input
                            className={`${ui.input} tabular-nums`}
                            type="date"
                            disabled={locked}
                            value={cycleStartDate}
                            onChange={(event) => {
                              const nextStart = event.target.value;
                              setCycleStartDate(nextStart);
                              if (nextStart && /^\d{4}-\d{2}-\d{2}$/.test(nextStart)) {
                                setDueDate(addLocalDays(nextStart, DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS));
                              }
                            }}
                          />
                        </label>
                        <label className="space-y-1">
                          <span className={ui.label}>14 天作品截止日</span>
                          <input
                            className={`${ui.input} tabular-nums`}
                            type="date"
                            disabled={locked}
                            value={dueDate}
                            onChange={(event) => setDueDate(event.target.value)}
                          />
                        </label>
                      </div>
                      <label className="block space-y-1">
                        <span className={ui.label}>作品大纲或阶段产出摘要（可选）</span>
                        <textarea
                          className={textareaClass}
                          disabled={locked}
                          maxLength={2000}
                          value={artifactSummary}
                          onChange={(event) => setArtifactSummary(event.target.value)}
                        />
                      </label>
                    </div>
                  ) : null}
                </div>
              </details>

              <button type="button" className={ui.secondary} disabled={locked || !goal} onClick={save}>
                确认目标状态
              </button>
            </>
          ) : (
            <a className={ui.secondary} href={goalsHref}>先确认课程目标</a>
          )
        ) : null}
        {pending ? (
          <div className="space-y-2" role="status">
            <p className="text-xs text-warn">
              状态保存待确认，原目标、版本和请求保留。读取相同旧版本不能确认请求结束。
            </p>
            <button className={ui.secondary} type="button" disabled={busy} onClick={() => void execute(pending)}>
              重新确认这次状态变更
            </button>
            {storageWarning ? (
              <p className="text-xs text-warn">请求恢复信息无法保存，请保留本页；刷新后无法保证恢复。</p>
            ) : null}
          </div>
        ) : null}
        {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
        {message ? <p role="status" className="text-xs text-text-2">{message}</p> : null}
        <button
          className={ui.quiet}
          type="button"
          disabled={busy || loading}
          onClick={() => setReload((value) => value + 1)}
        >
          重新读取目标状态
        </button>
      </div>
    </details>
  );
}
