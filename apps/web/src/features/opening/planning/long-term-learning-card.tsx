"use client";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import {
  learningLifecycleCommitmentsResultSchema,
  learningLifecycleWriteCommandSchema,
  learningMaintenanceStartSchema,
  learningManagementCommandSchema,
  learningRecoveryCommandSchema,
  type CourseRouteActionResult,
  type GoalLongTermCommitment,
  type LearningGoal,
  type LearningManagementOverview,
  type PlanDraft,
  type PlannedBlock,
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
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { createLearningManagementClient, LearningManagementRequestError, type LearningManagementClient } from "./learning-management-client";
import { replanDiff } from "./local-replan-card";
import { textareaClass, tone, ui } from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";

const pendingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("command"), input: learningManagementCommandSchema }),
  z.object({ kind: z.literal("recovery"), input: learningRecoveryCommandSchema }),
  z.object({ kind: z.literal("maintenance"), input: learningMaintenanceStartSchema }),
  z.object({ kind: z.literal("lifecycle"), input: learningLifecycleWriteCommandSchema }),
]);
type Pending = z.infer<typeof pendingSchema>;

const lifecycleLabels: Record<LearningGoal["lifecycle"], string> = {
  active: "继续推进",
  maintenance: "定期维护",
  reduced: "减负",
  paused: "休眠暂停",
  archived: "已归档",
  stopped: "已停止",
};

