"use client";

import { sprintBudgetResponseSchema, type SprintBudgetResponse } from "@aistudy/contracts";
import { courseSprintBlockKey, localDateKeyInZone, resolveLocalDayBounds } from "@aistudy/domain";
import { useEffect, useRef, useState } from "react";
import { createSessionFetch } from "../../auth/session-expiry";
import { parseOpeningResponse } from "../client/parse-response";
import { ui } from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { buildSprintChecklist, sprintMinutes, sprintPlanResultSchema, sprintPlanSchema, sprintTiers,
  type SprintChecklistEdit, type SprintPlan, type SprintPlanCommand, type SprintPlanResult } from "./sprint-close";

const tierNames = { priority: "优先练", optional: "有余力再练", skip: "这次略过" };
const assetNames = { correction: "错因或反例", note: "正式笔记", cited_work: "带出处的作品", card: "卡片" };
const planPath = (id: string) => `/api/opening/courses/${encodeURIComponent(id)}/sprint-plan`;

async function planBody(response: Response): Promise<unknown> {
  const body = await response.json();
  if (!response.ok) throw new Error(response.status === 409
    ? body?.error?.message ?? "安排已变化，请重新预览。"
    : "冲刺清单暂时无法处理，请重试。");
  return body;
}

export const sprintPlanClient = {
  async read(id: string, signal: AbortSignal) {
    const response = await createSessionFetch(fetch)(planPath(id), { method: "GET", signal, cache: "no-store" });
    const data = parseOpeningResponse(sprintPlanSchema, await planBody(response));
    if (data.courseId !== id.toLowerCase()) throw new Error("课程已变化，请重新打开冲刺清单。");
    return data;
  },
  async apply(id: string, command: SprintPlanCommand, signal: AbortSignal) {
    const response = await createSessionFetch(fetch)(planPath(id), {
      method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
    });
    return parseOpeningResponse(sprintPlanResultSchema, await planBody(response));
  },
};

