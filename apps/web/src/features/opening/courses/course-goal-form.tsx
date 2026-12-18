"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { learningGoalCreateSchema, learningGoalSelectSchema, learningGoalUpdateSchema, type CourseGoal, type CourseGoalUpdate, type LearningGoal, type LearningGoalCreate, type LearningGoalList, type OpeningAdaptivePrefsPatch } from "@aistudy/contracts";
import { createOpeningApi, type OpeningApi } from "../client/api";
import { ui } from "../design/ui";
import { CourseMilestones } from "./course-milestones";
import { createLearningGoalClient, LearningGoalRequestError, type LearningGoalClient } from "./learning-goal-client";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { DEFAULT_OPENING_LOCALE, getOpeningCopy, useOpeningLocale, type OpeningLocale } from "../opening-copy";

export function todayLocalDate(now: Date = new Date()) { return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; }
function offsetLocalDate(days: number, now: Date = new Date()) {
  return todayLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}
const COURSE_GOAL_TEMPLATES = [
  {
    id: "final-21d",
    label: "期末 21 天急救",
    title: "期末 21 天急救",
    kind: "final-exam" as const,
    learningMode: "exam" as const,
    weeklyMinutes: "420",
    priority: 5,
    targetOffsetDays: 21,
    examOffsetDays: 21 as number | null,
    successCriteria: "闭卷独立完成高频大题与错题变式，零提示下无关键步漏条件。",
  },
  {
    id: "kaoyan-408",
    label: "考研高数·408 排雷",
    title: "考研高数·408 排雷",
    kind: "entrance-exam" as const,
    learningMode: "exam" as const,
    weeklyMinutes: "600",
    priority: 5,
    targetOffsetDays: 30,
    examOffsetDays: 30 as number | null,
    successCriteria: "逐项清零高数证明与 408 大题扣分步，受助题 48 小时后换参闭卷复测过关。",
  },
  {
    id: "daily-solid",
    label: "日常理解夯实",
    title: "日常理解夯实",
    kind: "custom" as const,
    learningMode: "understand" as const,
    weeklyMinutes: "180",
    priority: 3,
    targetOffsetDays: 30,
    examOffsetDays: null as number | null,
    successCriteria: "能用大白话讲清核心定理前提与反例边界，不看讲义独立复现关键推导。",
  },
] as const;
export function parseWeeklyMinutes(raw: string, locale: OpeningLocale = DEFAULT_OPENING_LOCALE): { ok: true; value: number } | { ok: false; error: string } {
  const value = Number(raw.trim());
  return raw.trim() && Number.isInteger(value) && value >= 0 && value <= 3000 ? { ok: true, value } : { ok: false, error: getOpeningCopy(locale).courseGoal.weeklyMinutesError };
}
export function buildCourseGoalPatch(courseId: string, goal: CourseGoalUpdate | null, expectedRevision?: number): OpeningAdaptivePrefsPatch { return { courseGoal: { courseId, goal, ...(expectedRevision === undefined ? {} : { expectedRevision }) } }; }
const pendingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), courseId: z.string().uuid(), input: learningGoalCreateSchema }),
  z.object({ kind: z.literal("update"), courseId: z.string().uuid(), id: z.string().uuid(), input: learningGoalUpdateSchema }),
  z.object({ kind: z.literal("select"), courseId: z.string().uuid(), input: learningGoalSelectSchema }),
]);
type Pending = z.infer<typeof pendingSchema>;
const memoryPending = new Map<string, Pending>();
function pendingKey(courseId: string) { return `aistudy:goal-command:${courseId}`; }
function remember(courseId: string, command: Pending | null) {
  if (command) memoryPending.set(courseId, command); else memoryPending.delete(courseId);
  try { if (command) sessionStorage.setItem(pendingKey(courseId), JSON.stringify(command)); else sessionStorage.removeItem(pendingKey(courseId)); return true; } catch { return false; }
}
function restore(courseId: string): Pending | null {
  try { const raw = sessionStorage.getItem(pendingKey(courseId)); if (raw) { const parsed = pendingSchema.safeParse(JSON.parse(raw)); if (parsed.success && parsed.data.courseId === courseId) return parsed.data; } } catch { /* The memory copy remains a request, never an authority result. */ }
  return memoryPending.get(courseId) ?? null;
}
function durablePending(courseId: string) { try { const raw = sessionStorage.getItem(pendingKey(courseId)); if (!raw) return false; const value = pendingSchema.safeParse(JSON.parse(raw)); return value.success && value.data.courseId === courseId; } catch { return false; } }
type Definition = Omit<LearningGoalCreate, "clientKey">;
type Editor = Omit<Definition, "weeklyMinutes"> & { weeklyMinutes: string; id: string | null; revision: number };
function editor(courseId: string, goal?: LearningGoal): Editor { return { id: goal?.id ?? null, revision: goal?.revision ?? 0, title: goal?.title ?? "", courseIds: goal?.courseIds ?? [courseId], kind: goal?.kind ?? "custom", targetDate: goal?.targetDate ?? null, examDate: goal?.examDate ?? null, weeklyMinutes: String(goal?.weeklyMinutes ?? 120), priority: goal?.priority ?? 0, learningMode: goal?.learningMode ?? "auto", successCriteria: goal?.successCriteria ?? "" }; }
function definition(value: Editor): Definition { return { title: value.title, courseIds: value.courseIds, kind: value.kind, targetDate: value.targetDate, examDate: value.examDate, weeklyMinutes: Number(value.weeklyMinutes), priority: value.priority, learningMode: value.learningMode, successCriteria: value.successCriteria }; }
const DEFAULT_LEGACY_GOAL_TITLE = "保留的旧课程目标";
type GoalMessageState = null | { kind: "conflict_updated" | "selected_saved" | "goal_saved" | "legacy_draft_notice" };
export function CourseGoalForm(props: { courseId: string; api?: OpeningApi; goalClient?: LearningGoalClient }) { return <GoalEditor key={props.courseId} {...props} />; }
function GoalEditor({ courseId, api: suppliedApi, goalClient }: { courseId: string; api?: OpeningApi; goalClient?: LearningGoalClient }) {
  const { locale, copy } = useOpeningLocale();
  const t = copy.courseGoal;
  const copyRef = useRef(t); copyRef.current = t;
  const api = useMemo(() => suppliedApi ?? createOpeningApi(), [suppliedApi]);
  const client = useMemo(() => goalClient ?? createLearningGoalClient(), [goalClient]);
  const [data, setData] = useState<LearningGoalList | null>(null), [edit, setEdit] = useState(() => editor(courseId));
  const [courses, setCourses] = useState<Array<{ id: string; title: string; archivedAt?: string | null }>>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [reload, setReload] = useState(0);
  const [error, setError] = useState(""), [messageState, setMessageState] = useState<GoalMessageState>(null), [catalogError, setCatalogError] = useState(false);
  const [pending, setPending] = useState<Pending | null>(() => restore(courseId));
  const pendingRef = useRef(pending); pendingRef.current = pending;
  const [storageWarning, setStorageWarning] = useState(() => Boolean(restore(courseId)) && !durablePending(courseId));
  const active = useRef(true), writing = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { let live = true; setLoading(true); setError("");
    void client.list().then(value => {
      if (!live) return;
      setData(value);
      const command = pendingRef.current;
      const refreshed = command?.kind === "update" ? value.goals.find(goal => goal.id === command.id) : undefined;
      if (command?.kind === "update" && refreshed && refreshed.revision > command.input.expectedRevision) {
        remember(courseId, null); setPending(null); setMessageState({ kind: "conflict_updated" });
      }
      const selected = value.goals.find(goal => goal.id === value.selectedGoalIds[courseId]);
      setEdit(editor(courseId, refreshed ?? selected ?? value.goals.find(goal => goal.courseIds.includes(courseId))));
    }).catch(reason => { if (live) { setData(null); setError(userFacingMessage(reason, copyRef.current.readFailed)); } }).finally(() => { if (live) setLoading(false); });
    void client.courses().then(value => { if (live) { setCourses(value); setCatalogError(false); } }).catch(() => { if (live) setCatalogError(true); });
    return () => { live = false; };
  }, [client, courseId, reload]);
  const conflict = data?.legacyConflicts.find(value => value.courseId === courseId);
  const current = data?.goals.find(goal => goal.id === edit.id);
  const selectedId = data?.selectedGoalIds[courseId] ?? null;
  const locked = busy || Boolean(pending);
  function change<K extends keyof Editor>(key: K, value: Editor[K]) { setEdit(previous => ({ ...previous, [key]: value })); setMessageState(null); }
  function applyTemplate(template: (typeof COURSE_GOAL_TEMPLATES)[number]) {
    if (locked) return;
    const targetDate = offsetLocalDate(template.targetOffsetDays);
    const examDate = template.examOffsetDays === null ? null : offsetLocalDate(template.examOffsetDays);
    setEdit(previous => ({
      ...previous,
      title: template.title,
      kind: template.kind,
      learningMode: template.learningMode,
      weeklyMinutes: template.weeklyMinutes,
      priority: template.priority,
      targetDate,
      examDate,
      successCriteria: template.successCriteria,
    }));
    setMessageState(null);
    setError("");
  }
  async function execute(command: Pending) {
    if (writing.current) return;
    const retryingUnknown = pending !== null; writing.current = true; setBusy(true); setError(""); setMessageState(null); setPending(command); setStorageWarning(!remember(courseId, command));
    try {
      if (command.kind === "select") { const result = await client.select(command.input); if (active.current) setData(result); }
      else {
        const result = command.kind === "create" ? await client.create(command.input) : await client.update(command.id, command.input);
        if (active.current) { setData(previous => previous ? { ...previous, goals: [...previous.goals.filter(goal => goal.id !== result.id), result] } : previous); setEdit(editor(courseId, result)); }
      }
      remember(courseId, null);
      if (active.current) { setPending(null); setMessageState({ kind: command.kind === "select" ? "selected_saved" : "goal_saved" }); if (command.kind === "create") setReload(value => value + 1); }
    } catch (reason) {
      if (reason instanceof LearningGoalRequestError && reason.status >= 400 && reason.status < 500 && reason.status !== 408 && !retryingUnknown) { remember(courseId, null); if (active.current) { setPending(null); setData(null); } }
      if (active.current) setError(userFacingMessage(reason, copyRef.current.saveUncertain));
    } finally { writing.current = false; if (active.current) setBusy(false); }
  }
  function save() {
    if (locked || !data) return;
    const minutes = parseWeeklyMinutes(edit.weeklyMinutes, locale);
    if (!minutes.ok) { setError(minutes.error); return; }
    const value = definition(edit), parsed = learningGoalCreateSchema.safeParse({ ...value, clientKey: "validation-only" });
    if (!parsed.success) { setError(t.validationError); return; }
    void execute(edit.id ? { kind: "update", courseId, id: edit.id, input: { ...value, expectedRevision: edit.revision } } : { kind: "create", courseId, input: { ...value, clientKey: `goal:${safeRandomUUID()}` } });
  }
  function select() { if (!current || !data || locked) return; void execute({ kind: "select", courseId, input: { courseId, goalId: current.id, expectedRevision: current.revision, expectedSelectedGoalId: selectedId, ...(conflict ? { resolveLegacy: true } : {}) } }); }
  function keepLegacy() { if (!conflict) return; setEdit({ ...editor(courseId), title: DEFAULT_LEGACY_GOAL_TITLE, targetDate: conflict.legacyGoal.targetDate, weeklyMinutes: String(conflict.legacyGoal.weeklyMinutes), priority: conflict.legacyGoal.priority ?? 0, learningMode: conflict.legacyGoal.learningMode ?? "auto" }); setMessageState({ kind: "legacy_draft_notice" }); }
  const message =
    messageState === null
      ? ""
      : messageState.kind === "conflict_updated"
        ? t.conflictUpdated
        : messageState.kind === "selected_saved"
          ? t.selectedSaved
          : messageState.kind === "goal_saved"
            ? t.goalSaved
            : t.legacyDraftNotice;
  const dirty = current && JSON.stringify(definition(edit)) !== JSON.stringify(definition(editor(courseId, current)));
  function milestonesSaved(fresh: CourseGoal) {
    if (!current) return;
    const updated = { ...current, ...fresh, revision: fresh.revision ?? current.revision };
    setData(previous => previous ? { ...previous, goals: previous.goals.map(goal => goal.id === current.id ? updated : goal) } : previous);
    if (!dirty) setEdit(editor(courseId, updated));
  }
  const courseOptions: Array<{ id: string; title: string; archivedAt?: string | null }> = [...courses, ...edit.courseIds.filter(id => !courses.some(course => course.id === id)).map(id => ({ id, title: id === courseId ? t.thisCourse : t.linkedCourseFallback(id) }))];
  return <section id="course-goals" className="space-y-3 border-t border-line pt-5" aria-labelledby="course-goal-heading" data-testid="course-goal-form">
    <h2 id="course-goal-heading" className="text-sm font-semibold text-text">{copy.terms.currentGoal}</h2>
    <p className="text-xs leading-6 text-text-3">{t.description}</p>
    {pending ? <div className="space-y-2" role="status"><p className="text-sm text-warn">{t.pendingBanner}</p><button type="button" className={ui.secondary} disabled={busy} onClick={() => void execute(pending)}>{t.reconfirmSave}</button>{storageWarning ? <p className="text-xs text-warn">{t.storageWarning}</p> : null}</div> : null}
    {loading ? <p role="status" className="text-xs text-text-3">{t.loading}</p> : data ? <>
      {conflict ? <div className="space-y-2 border-l-2 border-warn pl-3"><p className="text-sm text-text-2">{t.legacyConflictPrompt(conflict.legacyGoal.weeklyMinutes, conflict.legacyGoal.targetDate ?? null)}</p><button type="button" className={ui.quiet} disabled={locked} onClick={keepLegacy}>{t.keepLegacyAsAnother}</button></div> : null}
      <div className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 space-y-1"><span className={ui.label}>{t.selectGoalLabel}</span><select className={ui.input} disabled={locked} value={edit.id ?? ""} onChange={event => setEdit(editor(courseId, data.goals.find(goal => goal.id === event.target.value)))}><option value="">{t.newGoalOption}</option>{data.goals.map(goal => <option key={goal.id} value={goal.id}>{goal.title}{selectedId === goal.id ? t.currentGoalSuffix : ""}</option>)}</select></label><button type="button" className={ui.quiet} disabled={locked} onClick={() => setEdit(editor(courseId))}>{t.addAnotherGoal}</button></div>
      <fieldset disabled={locked} className="space-y-3"><legend className="sr-only">{t.definitionLegend}</legend>
        {!edit.id ? (
          <div data-testid="course-goal-templates" className="space-y-2 rounded-ctl border border-line bg-surface-2/65 p-3">
            <p className="text-xs font-medium text-text-2">考季速填模板（点击一键填入计划，可继续微调）：</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="考季目标速填模板">
              {COURSE_GOAL_TEMPLATES.map(template => {
                const selected = edit.title === template.title && edit.kind === template.kind && edit.learningMode === template.learningMode && edit.weeklyMinutes === template.weeklyMinutes;
                return (
                  <button
                    key={template.id}
                    type="button"
                    disabled={locked}
                    data-testid={`course-goal-template-${template.id}`}
                    aria-pressed={selected}
                    onClick={() => applyTemplate(template)}
                    className={`min-h-9 rounded-pill px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 ${selected ? "bg-studio-pine text-studio-on-pine" : "border border-line-strong bg-surface text-text hover:bg-surface-2"}`}
                  >
                    {template.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <label className="block space-y-1"><span className={ui.label}>{t.goalTitleLabel}</span><input className={ui.input} maxLength={160} value={edit.title} onChange={event => change("title", event.target.value)} /></label>
        <div className="flex flex-wrap gap-3"><label className="min-w-0 flex-1 basis-44 space-y-1"><span className={ui.label}>{t.goalKindLabel}</span><select className={ui.input} value={edit.kind} onChange={event => { const kind = event.target.value as Editor["kind"]; setEdit(value => ({ ...value, kind, examDate: ["final-exam", "entrance-exam"].includes(kind) ? value.examDate : null })); }}>{Object.entries(t.kinds).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <label className="min-w-0 flex-1 basis-44 space-y-1"><span className={ui.label}>{t.targetDateLabel}</span><input className={ui.input} type="date" value={edit.targetDate ?? ""} onChange={event => change("targetDate", event.target.value || null)} /></label>
        {["final-exam", "entrance-exam"].includes(edit.kind) ? <label className="min-w-0 flex-1 basis-44 space-y-1"><span className={ui.label}>{t.examDateLabel}</span><input className={ui.input} type="date" value={edit.examDate ?? ""} onChange={event => change("examDate", event.target.value || null)} /></label> : null}</div>
        <label className="block space-y-1"><span className={ui.label}>{t.successCriteriaLabel}</span><textarea className={ui.input} rows={3} maxLength={2000} value={edit.successCriteria} onChange={event => change("successCriteria", event.target.value)} /></label>
        <div className="flex flex-wrap gap-3"><label className="min-w-0 flex-1 basis-40 space-y-1"><span className={ui.label}>{t.weeklyMinutesLabel}</span><input className={ui.input} type="number" min={0} max={3000} step={1} value={edit.weeklyMinutes} onChange={event => change("weeklyMinutes", event.target.value)} /></label><label className="min-w-0 flex-1 basis-32 space-y-1"><span className={ui.label}>{t.priorityLabel}</span><input className={ui.input} type="number" min={0} max={5} step={1} value={edit.priority} onChange={event => change("priority", Number(event.target.value))} /></label><label className="min-w-0 flex-1 basis-40 space-y-1"><span className={ui.label}>{t.learningModeLabel}</span><select className={ui.input} value={edit.learningMode} onChange={event => change("learningMode", event.target.value as Editor["learningMode"])}><option value="auto">{t.modeAuto}</option><option value="understand">{t.modeUnderstand}</option><option value="exam">{t.modeExam}</option></select></label></div>
        {edit.targetDate && edit.targetDate < todayLocalDate() ? <p className="text-xs text-warn">{t.pastDateWarning}</p> : null}
        <fieldset className="space-y-2"><legend className={ui.label}>{t.linkedCoursesLegend}</legend>{courseOptions.map(course => <label className="flex items-center gap-2 text-sm text-text-2" key={course.id}><input type="checkbox" value={course.id} checked={edit.courseIds.includes(course.id)} disabled={Boolean(course.archivedAt)} onChange={event => change("courseIds", event.target.checked ? [...edit.courseIds, course.id] : edit.courseIds.filter(id => id !== course.id))} />{course.title}{course.archivedAt ? t.archivedSuffix : ""}</label>)}{catalogError ? <p className="text-xs text-warn">{t.catalogReadFailed}</p> : null}</fieldset>
      </fieldset>
      <div className="flex flex-wrap gap-2"><button type="button" className={ui.secondary} disabled={locked} onClick={save}>{busy ? t.saving : edit.id ? t.saveGoal : t.createGoal}</button>{current && current.courseIds.includes(courseId) && (selectedId !== current.id || conflict) ? <button type="button" className={ui.secondary} disabled={locked || Boolean(dirty)} onClick={select}>{conflict ? t.useGoalKeepLegacy : t.useGoalForCourse}</button> : null}</div>
      {current && current.id === selectedId && !conflict ? <CourseMilestones key={current.id} courseId={courseId} goal={{ ...current, goalId: current.id }} api={api} onSaved={milestonesSaved} disabled={locked} /> : null}
    </> : null}
    {error ? <p className="text-xs leading-6 text-danger" role="alert">{error}</p> : null}{message ? <p className="text-xs leading-6 text-text-2" role="status">{message}</p> : null}
    <button type="button" className={ui.quiet} disabled={busy || loading} onClick={() => setReload(value => value + 1)}>{t.reloadGoals}</button>
  </section>;
}