function storageKey(namespace: string, date: string) {
  return `aistudy:long-term-command:${namespace}:${date}`;
}
function restore(namespace: string | null, date: string): Pending | null {
  if (!namespace) return null;
  try {
    const raw = sessionStorage.getItem(storageKey(namespace, date));
    const parsed = raw ? pendingSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}
function recoveryBlockedReason(agenda: NonNullable<LearningManagementOverview["recovery"]["agenda"]>): string {
  const mapped = agenda.invalidationReasons
    .map((reason): string | null => {
      if (reason === "retest_deferred") return "对应的复测尚未到可继续时间";
      if (reason === "retest_cancelled_or_unavailable") return "对应的复测已取消或暂不可用";
      if (reason === "course_unavailable") return "所属课程已归档或暂不可用";
      if (reason === "source_unavailable") return "原学习材料暂不可用";
      if (reason === "goal_requirement_or_source_changed" || reason === "goal_changed" || reason === "source_changed") return "课程目标或材料已更新";
      if (reason.startsWith("permission:")) return "辅导方式或权限已变化";
      if (reason === "policy_version_not_revalidated") return "学习安排依据已更新";
      return null;
    })
    .filter((item): item is string => Boolean(item));
  if (mapped.length) return [...new Set(mapped)].join("、");
  if (agenda.status === "cancelled") return "原活动已取消";
  if (agenda.status === "completed") return "原活动已完成";
  if (agenda.status === "deferred") return "原活动尚未到继续时间";
  return "原学习位置需要重新确认";
}

export function LongTermLearningCard(props: { date: string; client?: LearningManagementClient; onChanged?: () => void }) {
  return <ManagementCard key={props.date} {...props} />;
}

function ManagementCard({ date, client: suppliedClient, onChanged }: { date: string; client?: LearningManagementClient; onChanged?: () => void }) {
  const client = useMemo(() => suppliedClient ?? createLearningManagementClient(), [suppliedClient]);
  const [namespace] = useState(getVerifiedSessionNamespace);
  const [overview, setOverview] = useState<LearningManagementOverview | null>(null);
  const [commitments, setCommitments] = useState<GoalLongTermCommitment[]>([]);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [routeChoice, setRouteChoice] = useState<CourseRouteActionResult | null>(null);
  const [daily, setDaily] = useState("60");
  const [buffer, setBuffer] = useState("10");
  const [shortMinutes, setShortMinutes] = useState("10");

  const [selectedGoalId, setSelectedGoalId] = useState("");
  const [goalLifecycle, setGoalLifecycle] = useState<LearningGoal["lifecycle"]>("active");
  const [goalInterval, setGoalInterval] = useState("7");
  const [enableWriteDown, setEnableWriteDown] = useState(false);
  const [spreadDays, setSpreadDays] = useState(String(DEFAULT_DEBT_WRITE_DOWN_SPREAD_DAYS));
  const [dailyCapCards, setDailyCapCards] = useState(String(DEFAULT_DEBT_WRITE_DOWN_DAILY_CAP_CARDS));
  const [enableWoop, setEnableWoop] = useState(false);
  const [wish, setWish] = useState("");
  const [outcome, setOutcome] = useState("");
  const [obstacle, setObstacle] = useState("");
  const [ifThenPlan, setIfThenPlan] = useState("");
  const [enableArtifact, setEnableArtifact] = useState(false);
  const [artifactKind, setArtifactKind] = useState<SynthesisArtifactKind>("structured_critique_note");
  const [artifactTitle, setArtifactTitle] = useState("");
  const [cycleStartDate, setCycleStartDate] = useState(date);
  const [dueDate, setDueDate] = useState(() => addLocalDays(date, DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS));
  const [artifactStatus, setArtifactStatus] = useState<SynthesisArtifactStatus>("planned");
  const [artifactSummary, setArtifactSummary] = useState("");

  const [pending, setPending] = useState<Pending | null>(() => restore(namespace, date));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [storageWarning, setStorageWarning] = useState(false);

  const writing = useRef(false);
  const active = useRef(true);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function owned() {
    return namespace === getVerifiedSessionNamespace();
  }
  function remember(value: Pending | null) {
    if (!namespace) return false;
    try {
      if (value) sessionStorage.setItem(storageKey(namespace, date), JSON.stringify(value));
      else sessionStorage.removeItem(storageKey(namespace, date));
      return true;
    } catch {
      return false;
    }
  }

  function syncGoalForm(item: GoalLongTermCommitment | undefined) {
    setSelectedGoalId(item?.goalId ?? "");
    setGoalLifecycle(item?.lifecycle ?? "active");
    setGoalInterval(String(item?.maintenanceIntervalDays ?? 7));
    setEnableWriteDown(false);
    if (item?.woop) {
      setEnableWoop(true);
      setWish(item.woop.wish);
      setOutcome(item.woop.outcome);
      setObstacle(item.woop.obstacle);
      setIfThenPlan(item.woop.ifThenPlan);
    } else {
      setEnableWoop(false);
      setWish("");
      setOutcome("");
      setObstacle("");
      setIfThenPlan("");
    }
    if (item?.artifactCycle) {
      setEnableArtifact(true);
      setArtifactKind(item.artifactCycle.artifactKind);
      setArtifactTitle(item.artifactCycle.title);
      setCycleStartDate(item.artifactCycle.cycleStartDate);
      setDueDate(item.artifactCycle.dueDate);
      setArtifactStatus(item.artifactCycle.status);
      setArtifactSummary(item.artifactCycle.summary ?? "");
    } else {
      setEnableArtifact(false);
      setArtifactKind("structured_critique_note");
      setArtifactTitle("");
      setCycleStartDate(date);
      setDueDate(addLocalDays(date, DEFAULT_SYNTHESIS_ARTIFACT_CYCLE_DAYS));
      setArtifactStatus("planned");
      setArtifactSummary("");
    }
  }

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    const commitmentsPromise = suppliedClient
      ? Promise.resolve<GoalLongTermCommitment[]>([])
      : fetch("/api/opening/planning/long-term/lifecycle", { cache: "no-store" })
          .then(async (res) => (res.ok ? learningLifecycleCommitmentsResultSchema.safeParse(await res.json()) : null))
          .then((parsed) => (parsed?.success ? parsed.data.commitments : []))
          .catch(() => []);

    void Promise.all([client.read(date), commitmentsPromise])
      .then(([value, loadedCommitments]) => {
        if (!live || !owned()) return;
        setOverview(value);
        setCommitments(loadedCommitments);
        setDaily(String(value.budget?.dailyMinutes ?? 60));
        setBuffer(String(value.budget?.bufferMinutes ?? 10));
        const picked = loadedCommitments.find((item) => item.goalId === selectedGoalId) ?? loadedCommitments[0];
        syncGoalForm(picked);
        const command = pendingRef.current;
        if (
          command?.kind === "command"
          && command.input.action === "settings"
          && value.budget
          && value.budget.revision > command.input.expectedRevision
        ) {
          remember(null);
          setPending(null);
          setMessage("预算设置已经更新，刚才的修改已无法继续保存。请核对下方当前设置；这不代表刚才的保存已成功。");
        }
        if (command?.kind === "lifecycle") {
          const freshGoal = loadedCommitments.find((item) => item.goalId === command.input.goalId);
          if (freshGoal && freshGoal.revision > command.input.expectedRevision) {
            remember(null);
            setPending(null);
            setMessage("目标版本已更新，刚才的状态或作品修改需核对当前最新记录后再提交。");
          }
        }
      })
      .catch((reason) => {
        if (live) {
          setOverview(null);
          setCommitments([]);
          setError(userFacingMessage(reason, "长期安排暂不可读取。"));
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // Pending requests are resolved only by their response or an explicit fresh revision read.
  }, [client, suppliedClient, date, reload, namespace]);

  async function execute(command: Pending) {
    if (writing.current || !owned()) return;
    const retryingUnknown = pending !== null;
    writing.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setPending(command);
    setStorageWarning(!remember(command));
    try {
      if (command.kind === "lifecycle") {
        const result = await client.lifecycle(command.input);
        if (!owned()) return;
        remember(null);
        setPending(null);
        if (!active.current) return;
        const existing = commitments.find((item) => item.goalId === result.goal.id);
        const nextCommitment: GoalLongTermCommitment = {
          goalId: result.goal.id,
          title: result.goal.title,
          courseIds: result.goal.courseIds,
          revision: result.goal.revision,
          lifecycle: result.goal.lifecycle,
          maintenanceIntervalDays: result.goal.maintenanceIntervalDays,
          hibernation: result.hibernation ?? {
            hibernating: result.goal.lifecycle === "paused",
            hibernatedAt: existing?.hibernation.hibernatedAt ?? null,
            resumedAt: existing?.hibernation.resumedAt ?? null,
            reason: result.goal.lifecycle === "paused" ? (existing?.hibernation.reason ?? null) : null,
          },
          woop: result.woop !== undefined ? result.woop : (existing?.woop ?? null),
          artifactCycle: result.artifactCycle !== undefined ? result.artifactCycle : (existing?.artifactCycle ?? null),
          lastDebtWriteDown: result.debtWriteDown ?? existing?.lastDebtWriteDown ?? null,
        };
        setCommitments((prev) =>
          prev.map((item) => (item.goalId === nextCommitment.goalId ? nextCommitment : item)),
        );
        syncGoalForm(nextCommitment);
        setMessage(result.message);
        if (!suppliedClient) {
          void client
            .read(date)
            .then((fresh) => {
              if (active.current && owned()) setOverview(fresh);
            })
            .catch(() => {});
        }
        onChanged?.();
        return;
      }

      const result =
        command.kind === "command"
          ? await client.command(command.input)
          : command.kind === "maintenance"
            ? await client.maintenance(command.input)
            : await client.recover(command.input);
      if (!owned()) return;
      remember(null);
      setPending(null);
      if (!active.current) return;
      if ("kind" in result) {
        setRouteChoice(result);
        if (result.kind === "ready") window.location.assign(result.href);
      } else if ("href" in result) {
        window.location.assign(result.href);
      } else {
        setOverview(result.overview);
        setDraft(result.draft);
        if (command.kind === "command" && command.input.action === "settings") {
          setDaily(String(result.overview.budget?.dailyMinutes ?? daily));
          setBuffer(String(result.overview.budget?.bufferMinutes ?? buffer));
          setMessage("共同预算已保存。");
        }
        if (command.kind === "command" && command.input.action === "confirm") {
          setMessage("安排已确认，原学习事实保留。");
          onChanged?.();
        }
      }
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
        setOverview(null);
        setCommitments([]);
      }
      setError(userFacingMessage(reason, "保存结果待确认，请原样重新确认这次操作。"));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function saveSettings() {
    if (!overview || busy || pending) return;
    const minutes = Number(daily);
    const spare = Number(buffer);
    if (
      !daily.trim()
      || !buffer.trim()
      || !Number.isInteger(minutes)
      || minutes < 1
      || minutes > 600
      || !Number.isInteger(spare)
      || spare < 0
      || spare > 120
      || spare >= minutes
    ) {
      setError("每日预算须为 1–600 分钟，缓冲须为 0–120 分钟且小于每日预算。");
      return;
    }
    void execute({
      kind: "command",
      input: { action: "settings", dailyMinutes: minutes, bufferMinutes: spare, expectedRevision: overview.budget?.revision ?? 0 },
    });
  }

  function saveGoalCommitment() {
    const selected = commitments.find((item) => item.goalId === selectedGoalId);
    if (!selected || busy || pending) return;
    const days = Number(goalInterval);
    if (["maintenance", "reduced"].includes(goalLifecycle) && (!Number.isInteger(days) || days < 1 || days > 365)) {
      setError("维护间隔须为 1–365 天。");
      return;
    }

    let debtWriteDown: z.infer<typeof learningLifecycleWriteCommandSchema>["debtWriteDown"];
    if (enableWriteDown && ["active", "maintenance", "reduced"].includes(goalLifecycle)) {
      const spread = Number(spreadDays);
      const cap = Number(dailyCapCards);
      if (!Number.isInteger(spread) || spread < 1 || spread > 90 || !Number.isInteger(cap) || cap < 1 || cap > 200) {
        setError("债务减记分摊天数须为 1–90 天，每日唤醒上限须为 1–200 张。");
        return;
      }
      debtWriteDown = { enabled: true, spreadDays: spread, dailyCapCards: cap };
    }

    let woop: z.infer<typeof learningLifecycleWriteCommandSchema>["woop"];
    if (enableWoop) {
      if (!wish.trim() || !outcome.trim() || !obstacle.trim() || !ifThenPlan.trim()) {
        setError("请完整填写 WOOP 的愿望、结果、障碍与「若遇障碍则…」执行意图。");
        return;
      }
      woop = { wish: wish.trim(), outcome: outcome.trim(), obstacle: obstacle.trim(), ifThenPlan: ifThenPlan.trim() };
    } else if (selected.woop) {
      woop = null;
    }

    let artifactCycle: z.infer<typeof learningLifecycleWriteCommandSchema>["artifactCycle"];
    if (enableArtifact) {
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
    } else if (selected.artifactCycle) {
      artifactCycle = null;
    }

    void execute({
      kind: "lifecycle",
      input: {
        goalId: selected.goalId,
        expectedRevision: selected.revision,
        lifecycle: goalLifecycle,
        acceptedPolicy: "keep",
        includeCommitment: true,
        ...(["maintenance", "reduced"].includes(goalLifecycle) ? { maintenanceIntervalDays: days } : {}),
        ...(debtWriteDown ? { debtWriteDown } : {}),
        ...(woop !== undefined ? { woop } : {}),
        ...(artifactCycle !== undefined ? { artifactCycle } : {}),
        clientKey: `long-term-lifecycle:${safeRandomUUID()}`,
      },
    });
  }

  function preview() {
    if (!overview?.budget || pending) return;
    void execute({
      kind: "command",
      input: {
        action: "preview",
        date,
        expectedAcceptedVersion: overview.acceptedVersion,
        expectedBudgetRevision: overview.budget.revision,
        clientKey: `long-term-preview:${safeRandomUUID()}`,
      },
    });
  }

  function recover(action: "shorten" | "replan") {
    if (!overview?.budget || pending) return;
    const minutes = Number(shortMinutes);
    if (action === "shorten" && (!Number.isInteger(minutes) || minutes < 5 || minutes > 240)) {
      setError("本次时长须为 5–240 分钟。");
      return;
    }
    void execute({
      kind: "recovery",
      input: {
        action,
        date,
        activityId: overview.recovery.activityId,
        taskId: overview.recovery.taskId,
        ...(action === "shorten" ? { minutes } : {}),
        expectedAcceptedVersion: overview.acceptedVersion,
        expectedBudgetRevision: overview.budget.revision,
        clientKey: `learning-recovery:${safeRandomUUID()}`,
      },
    });
  }

  const locked = busy || Boolean(pending);
  const diff = overview && draft ? replanDiff(overview.acceptedBlocks, draft.blocks) : null;
  const activeCommitment = commitments.find((item) => item.goalId === selectedGoalId) ?? commitments[0];

  function blockLabel(block: PlannedBlock) {
    const title = overview?.tasks.find((task) => task.id === block.taskId)?.title ?? "学习任务";
    return `${title} · ${new Date(block.start).toLocaleTimeString("zh-CN", { timeZone: overview?.timeZone, hour: "2-digit", minute: "2-digit" })}–${new Date(block.end).toLocaleTimeString("zh-CN", { timeZone: overview?.timeZone, hour: "2-digit", minute: "2-digit" })}`;
  }

  return (
    <details
      className="group rounded-card border border-line bg-surface px-4 py-3.5 shadow-card group-data-[focus=true]/workspace:hidden sm:px-5"
      data-testid="long-term-learning-card"
    >
      <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-medium text-text tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring [&::-webkit-details-marker]:hidden">
        <span>
          长期学习与共同预算 ·{" "}
          <span className="font-normal text-text-2">
            {overview?.budget
              ? `剩余 ${overview.remainingMinutes} 分钟`
              : loading
                ? "读取中"
                : overview
                  ? "未设置共同预算"
                  : "暂不可读取"}
          </span>
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong group-open:rotate-180"
        />
      </summary>
      <div className="mt-3 space-y-3 border-t border-line pt-3">
        <p className="text-xs leading-6 text-text-3">
          课程、多个目标、练习、复测和卡片共用当天预算，同一活动只计一次。预算保存不会自动扩大导师权限；未设预算也可继续已有活动。
        </p>
        {overview ? (
          <>
            <p className="text-sm leading-6 tabular-nums text-text-2">
              {overview.budget
                ? `每日共同预算 ${overview.budget.dailyMinutes} 分钟 · 缓冲 ${overview.budget.bufferMinutes} 分钟 · 已承诺 ${overview.committedMinutes} 分钟 · 剩余 ${overview.remainingMinutes} 分钟${overview.overcommittedMinutes ? ` · 超出 ${overview.overcommittedMinutes} 分钟` : ""}`
                : "未设置共同预算，请主动确认后再生成安排。"}
            </p>
            <fieldset disabled={locked} className="flex flex-wrap items-end gap-3">
              <legend className="sr-only">共同预算</legend>
              <label className="min-w-0 flex-1 basis-32 space-y-1">
                <span className={ui.label}>每日共同分钟</span>
                <input
                  className={`${ui.input} tabular-nums`}
                  type="number"
                  min={1}
                  max={600}
                  value={daily}
                  onChange={(event) => setDaily(event.target.value)}
                />
              </label>
              <label className="min-w-0 flex-1 basis-32 space-y-1">
                <span className={ui.label}>缓冲分钟</span>
                <input
                  className={`${ui.input} tabular-nums`}
                  type="number"
                  min={0}
                  max={120}
                  value={buffer}
                  onChange={(event) => setBuffer(event.target.value)}
                />
              </label>
              <button className={ui.secondary} type="button" onClick={saveSettings}>
                保存共同预算
              </button>
            </fieldset>
            {overview.warnings.map((warning, index) => (
              <p className="text-xs leading-6 text-warn" role="status" key={index}>{warning}</p>
            ))}
            {(overview.maintenanceTasks ?? []).map((task) => (
              <div className="space-y-2 border-t border-line pt-3" key={task.taskId}>
                <p className="text-sm text-text-2">
                  {overview.tasks.find((row) => row.id === task.taskId)?.title ?? "到期保持抽查"}
                </p>
                <button
                  type="button"
                  className={ui.secondary}
                  disabled={locked}
                  onClick={() =>
                    void execute({
                      kind: "maintenance",
                      input: { taskId: task.taskId, expectedVersion: task.version, clientKey: `maintenance-start:${safeRandomUUID()}` },
                    })
                  }
                >
                  开始这项保持抽查
                </button>
              </div>
            ))}
            {routeChoice?.kind === "choice" ? (
              <div className="space-y-2">
                <p role="status" className="text-sm text-text-2">{routeChoice.message}</p>
                <a className={ui.secondary} href={routeChoice.href}>核对抽查选择</a>
              </div>
            ) : null}
            {overview.recovery.kind !== "none" ? (
              (() => {
                const agenda = overview.recovery.agenda;
                const resumable = !agenda || agenda.resumable;
                return (
                  <section className="space-y-2 border-t border-line pt-3" aria-label="缺席后恢复">
                    <h3 className="text-sm font-medium">从上次继续</h3>
                    {agenda && !agenda.resumable ? (
                      <p role="status" className="text-xs text-warn">
                        原活动暂不可继续或缩短：{recoveryBlockedReason(agenda)}。已有答案、受助记录与已接受任务保留，可先预览剩余时间的新安排。
                      </p>
                    ) : (
                      <p className="text-xs text-text-3">
                        可以继续原活动，或先预览剩余时间的新安排。已有答案、受助记录与已接受任务保留。
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {overview.recovery.href && resumable ? (
                        <a className={ui.secondary} href={overview.recovery.href}>继续原活动</a>
                      ) : null}
                      <button
                        type="button"
                        className={ui.secondary}
                        disabled={locked || !overview.budget}
                        onClick={() => recover("replan")}
                      >
                        预览缺席后的安排
                      </button>
                    </div>
                    {overview.recovery.activityId && resumable ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="space-y-1">
                          <span className={ui.label}>这次只学几分钟</span>
                          <input
                            className={`${ui.input} tabular-nums`}
                            type="number"
                            min={5}
                            max={240}
                            value={shortMinutes}
                            disabled={locked}
                            onChange={(event) => setShortMinutes(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className={ui.secondary}
                          disabled={locked || !overview.budget}
                          onClick={() => recover("shorten")}
                        >
                          选择更短的本次活动
                        </button>
                      </div>
                    ) : null}
                  </section>
                );
              })()
            ) : null}

            {commitments.length > 0 && activeCommitment ? (
              <details className="space-y-3 border-t border-line pt-3" data-testid="long-term-woop-hibernation">
                <summary className="cursor-pointer text-xs font-medium text-text">
                  课程休眠、诚实唤醒减记与 14 天作品闭环 · {commitments.length} 个目标
                </summary>
                <div className="space-y-3 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`${ui.badge} ${activeCommitment.hibernation.hibernating ? tone.warning : tone.neutral}`}>
                      {lifecycleLabels[activeCommitment.lifecycle]}
                    </span>
                    {activeCommitment.woop ? (
                      <span className={`${ui.badge} ${tone.success}`}>已设 WOOP 执行意图</span>
                    ) : null}
                    {activeCommitment.artifactCycle ? (
                      <span className={`${ui.badge} ${tone.neutral}`}>
                        {SYNTHESIS_ARTIFACT_KIND_LABELS[activeCommitment.artifactCycle.artifactKind]} · {SYNTHESIS_ARTIFACT_STATUS_LABELS[activeCommitment.artifactCycle.status]}
                      </span>
                    ) : null}
                  </div>
                  {activeCommitment.woop ? (
                    <p className="text-xs leading-6 text-text-2">
                      WOOP：愿望「{activeCommitment.woop.wish}」· 障碍「{activeCommitment.woop.obstacle}」→ 若遇障碍则「{activeCommitment.woop.ifThenPlan}」
                    </p>
                  ) : null}
                  {activeCommitment.artifactCycle ? (
                    <p className="text-xs leading-6 tabular-nums text-text-2">
                      14 天作品：「{activeCommitment.artifactCycle.title}」（{activeCommitment.artifactCycle.cycleStartDate} 至 {activeCommitment.artifactCycle.dueDate}）
                    </p>
                  ) : null}
                  {activeCommitment.lastDebtWriteDown ? (
                    <p className="text-xs leading-6 tabular-nums text-text-3">
                      最近诚实减记：逾期 {activeCommitment.lastDebtWriteDown.evaluatedOverdueCards} 张中错峰改排 {activeCommitment.lastDebtWriteDown.rescheduledCards} 张，保留真实记忆稳定性。
                    </p>
                  ) : null}

                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className={ui.label}>目标</span>
                      <select
                        className={ui.input}
                        disabled={locked}
                        value={activeCommitment.goalId}
                        onChange={(event) => syncGoalForm(commitments.find((item) => item.goalId === event.target.value))}
                      >
                        {commitments.map((item) => (
                          <option value={item.goalId} key={item.goalId}>{item.title}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className={ui.label}>推进与休眠状态</span>
                      <select
                        className={ui.input}
                        disabled={locked}
                        value={goalLifecycle}
                        onChange={(event) => setGoalLifecycle(event.target.value as LearningGoal["lifecycle"])}
                      >
                        {Object.entries(lifecycleLabels).map(([value, label]) => (
                          <option value={value} key={value}>{label}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {["maintenance", "reduced"].includes(goalLifecycle) ? (
                    <label className="block space-y-1">
                      <span className={ui.label}>保持间隔（天）</span>
                      <input
                        className={`${ui.input} tabular-nums`}
                        type="number"
                        min={1}
                        max={365}
                        disabled={locked}
                        value={goalInterval}
                        onChange={(event) => setGoalInterval(event.target.value)}
                      />
                    </label>
                  ) : null}
                  {["active", "maintenance", "reduced"].includes(goalLifecycle) ? (
                    <div className="space-y-2 rounded-xl border border-line bg-surface-2/40 p-3">
                      <label className="flex cursor-pointer items-start gap-2 text-xs text-text">
                        <input
                          type="checkbox"
                          className="mt-0.5 accent-accent"
                          disabled={locked}
                          checked={enableWriteDown}
                          onChange={(event) => setEnableWriteDown(event.target.checked)}
                        />
                        <span>唤醒时执行诚实债务减记（错峰重排逾期卡到期日，不伪造复习记录、不改稳定性）</span>
                      </label>
                      {enableWriteDown ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="space-y-1">
                            <span className={ui.label}>分摊天数</span>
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
                          <label className="space-y-1">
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
                    </div>
                  ) : null}

                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-text">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      disabled={locked}
                      checked={enableWoop}
                      onChange={(event) => setEnableWoop(event.target.checked)}
                    />
                    <span>编辑 WOOP 执行意图</span>
                  </label>
                  {enableWoop ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className={ui.label}>愿望（Wish）</span>
                        <input className={ui.input} disabled={locked} maxLength={500} value={wish} onChange={(event) => setWish(event.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <span className={ui.label}>结果（Outcome）</span>
                        <input className={ui.input} disabled={locked} maxLength={500} value={outcome} onChange={(event) => setOutcome(event.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <span className={ui.label}>障碍（Obstacle）</span>
                        <input className={ui.input} disabled={locked} maxLength={500} value={obstacle} onChange={(event) => setObstacle(event.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <span className={ui.label}>若遇障碍则…（If-Then）</span>
                        <input className={ui.input} disabled={locked} maxLength={500} value={ifThenPlan} onChange={(event) => setIfThenPlan(event.target.value)} />
                      </label>
                    </div>
                  ) : null}

                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-text">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      disabled={locked}
                      checked={enableArtifact}
                      onChange={(event) => setEnableArtifact(event.target.checked)}
                    />
                    <span>编辑 14 天综合作品周期</span>
                  </label>
                  {enableArtifact ? (
                    <div className="space-y-2">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className={ui.label}>作品形态</span>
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
                          <span className={ui.label}>周期状态</span>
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
                          value={artifactTitle}
                          onChange={(event) => setArtifactTitle(event.target.value)}
                        />
                      </label>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className={ui.label}>开始日</span>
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
                          <span className={ui.label}>截止日</span>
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
                        <span className={ui.label}>作品摘要（可选）</span>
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

                  <button type="button" className={ui.secondary} disabled={locked} onClick={saveGoalCommitment}>
                    保存目标状态与 14 天承诺
                  </button>
                </div>
              </details>
            ) : null}

            <button type="button" className={ui.secondary} disabled={locked || !overview.budget} onClick={preview}>
              预览共同安排
            </button>
            {draft && diff ? (
              <section className="space-y-3 rounded-xl border border-accent/25 bg-accent-soft/35 p-4" aria-label="安排草案">
                <h3 className="text-sm font-medium text-text">安排草案 · 尚未接受</h3>
                <p className="text-xs leading-6 tabular-nums text-text-2">
                  保留 {diff.preserved} 项，新增或调整 {diff.added.length} 项，移除或调整 {diff.removed.length} 项。确认前当前安排继续保留。
                </p>
                {diff.removed.length ? (
                  <div>
                    <p className="text-xs font-medium text-text">将移除或调整</p>
                    <ul className="mt-1 space-y-1 text-xs tabular-nums text-text-2">
                      {diff.removed.map((block, index) => (
                        <li key={index}>{blockLabel(block)}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <ul className="space-y-2 text-sm tabular-nums text-text-2">
                  {draft.blocks.map((block, index) => (
                    <li key={index}>
                      {blockLabel(block)}
                      <p className="text-xs text-text-3">{block.reason}</p>
                    </li>
                  ))}
                </ul>
                {draft.unscheduledTaskIds.length ? (
                  <p className="text-xs tabular-nums text-warn">
                    仍有 {draft.unscheduledTaskIds.length} 项未排入。时间不足时可减少范围、调整日期或维持原安排。
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button
                    className={ui.secondary}
                    type="button"
                    disabled={locked}
                    onClick={() =>
                      void execute({
                        kind: "command",
                        input: {
                          action: "confirm",
                          draftId: draft.id,
                          expectedBaseVersion: draft.baseVersion,
                          clientKey: `long-term-confirm:${safeRandomUUID()}`,
                        },
                      })
                    }
                  >
                    确认这份安排
                  </button>
                  <button className={ui.quiet} type="button" disabled={locked} onClick={() => setDraft(null)}>
                    保留当前安排
                  </button>
                </div>
              </section>
            ) : null}
            {overview.acceptedBlocks.length ? (
              <details>
                <summary className="cursor-pointer text-xs tabular-nums text-text-2 hover:text-text">
                  当前已接受安排 · {overview.acceptedBlocks.length}
                </summary>
                <ul className="mt-2 space-y-2 text-xs tabular-nums">
                  {overview.acceptedBlocks.map((block, index) => (
                    <li key={index}>{blockLabel(block)}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {overview.cardSessions
              .filter((session) => session.status === "active")
              .map((session) => (
                <a className={`${ui.quiet} tabular-nums`} href={session.href} key={session.activityId}>
                  恢复卡片本次活动 · {session.budgetMinutes} 分钟
                </a>
              ))}
          </>
        ) : null}
        {pending ? (
          <div role="status" className="space-y-2">
            <p className="text-sm text-warn">
              保存结果待确认，这次填写的内容已保留；即使页面仍显示先前设置，也不会当作保存已完成。
            </p>
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => void execute(pending)}>
              重新确认这次操作
            </button>
            {storageWarning ? (
              <p className="text-xs text-warn">
                浏览器暂时无法保存待确认的操作，请保留本页；刷新后可能无法继续确认这次操作。
              </p>
            ) : null}
          </div>
        ) : null}
        {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
        {message ? <p role="status" className="text-xs text-text-2">{message}</p> : null}
        <button type="button" className={ui.quiet} disabled={busy || loading} onClick={() => setReload((value) => value + 1)}>
          重新读取长期安排
        </button>
      </div>
    </details>
  );
}