function TaskMinutesInput({ title, minutes, disabled, onCommit }: {
  title: string; minutes: number; disabled: boolean; onCommit(minutes: number): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input aria-label={`${title}的预计分钟数`} type="number" min={1} max={1440} value={draft ?? String(minutes)} disabled={disabled}
    onChange={event => setDraft(event.currentTarget.value)}
    onBlur={event => {
      const value = event.currentTarget.valueAsNumber;
      setDraft(null);
      if (Number.isInteger(value) && value >= 1 && value <= 1440 && value !== minutes) onCommit(value);
    }}
    className="min-h-10 w-20 rounded-md border border-line bg-surface px-2 tabular-nums" />;
}

export function SprintChecklist({ courseId, onScheduleChange, client = sprintPlanClient }: {
  courseId: string; onScheduleChange(): void; client?: typeof sprintPlanClient;
}) {
  const [data, setData] = useState<SprintPlan | null>(null);
  const [minutes, setMinutes] = useState("");
  const [edits, setEdits] = useState<SprintChecklistEdit[]>([]);
  const [selectedBlockKeys, setSelectedBlockKeys] = useState<string[]>([]);
  const [preview, setPreview] = useState<SprintPlanResult["preview"]>(null);
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const [examEndedConfirmed, setExamEndedConfirmed] = useState(false);
  const [localDay, setLocalDay] = useState<{ timeZone: string; date: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const timeZone = data?.window.timeZone;
  useEffect(() => {
    if (!timeZone) return;
    let timer: ReturnType<typeof setTimeout>;
    const refreshDate = () => {
      const now = new Date(), date = localDateKeyInZone(now, timeZone);
      setLocalDay({ timeZone, date });
      timer = setTimeout(refreshDate, resolveLocalDayBounds(date, timeZone).nextDayStart.getTime() - now.getTime());
    };
    refreshDate();
    return () => clearTimeout(timer);
  }, [timeZone]);

  async function run(command?: SprintPlanCommand) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setMessage(""); setError("");
    try {
      if (!command) {
        const next = await client.read(courseId, controller.signal);
        if (controller.signal.aborted) return;
        setData(next);
        setMinutes(String(next.plan.selection?.minutes ?? next.defaultMinutes));
        setEdits(next.plan.selection?.edits ?? []);
        setSelectedBlockKeys(next.plan.selection?.blocks.map(courseSprintBlockKey) ?? []);
        setPreview(null);
        setExamEndedConfirmed(false);
        return;
      }
      const result = await client.apply(courseId, command, controller.signal);
      if (controller.signal.aborted) return;
      setData(current => current && { ...current, plan: result.plan });
      setPreview(result.preview);
      setAssetIds([]);
      if (command.action === "save") {
        setSelectedBlockKeys(result.plan.selection?.blocks.map(courseSprintBlockKey) ?? []);
        setMessage("冲刺清单已保存。");
      }
      if (command.action === "archive" || command.action === "restore") {
        setExamEndedConfirmed(false);
        setMessage(command.action === "archive" ? "这次冲刺已归档。" : "已撤销归档。");
        onScheduleChange();
        const next = await client.read(courseId, controller.signal);
        if (!controller.signal.aborted) {
          setData(next);
          setSelectedBlockKeys(next.plan.selection?.blocks.map(courseSprintBlockKey) ?? []);
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(userFacingMessage(reason, "冲刺清单暂时不可用。"));
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function edit(next: SprintChecklistEdit) {
    setEdits(current => {
      const previous = current.find(row => row.key === next.key);
      return [...current.filter(row => row.key !== next.key), { ...previous, ...next }];
    });
  }

  const available = sprintMinutes.safeParse(minutes === "" ? NaN : Number(minutes));
  const rows = data ? buildSprintChecklist(data.candidates, available.success ? available.data : 0, data.window, edits) : [];
  const priority = rows.filter(row => row.tier === "priority");
  const priorityMinutes = priority.reduce((sum, row) => sum + row.minutes, 0);
  const candidates = new Map(data?.candidates.map(row => [row.key, row]));
  const activeTaskIds = rows.flatMap(row => {
    const candidate = candidates.get(row.key);
    return row.tier !== "skip" && candidate?.taskId && !candidate.protected ? [candidate.taskId] : [];
  });
  const activeTasks = new Set(activeTaskIds.map(id => id.toLowerCase()));
  const taskTitles = new Map(data?.candidates.map(candidate => [candidate.taskId?.toLowerCase(), candidate.title]));
  const eligibleBlocks = data?.windowBlocks.filter(block => activeTasks.has(block.taskId.toLowerCase())) ?? [];
  const archived = data?.plan.archived;
  const examDate = data?.targetDate;
  const today = timeZone && localDay?.timeZone === timeZone ? localDay.date
    : timeZone ? localDateKeyInZone(new Date(), timeZone) : null;
  const isExamDay = Boolean(examDate && examDate === today);
  const examReached = Boolean(examDate && today && today > examDate);
  const archiveConfirmation = () => examDate && timeZone && examEndedConfirmed
    && localDateKeyInZone(new Date(), timeZone) === examDate ? { examEndedConfirmed: true } : {};
  const slot = (instant: string) => new Date(instant).toLocaleString("zh-CN", { timeZone: data?.window.timeZone, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return <section className="space-y-3 border-y border-line py-4" aria-label="48 小时冲刺清单">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-medium">48 小时冲刺清单</h2>
      <button type="button" className={ui.secondary} disabled={busy} onClick={() => {
        if (data) setData(null); else void run();
      }}>{data ? "收起冲刺清单" : busy ? "正在读取…" : "查看冲刺清单"}</button>
    </div>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    {message ? <p role="status" className="text-sm text-text-2">{message}</p> : null}
    {data ? <>
      {archived ? <div className="space-y-2">
        <p className="text-sm">这次冲刺已归档 · {slot(archived.at)}</p>
        {archived.assets.length ? <ul aria-label="保留的长期学习资料" className="space-y-1 text-sm text-text-2">
          {archived.assets.map(asset => <li key={asset.id}>{assetNames[asset.kind]} · {asset.title}</li>)}
        </ul> : null}
        <button type="button" className={ui.secondary} disabled={busy} onClick={() => void run({ action: "preview_restore" })}>查看可恢复的安排</button>
      </div> : <>
        <p className="text-xs text-text-2">{examReached ? `考试日期 ${examDate} 已到` : `可安排至 ${slot(data.window.end)}`} · 只用于这次冲刺</p>
        {!examReached ? <>
          <label className="flex flex-wrap items-center gap-2 text-sm">可用总分钟数
            <input type="number" min={0} max={2880} value={minutes} disabled={busy} onChange={event => setMinutes(event.target.value)}
              className="min-h-10 w-24 rounded-md border border-line bg-surface px-2 tabular-nums" />
          </label>
          <p className={available.success && priorityMinutes > available.data ? "text-sm text-warn" : "text-sm text-text-2"}>
            优先练共 {priorityMinutes} 分钟{available.success && priorityMinutes > available.data ? " · 超过可用时间" : ""}
          </p>
          <div className="grid gap-4 lg:grid-cols-3">
            {sprintTiers.map(tier => <section key={tier} className="min-w-0 space-y-2">
              <h3 className="text-sm font-medium">{tierNames[tier]}</h3>
              <ul className="divide-y divide-line border-t border-line">
                {rows.filter(row => row.tier === tier).map(row => <li key={row.key} className="space-y-2 py-3">
                  <p className="break-words text-sm">{row.title}</p>
                  <p className="break-words text-xs text-text-2">权重 {row.weight} · {row.reasons.map(reason => `${reason.label} +${reason.points}`).join(" · ")}
                    {candidates.get(row.key)?.protected ? " · 保留原有延迟复测安排" : ""}</p>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <TaskMinutesInput title={row.title} minutes={row.minutes} disabled={busy}
                      onCommit={value => edit({ key: row.key, minutes: value })} />
                    <span className="text-xs text-text-2">分钟</span>
                    <select aria-label={`${row.title}的分档`} value={edits.find(item => item.key === row.key)?.tier ?? ""}
                      disabled={busy} onChange={event => edit({ key: row.key, tier: sprintTiers.find(tier => tier === event.target.value) })}
                      className="min-h-10 max-w-full rounded-md border border-line bg-surface px-2">
                      <option value="">按建议</option>
                      {sprintTiers.map(option => <option key={option} value={option}>{tierNames[option]}</option>)}
                    </select>
                  </div>
                </li>)}
                {!rows.some(row => row.tier === tier) ? <li className="py-2 text-xs text-text-2">暂无</li> : null}
              </ul>
            </section>)}
          </div>
          {eligibleBlocks.length ? <fieldset disabled={busy} className="space-y-2">
            <legend className="text-sm font-medium">本次冲刺时段</legend>
            <p className="text-xs text-text-2">勾选属于这次冲刺的已确认时段。未勾选的安排会保留。</p>
            {eligibleBlocks.map(block => {
              const key = courseSprintBlockKey(block);
              return <label key={key} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 accent-accent" checked={selectedBlockKeys.includes(key)}
                  onChange={event => {
                    const checked = event.target.checked;
                    setSelectedBlockKeys(current => checked ? [...current, key] : current.filter(item => item !== key));
                  }} />
                <span className="min-w-0 break-words">{taskTitles.get(block.taskId.toLowerCase())} · {slot(block.start)} 至 {slot(block.end)}</span>
              </label>;
            })}
          </fieldset> : null}
          <button type="button" className={ui.primary} disabled={busy || !available.success} onClick={() => {
            if (available.success) void run({ action: "save", expectedVersion: data.plan.version,
              selection: { minutes: available.data, edits: edits.filter(edit => candidates.has(edit.key) && (edit.tier || edit.minutes)),
                taskIds: activeTaskIds, blocks: eligibleBlocks.filter(block => selectedBlockKeys.includes(courseSprintBlockKey(block))) } });
          }}>保存冲刺清单</button>
        </> : null}
        {isExamDay ? <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-accent" checked={examEndedConfirmed} disabled={busy} onChange={event => {
            setExamEndedConfirmed(event.currentTarget.checked);
            setPreview(null);
          }} />
          本场考试已结束，进入考后归档
        </label> : null}
        {isExamDay || examReached || (!examDate && data.plan.selection) ? <button type="button" className={ui.secondary}
          disabled={busy || (isExamDay && !examEndedConfirmed)} onClick={() => void run({ action: "preview_archive", ...archiveConfirmation() })}>预览考后归档</button> : null}
      </>}
      {preview ? <div className="space-y-3 border-t border-line pt-3">
        <h3 className="text-sm font-medium">{preview.action === "archive" ? "将移出的冲刺时段" : "将恢复的安排"}</h3>
        {preview.action === "archive" ? <p className="text-xs text-text-2">常规安排会保留。</p> : null}
        {preview.blocks.length ? <ul className="space-y-1 text-sm">{preview.blocks.map((block, index) => <li key={`${block.taskId}/${block.start}/${index}`}>
          {preview.tasks.find(task => task.id === block.taskId.toLowerCase())?.title ?? "冲刺任务"} · {slot(block.start)} 至 {slot(block.end)}
        </li>)}</ul> : <p className="text-sm text-text-2">没有需要调整的未来时段。</p>}
        {preview.action === "archive" ? <fieldset disabled={busy} className="space-y-2">
          <legend className="text-sm font-medium">选入长期学习资料</legend>
          <p className="text-xs text-text-2">已有笔记、卡片和资料会保留。</p>
          {preview.assets.map(asset => <label key={asset.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 accent-accent" checked={assetIds.includes(asset.id)}
              onChange={event => {
                const checked = event.target.checked;
                setAssetIds(current => checked ? [...current, asset.id] : current.filter(id => id !== asset.id));
              }} />
            <span className="min-w-0 break-words">{assetNames[asset.kind]} · {asset.title}</span>
          </label>)}
          {!preview.assets.length ? <p className="text-xs text-text-2">这门课目前没有可选的产出。</p> : null}
        </fieldset> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={ui.primary} disabled={busy} onClick={() => void run(preview.action === "archive"
            ? { action: "archive", previewId: preview.id, assetIds, ...archiveConfirmation() } : { action: "restore", previewId: preview.id })}>
            {preview.action === "archive" ? "确认归档冲刺" : "撤销归档"}
          </button>
          <button type="button" className={ui.quiet} disabled={busy} onClick={() => setPreview(null)}>关闭归档预览</button>
        </div>
      </div> : null}
    </> : null}
  </section>;
}

const statuses: Record<SprintBudgetResponse["status"], string> = {
  ready: "只读预估，尚未应用", needs_goal: "请先设置课程考试日期和时间预算。",
  needs_settings: "请先在时间设置中保存每天可用窗口。", invalid_settings: "目标或时间设置好像不对，请检查后再试。",
  deadline_reached: "目标日期已到，不再把待办自动塞进考试当天。请先调整目标。",
};
const reasons: Record<string, string> = {
  deadline_passed: "截止时间已过，需要确认是否延期", no_compliant_slot_after_not_before: "可开始时间之后没有合适空档",
  duration_exceeds_free_slots: "没有足够长的连续空档", no_slot_before_deadline: "截止之前放不下", free_time_exhausted: "可用时间已用完",
  budget_exhausted: "课程时间预算不足", daily_budget_exceeded: "课程剩余每日预算不足", review_only_day: "考前一天保留复习，不新增学习任务",
  exam_eve_review_only: "考前一天只新增复习或复测任务", no_available_time: "没有剩余可用空档", exam_date_reached: "考试日期已到",
  no_available_day: "预测范围内没有可安排日期", exam_deadline: "考试之前无法安排", no_capacity: "没有剩余可用时间",
};
export async function readSprintBudget(courseId: string, signal: AbortSignal, request = createSessionFetch(fetch)): Promise<SprintBudgetResponse> {
  const requestedCourseId = courseId.toLowerCase();
  const response = await request(`/api/opening/courses/${encodeURIComponent(requestedCourseId)}/sprint-budget`, { method: "GET", cache: "no-store", signal });
  const body: unknown = await response.json();
  if (!response.ok) throw new Error("冲刺预估暂时无法读取；当前正式安排没有改变。");
  const data = parseOpeningResponse(sprintBudgetResponseSchema, body);
  if (data.courseId !== requestedCourseId) throw new Error("课程已变化，请重新读取冲刺预估。");
  return data;
}

/** Explicit read only: no mount effect, polling, plan proposal or model call. */
export function SprintBudgetPreview({ courseId, load = readSprintBudget }: {
  courseId: string; load?: typeof readSprintBudget;
}) {
  const [data, setData] = useState<SprintBudgetResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    pending.current?.abort(); pending.current = null; setData(null); setError(""); setBusy(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [courseId]);
  async function refresh() {
    if (pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(""); setData(null);
    try {
      const result = await load(courseId, controller.signal);
      if (pending.current === controller && !controller.signal.aborted) setData(result);
    } catch (reason) {
      if (!controller.signal.aborted && pending.current === controller) setError(userFacingMessage(reason, "预估暂时不可用。"));
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }
  const titles = new Map(data?.tasks.map(task => [task.id, task.title]));
  return <section className="space-y-3 rounded-lg border border-line p-4" aria-label="考前时间预算预估">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-medium">这些任务考前排得下吗？</h3>
      <button type="button" className={ui.secondary} disabled={busy} onClick={() => void refresh()}>{busy ? "正在读取预估…" : data ? "重新计算时间预估" : "预估考前时间"}</button></div>
    <p className="text-xs text-text-2">仅核算已有任务，最多向前看 28 天；不会创建任务、调用模型或改动正式安排。</p>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    {data ? <div className="space-y-3"><p role="status" className="text-sm text-text-2">{statuses[data.status]}</p>
      {data.status === "ready" ? <>
        <p className="text-sm">每日预算 {data.dailyMinutes} 分钟 · 新增可排 {data.scheduledTaskIds.length} 项 · 未排入 {data.unscheduled.length} 项 · 尚未到期 {data.deferredTaskIds.length} 项</p>
        {!data.tasks.length ? <p className="text-sm text-text-2">本课没有已有待办，不代表全部课程已经学会。</p> : null}
        {data.horizonTruncated ? <p className="text-sm text-warn">考试还在预测范围之外，以下并非完整考前安排。</p> : null}
        <details><summary className="cursor-pointer py-2 text-sm">逐日预估与未排入原因</summary>
          <ol className="space-y-3 text-sm">{data.days.map(day => <li key={day.date}><p>{day.date} · 已确认占用 {day.committedMinutes} 分钟 · 建议新增 {day.plannedMinutes} 分钟</p>
            <ul className="ml-4 list-disc">{day.blocks.map(block => <li key={`${block.taskId}/${block.start}`}>{titles.get(block.taskId) ?? "任务"} · {new Date(block.start).toLocaleTimeString("zh-CN", { timeZone: data.timeZone ?? "UTC", hour: "2-digit", minute: "2-digit", hour12: false })}</li>)}</ul></li>)}</ol>
          <ul className="mt-3 space-y-1 text-warn">{data.unscheduled.map(item => <li key={item.taskId}>{titles.get(item.taskId) ?? "任务"}：{reasons[item.reason] ?? "目前条件下无法排入，需要调整时间或任务。"}</li>)}</ul>
        </details>
      </> : null}
      <ul className="space-y-1 text-xs text-text-2">{data.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </div> : null}
  </section>;
}
