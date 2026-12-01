"use client";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { courseRouteRequirementInputSchema, courseRouteConfirmSchema, courseRouteStartSchema, type CourseRouteRequirementInput, type CourseRouteActionResult, type CourseRouteSnapshot, type LearningGoalList } from "@aistudy/contracts";
import { z } from "zod";
import { SPAN_REQUIREMENT_KEY } from "@aistudy/domain";
import { ui } from "../design/ui";
import { createCourseRouteClient, CourseRouteRequestError, type CourseRouteClient } from "./course-route-client";
import { createLearningGoalClient, type LearningGoalClient } from "./learning-goal-client";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { CourseSharedSkillControl } from "./course-shared-skill-control";
import { CourseSetupChecklist, type UnresolvedRebuildAttempt } from "./course-setup-checklist";
import type { KnowledgeRebuildClient } from "../knowledge/knowledge-rebuild-client";
import { conversationObjectHref } from "../assistant/conversation-links";
const statusLabels = { unobserved: "待开始", needs_correction: "需要纠偏", assisted: "受助完成，待独立验证", needs_verification: "待验证", verified: "已有验证记录", blocked: "暂时受阻" };
const generationLabels = { queued: "排队中", generating: "生成中", needs_check: "待核对", ready: "生成完成", failed: "生成失败", unknown: "生成结果未知", cancelled: "已取消", stale: "已失效" };
function referenceChecksLabel(value: CourseRouteSnapshot["requirements"][number]["referenceChecks"]) {
  return value ? `一致 ${value.matched} / 矛盾 ${value.mismatched} / 不支持 ${value.unsupported}（仅当前已保存且附参考解答的题目）` : "未收集";
}
function reservedSupplyLabel(value: CourseRouteSnapshot["requirements"][number]["reservedSupply"]) {
  if (!value) return "尚未收到保留题信息";
  if (value.status === "unknown") return "还不能确认哪些题可用于复测";
  if (value.status === "missing") return "保留题：暂无保留题";
  return `已记录保留题 ${value.available} 道（不代表可以独立复测）`;
}
const spanStructureLabels: Record<string, string> = { "span:independent-2d": "平面内两独立向量", "span:consistent-3d": "空间内可表示的向量", "span:inconsistent-3d": "空间内不可表示的向量", "span:dependent-generators": "两生成向量线性相关", "span:rational-3d": "空间内的有理数系数", "span:geometry-plane": "平面的几何表示", "span:geometry-line": "直线的几何表示" };
const citationRoleLabels = { teach: "讲解", prompt: "题干", example: "示例", answer_key: "隐藏答案" };
function CitationCoverage({ value }: { value: CourseRouteSnapshot["requirements"][number]["citationCoverage"] }) {
  if (!value) return <p className="text-xs text-text-3">未提供引用覆盖</p>;
  return <details className="text-xs leading-6 text-text-3">
    <summary className="cursor-pointer">引用绑定：{value.bound} / {value.total} 块已绑定 · 查看分角色计数</summary>
    <p>缺失 {value.missing} · 不匹配 {value.mismatch} · 未知 {value.unknown}；来源绑定不代表事实已验证。</p>
    <ul>{(Object.keys(citationRoleLabels) as Array<keyof typeof citationRoleLabels>).map(role => {
      const counts = value.byRole[role];
      return <li key={role}>{citationRoleLabels[role]}：应引 {counts.total} · 已绑定 {counts.bound} · 缺失 {counts.missing} · 不匹配 {counts.mismatch} · 未知 {counts.unknown}</li>;
    })}</ul>
    <p>仅为当前保存内容的来源定位计数，事实支持未验证；不表示答案正确、可作为独立新题或已经掌握。</p>
  </details>;
}
function compilationLabel(value: CourseRouteSnapshot["requirements"][number]["compilation"]) {
  if (!value) return "编译事实未收集";
  if (!value.activityId) return "缺失，尚无当前匹配活动";
  const generation = value.generateStatus ? generationLabels[value.generateStatus] : "生成状态未知";
  if (!value.saved) return `尚无当前可用讲义 · ${generation}`;
  const verification = value.verificationStatus === "verified" ? "讲义核对通过" : value.verificationStatus === "rejected" ? "讲义核对未通过" : value.verificationStatus === "stale" ? "讲义核对已失效" : "待核对";
  return `已保存 · ${verification} · ${generation}`;
}
const delayedLabels = { not_scheduled: "尚未安排", pending: "等待复测", passed: "延迟检查通过", failed: "延迟检查未通过", assisted: "延迟检查受助完成", insufficient_evidence: "延迟检查证据不足", expired: "原复测已过期", cancelled: "原复测已取消" };
const pendingSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("confirm"), input: courseRouteConfirmSchema }), z.object({ kind: z.literal("start"), input: courseRouteStartSchema })]);
type Command = z.infer<typeof pendingSchema>;
type PageInputs = Record<string, string>;
const materialKey = (sourceId: string, sourceVersion: number) => `${sourceId}:${sourceVersion}`;
const pageInputKey = (rowId: string, sourceId: string, sourceVersion: number) => `${rowId}|${materialKey(sourceId, sourceVersion)}`;
export function parsePhysicalPages(value: string): number[] | null {
  if (!value.trim()) return [];
  const parts = value.split(",");
  if (parts.some(part => !/^\s*[1-9]\d*\s*$/.test(part))) return null;
  return [...new Set(parts.map(part => Number(part.trim())))];
}
function sourceHasChunk(row: CourseRouteRequirementInput, sourceId: string, sourceVersion: number) {
  return row.sourceRefs.some(ref => ref.sourceId === sourceId && ref.sourceVersion === sourceVersion && ref.chunkId !== undefined);
}
function initialPageInput(row: CourseRouteRequirementInput, sourceId: string, sourceVersion: number) {
  const refs = row.sourceRefs.filter(ref => ref.sourceId === sourceId && ref.sourceVersion === sourceVersion);
  return refs.length && refs.every(ref => ref.page !== undefined) ? [...new Set(refs.map(ref => ref.page!))].join(",") : "";
}
function applyPageInput(row: CourseRouteRequirementInput, sourceId: string, sourceVersion: number, value: string) {
  const pages = parsePhysicalPages(value);
  if (pages === null) return row;
  const refs = row.sourceRefs.filter(ref => ref.sourceId !== sourceId || ref.sourceVersion !== sourceVersion);
  return { ...row, sourceRefs: [...refs, ...(pages.length ? pages.map(page => ({ sourceId, sourceVersion, page })) : [{ sourceId, sourceVersion }])] };
}
function pendingKey(courseId: string) { return `aistudy:route-command:${courseId}`; }
function readCommand(courseId: string): Command | null { try { const raw = sessionStorage.getItem(pendingKey(courseId)); const parsed = raw ? pendingSchema.safeParse(JSON.parse(raw)) : null; return parsed?.success ? parsed.data : null; } catch { return null; } }
function requirementInput(row: CourseRouteSnapshot["requirements"][number]): CourseRouteRequirementInput { return courseRouteRequirementInputSchema.parse(Object.fromEntries(Object.entries(row.requirement).filter(([key]) => !["courseId", "revision", "lifecycle", "approvedAt"].includes(key)))); }
/** Each reason is one condition that disables “学习这一项”; the button is disabled exactly when the list is non-empty. */
export function routeStartBlockers({ archived, busy, pending, goalId, scopeState }: { archived: boolean; busy: boolean; pending: boolean; goalId: string; scopeState: CourseRouteSnapshot["scopeState"] }): string[] {
  return [archived ? "课程已归档，恢复课程后才能开始" : "", pending ? "上一次安排结果尚未确认，请先在下方重新确认" : "", busy ? "正在处理上一项操作" : "", goalId ? "" : "先选择本次路线目标", scopeState === "confirmed" ? "" : "先确认全课范围"].filter(Boolean);
}
function isPendingCommandStale(command: Command, snapshot: CourseRouteSnapshot | null, goals: LearningGoalList | null): boolean {
  if (command.kind === "confirm") {
    if (!snapshot) return false;
    if (command.input.expectedRevisions.length === 0) {
      return snapshot.scopeState === "confirmed" || snapshot.requirements.length > 0;
    }
    return (
      snapshot.requirements.length !== command.input.expectedRevisions.length ||
      command.input.expectedRevisions.some((expected) => {
        const row = snapshot.requirements.find((item) => item.requirement.id === expected.id);
        return !row || row.requirement.revision !== expected.revision;
      })
    );
  }
  if (snapshot) {
    const row = snapshot.requirements.find((item) => item.requirement.id === command.input.requirementId);
    if (!row || row.requirement.revision !== command.input.expectedRequirementRevision) return true;
  }
  if (goals) {
    const goal = goals.goals.find((item) => item.id === command.input.goalId);
    if (!goal || goal.revision !== command.input.expectedGoalRevision) return true;
  }
  return false;
}
type RoutePanelProps = { courseId: string; archived?: boolean; grouped?: boolean; originalConversationId?: string | null; refreshToken?: number; onKnowledgeRebuilt?: () => void; onChanged?: () => void; client?: CourseRouteClient; goalsClient?: Pick<LearningGoalClient, "list">; knowledgeClient?: KnowledgeRebuildClient; onNavigate?: (href: string) => void };
export function CourseRoutePanel(props: RoutePanelProps) { return <RoutePanel key={props.courseId} {...props} />; }
function RoutePanel({ courseId, archived = false, grouped = false, originalConversationId, refreshToken = 0, onKnowledgeRebuilt, onChanged, client: suppliedClient, goalsClient, knowledgeClient, onNavigate = href => window.location.assign(href) }: RoutePanelProps) {
  const client = useMemo(() => suppliedClient ?? createCourseRouteClient(), [suppliedClient]);
  const goalClient = useMemo(() => goalsClient ?? createLearningGoalClient(), [goalsClient]);
  const [snapshot, setSnapshot] = useState<CourseRouteSnapshot | null>(null), [goals, setGoals] = useState<LearningGoalList | null>(null);
  const [editing, setEditing] = useState<CourseRouteRequirementInput[] | null>(null), [goalId, setGoalId] = useState(""), [pageInputs, setPageInputs] = useState<PageInputs>({}), [pageTouched, setPageTouched] = useState<Record<string, boolean>>({});
  const [spanChoices, setSpanChoices] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [reload, setReload] = useState(0), [error, setError] = useState(""), [goalError, setGoalError] = useState(""), [conflictNotice, setConflictNotice] = useState("");
  const [result, setResult] = useState<CourseRouteActionResult | null>(null), [pending, setPending] = useState<Command | null>(() => readCommand(courseId)), [storageWarning, setStorageWarning] = useState(false);
  const [routeStale, setRouteStale] = useState(false), [revealScope, setRevealScope] = useState(0);
  const writing = useRef(false), active = useRef(true), scopeEditor = useRef<HTMLFieldSetElement>(null), pendingRef = useRef(pending), lastRefreshToken = useRef(refreshToken);
  const unresolvedKnowledgeAttempt = useRef<UnresolvedRebuildAttempt | null>(null);
  pendingRef.current = pending;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (unresolvedKnowledgeAttempt.current && unresolvedKnowledgeAttempt.current.courseId !== courseId) {
      unresolvedKnowledgeAttempt.current = null;
    }
  }, [courseId]);
  useEffect(() => {
    if (refreshToken !== lastRefreshToken.current) {
      lastRefreshToken.current = refreshToken;
      setRouteStale(true);
    }
  }, [refreshToken]);
  // A reload replaces the scope draft, so a finished rebuild waits for editing and route commands to settle.
  useEffect(() => { if (routeStale && !editing && !busy && !pending) { setRouteStale(false); setReload(value => value + 1); } }, [routeStale, editing, busy, pending]);
  useEffect(() => { if (revealScope) scopeEditor.current?.focus(); }, [revealScope]);
  useEffect(() => { let live = true; setLoading(true); setError("");
    let latestSnapshot: CourseRouteSnapshot | null = null;
    let latestGoals: LearningGoalList | null = null;
    function clearIfStale() {
      const command = pendingRef.current;
      if (command && isPendingCommandStale(command, latestSnapshot, latestGoals)) {
        try { sessionStorage.removeItem(pendingKey(courseId)); } catch { /* ignore storage errors */ }
        setPending(null);
        setConflictNotice("课程路线或目标已更新，刚才的待确认安排已不能应用，请核对当前状态。");
      }
    }
    void client.read(courseId).then(value => { if (live) { latestSnapshot = value; setSnapshot(value); setEditing(null); setSpanChoices({}); clearIfStale(); } }).catch(reason => { if (live) { setSnapshot(null); setError(userFacingMessage(reason, "课程路线暂不可读取。")); } }).finally(() => { if (live) setLoading(false); });
    void goalClient.list(courseId).then(value => { if (live) { latestGoals = value; setGoals(value); setGoalId(value.selectedGoalIds[courseId] ?? ""); setGoalError(""); clearIfStale(); } }).catch(() => { if (live) { setGoals(null); setGoalError("目标暂不可读取，请重新读取后开始。"); } });
    return () => { live = false; };
  }, [client, goalClient, courseId, reload]);
  function saveCommand(command: Command | null) { try { if (command) sessionStorage.setItem(pendingKey(courseId), JSON.stringify(command)); else sessionStorage.removeItem(pendingKey(courseId)); return true; } catch { return false; } }
  async function execute(command: Command) {
    if (writing.current || archived) return;
    const retryingUnknown = pending !== null; writing.current = true; setBusy(true); setError(""); setConflictNotice(""); setResult(null); setPending(command); setStorageWarning(!saveCommand(command));
    try {
      if (command.kind === "confirm") { const value = await client.confirm(courseId, command.input); if (active.current) { setSnapshot(value); setEditing(null); setSpanChoices({}); onChanged?.(); } }
      else { const value = await client.start(courseId, command.input); if (active.current) { setResult(value); if (value.kind === "ready") onNavigate(conversationObjectHref(value.href, originalConversationId)); } }
      saveCommand(null); if (active.current) setPending(null);
    } catch (reason) {
      const isClientRejection = reason instanceof CourseRouteRequestError && reason.status >= 400 && reason.status < 500 && reason.status !== 408;
      const isConflict = reason instanceof CourseRouteRequestError && reason.status === 409;
      if (isClientRejection && !retryingUnknown) {
        saveCommand(null);
        if (active.current) {
          setPending(null);
          if (!isConflict) setSnapshot(null);
        }
      }
      if (isConflict) {
        const [snapshotResult, goalsResult] = await Promise.allSettled([client.read(courseId), goalClient.list(courseId)]);
        if (!active.current) return;
        const nextSnapshot = snapshotResult.status === "fulfilled" ? snapshotResult.value : null;
        const nextGoals = goalsResult.status === "fulfilled" ? goalsResult.value : null;
        if (nextSnapshot) {
          setSnapshot(nextSnapshot);
          setEditing(null);
          setSpanChoices({});
        } else if (!retryingUnknown) {
          setSnapshot(null);
        }
        if (nextGoals) {
          setGoals(nextGoals);
          setGoalId(nextGoals.selectedGoalIds[courseId] ?? "");
          setGoalError("");
        }
        if (retryingUnknown && (nextSnapshot || nextGoals) && isPendingCommandStale(command, nextSnapshot, nextGoals)) {
          saveCommand(null);
          setPending(null);
          setConflictNotice("课程路线或目标已更新，刚才的待确认安排已不能应用，请核对当前状态。");
          return;
        }
      }
      if (active.current) setError(userFacingMessage(reason, "安排结果尚未确认，请原样重新确认。"));
    }
    finally { writing.current = false; if (active.current) setBusy(false); }
  }
  function confirm() {
    if (!editing || !snapshot) return;
    const selected = (row: CourseRouteRequirementInput, sourceId: string, sourceVersion: number) => row.sourceRefs.some(ref => ref.sourceId === sourceId && ref.sourceVersion === sourceVersion);
    const activePageInputs = new Set(editing.flatMap(row => row.sourceRefs.map(ref => pageInputKey(row.id, ref.sourceId, ref.sourceVersion))));
    const invalid = Object.entries(pageInputs).some(([key, value]) => pageTouched[key] && activePageInputs.has(key) && parsePhysicalPages(value) === null);
    if (invalid) { setError("请修正资料行内的物理页：仅支持逗号分隔的正整数，例如 3,4,5；不能留空项。"); return; }
    const requirements = editing.map(row => snapshot.materials.reduce((current, material) => { const key = pageInputKey(row.id, material.sourceId, material.sourceVersion); const value = pageInputs[key]; return pageTouched[key] && typeof value === "string" && selected(current, material.sourceId, material.sourceVersion) && !sourceHasChunk(current, material.sourceId, material.sourceVersion) ? applyPageInput(current, material.sourceId, material.sourceVersion, value) : current; }, row));
    const spanBindings = requirements.flatMap(row => {
      const keys = spanChoices[row.id]?.filter(key => snapshot.spanBindingOptions?.some(option => option.id === key));
      return row.requirementKey === SPAN_REQUIREMENT_KEY && keys?.length ? [{ requirementId: row.id, exerciseKeys: keys, confirmContent: true as const }] : [];
    });
    const parsed = courseRouteConfirmSchema.safeParse({ ...(spanBindings.length ? { spanBindings } : {}), expectedRevisions: snapshot.requirements.map(row => ({ id: row.requirement.id, revision: row.requirement.revision })), requirements, confirmScope: true });
    if (!parsed.success) { setError("请检查范围名称、成功标准和前置关联；至少保留一项课程要求。"); return; }
    void execute({ kind: "confirm", input: parsed.data });
  }
  function start(row: CourseRouteSnapshot["requirements"][number]) {
    const goal = goals?.goals.find(value => value.id === goalId);
    if (!goal) { setError("请先明确选择本次学习使用的课程目标。"); return; }
    void execute({ kind: "start", input: { goalId: goal.id, expectedGoalRevision: goal.revision, requirementId: row.requirement.id, expectedRequirementRevision: row.requirement.revision, minutes: 20, clientKey: `route-start:${safeRandomUUID()}` } });
  }
  function update(id: string, input: Partial<CourseRouteRequirementInput>) { setEditing(rows => rows?.map(row => row.id === id ? { ...row, ...input } : row) ?? null); }
  function openScope() { if (!snapshot) return; setSpanChoices({}); const rows = snapshot.requirements.length ? snapshot.requirements.map(requirementInput) : snapshot.suggestions; setPageInputs(Object.fromEntries(rows.flatMap(row => snapshot.materials.map(material => [pageInputKey(row.id, material.sourceId, material.sourceVersion), initialPageInput(row, material.sourceId, material.sourceVersion)])))); setPageTouched({}); setEditing(rows); }
  function reviewScope() { if (!editing) openScope(); setRevealScope(value => value + 1); }
  const locked = busy || Boolean(pending) || archived;
  const availableGoals = goals?.goals.filter(goal => goal.courseIds.includes(courseId)) ?? [];
  const goalsHref = originalConversationId ? conversationObjectHref(`/opening/courses/${encodeURIComponent(courseId)}?tab=${grouped ? "overview" : "progress"}#course-goals`, originalConversationId) : `?tab=${grouped ? "overview" : "progress"}#course-goals`;
  const startBlockers = snapshot ? routeStartBlockers({ archived, busy, pending: Boolean(pending), goalId, scopeState: snapshot.scopeState }) : [];
  return <section id="course-learning-route" aria-labelledby="course-route-heading" className="space-y-3 border-t border-line pt-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="course-route-heading" className="text-base font-semibold">全课路线与下一步</h2><a className={ui.quiet} href={goalsHref}>目标与成功标准</a></div>
    <p className="text-xs leading-6 text-text-3">先核对目标、资料和课程范围，再进入真实学习活动。提取建议与知识图不代表已覆盖全课，学习记录也不会自动宣称掌握。</p>
    {snapshot ? <CourseSetupChecklist courseId={courseId} snapshot={snapshot} goals={goals ? availableGoals : null} goalId={goalId} goalsUnavailable={Boolean(goalError)} goalsHref={goalsHref} archived={archived} scopeActionDisabled={locked || loading} reloadToken={reload} originalConversationId={originalConversationId} knowledgeClient={knowledgeClient} unresolvedAttemptRef={unresolvedKnowledgeAttempt} onReviewScope={reviewScope} onKnowledgeRebuilt={() => { setRouteStale(true); onKnowledgeRebuilt?.(); }} /> : null}
    {routeStale && (editing || busy || pending) ? <p role="status" className="text-xs text-text-2">知识点已重新整理；完成当前编辑或确认后会重新读取课程路线，显示新的建议。</p> : null}
    {loading ? <p role="status" className="text-sm text-text-3">正在读取课程路线…</p> : snapshot ? <>
      <p className="text-sm text-text-2">{snapshot.scopeState === "confirmed" ? `已确认 ${snapshot.summary.total} 项要求，其中 ${snapshot.summary.mandatory} 项必修；${snapshot.summary.verified} 项已有验证记录，${snapshot.summary.blocked} 项受阻。` : "尚未确认全课范围，请对照大纲和全部资料检查。"}</p>
      {archived ? <p className="text-xs text-warn">课程已归档，路线与记录保留；恢复课程后可开始新的学习。</p> : null}
      {snapshot.currentActivity && ["active", "paused"].includes(snapshot.currentActivity.status) ? <a className={ui.primary} href={conversationObjectHref(`/opening/courses/${courseId}/study?activity=${snapshot.currentActivity.id}`, originalConversationId)}>继续已有活动：{snapshot.currentActivity.intentSummary}</a> : null}
      <label className="block space-y-1"><span className={ui.label}>本次路线目标</span><select className={ui.input} value={goalId} disabled={locked || !goals} onChange={event => setGoalId(event.target.value)}><option value="">请选择目标</option>{availableGoals.map(goal => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select></label>{goalError ? <p className="text-xs text-warn">{goalError}</p> : null}{!availableGoals.length && !goalError ? <a className={ui.secondary} href={goalsHref}>先确认课程目标</a> : null}
      <ul className="divide-y divide-line border-y border-line">{snapshot.requirements.map(row => <li className="space-y-2 py-3" key={row.requirement.id}><p className="text-xs text-text-3">讲义：{compilationLabel(row.compilation)}</p><p className="text-xs text-text-3">{row.questionCoverage ? `已保存题目 ${row.questionCoverage.savedQuestions} 道 · 附参考解答 ${row.questionCoverage.withReferenceAnswers} 道 · 曾发题 ${row.questionCoverage.issuedQuestions} 道` : "题目覆盖未收集"} · 能否作为独立新题尚未确认</p><p className="text-xs text-text-3">{reservedSupplyLabel(row.reservedSupply)}{row.reservedSupply?.reason != null ? <> · 原因：{row.reservedSupply.reason}</> : null}</p><p className="text-xs text-text-3">程序算术核对：{referenceChecksLabel(row.referenceChecks)}</p><CitationCoverage value={row.citationCoverage} /><div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm font-medium">{row.requirement.title}{row.requirement.mandatory ? " · 必修" : " · 可选"}</h3><span className="text-xs text-text-3">{statusLabels[row.status]}</span></div>{row.delayedCheck ? <p className="text-xs text-text-3">延迟验证：{delayedLabels[row.delayedCheck.status]}{row.delayedCheck.notBeforeAt ? ` · 最早 ${new Date(row.delayedCheck.notBeforeAt).toLocaleString("zh-CN")}` : ""}</p> : null}{!row.sourcesAvailable ? <p className="text-xs text-warn">资料不可用</p> : null}{row.missingReasons.map((reason, index) => <p className="text-xs text-warn" key={index}>{reason}</p>)}{row.sharedEvidence?.length?<p className="text-xs text-text-3">其中 {row.sharedEvidence.length} 条独立证据来自其他课程原活动；适用本要求关联目标，不新增作答或时间。</p>:null}{row.sourcesAvailable && row.compilation?.saved === true && row.compilation.activityId && row.compilation.documentId && (row.compilation.revisionNumber ?? 0) > 0 && row.compilation.contentVersion > 0 && (row.compilation.generateStatus === "ready" || row.compilation.generateStatus === "needs_check") ? <a className={ui.secondary} href={conversationObjectHref(`/opening/courses/${courseId}/handouts/${row.compilation.activityId}`, originalConversationId)}>打开已保存讲义</a> : null}<div className="flex flex-wrap items-center gap-2"><button className={ui.secondary} type="button" disabled={startBlockers.length > 0} aria-describedby={startBlockers.length ? `route-start-reason-${row.requirement.id}` : undefined} onClick={() => start(row)}>学习这一项</button>{startBlockers.length ? <p id={`route-start-reason-${row.requirement.id}`} className="text-xs text-text-3">暂不能开始：{startBlockers.join("；")}。</p> : null}</div></li>)}</ul>
      {!editing ? <button type="button" className={ui.secondary} disabled={locked} onClick={openScope}>检查与确认课程范围</button> : <fieldset ref={scopeEditor} tabIndex={-1} disabled={locked} className="space-y-3 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><legend className="text-sm font-medium">对照大纲检查完整范围</legend><p className="text-xs leading-6 text-text-3">名称调整保留同一项身份；新增要求会创建新的身份。请核对前置、关联目标和资料；删除范围项不会删除已有学习事实。</p>
      {editing.map(row => <details key={row.id} open className="space-y-3 border-b border-line py-3"><summary className="cursor-pointer text-sm font-medium">{row.title || "新课程要求"}</summary><label className="block space-y-1"><span className={ui.label}>要求名称</span><input className={ui.input} value={row.title} maxLength={200} onChange={event => update(row.id, { title: event.target.value })} /></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.mandatory} onChange={event => update(row.id, { mandatory: event.target.checked })} />必修要求</label>
        <label className="block space-y-1"><span className={ui.label}>成功标准与评分依据</span><textarea className={ui.input} rows={3} value={row.verification.rubric ?? ""} onChange={event => update(row.id, { verification: { ...row.verification, rubric: event.target.value || null, ...(row.verification.kind === "exact" ? {} : { kind: "rubric", status: "needs_check" }) } })} /></label><p className="text-xs text-text-3">当前验证方式：{row.verification.kind === "exact" ? "精确判定" : row.verification.kind === "rubric" ? "按评分标准核对" : row.verification.kind === "manual" ? "人工核对" : "暂不可验证"}；填写标准不会自动获得验证通过。</p>
        {snapshot.spanBindingOptions?.length ? <fieldset className="space-y-2"><legend className={ui.label}>明确确认线性组合教学内容归属</legend>
          {snapshot.requirements.some(item => item.requirement.id === row.id) && row.requirementKey !== SPAN_REQUIREMENT_KEY ? <p className="text-xs leading-6 text-text-3">已有要求保留原身份，不能改成另一种内容类型。请添加新的线性组合要求，并在“必要前置”调整直接关联。</p> : <><p className="text-xs leading-6 text-text-3">勾选表示将这些公共教学内容归属到本要求；新要求将明确采用线性组合内容类型。未勾选不会扩展旧范围，确认不表示掌握。</p>{snapshot.spanBindingOptions.filter(option => spanStructureLabels[option.familyId]).map(option => <label key={option.id} className="flex gap-2 text-sm"><input type="checkbox" checked={spanChoices[row.id]?.includes(option.id) ?? false} onChange={event => {
            const keys = event.target.checked ? [...(spanChoices[row.id] ?? []), option.id] : (spanChoices[row.id] ?? []).filter(key => key !== option.id);
            setSpanChoices(current => ({ ...current, [row.id]: keys }));
            if (!snapshot.requirements.some(item => item.requirement.id === row.id)) update(row.id, { requirementKey: keys.length ? SPAN_REQUIREMENT_KEY : `requirement:${row.id}`, verification: keys.length ? { kind: "exact", status: "ready", exerciseKeys: [], rubric: null, missingReasons: [] } : { kind: "unavailable", status: "missing", exerciseKeys: [], rubric: null, missingReasons: ["尚未提供验证题目或评分标准"] } });
          }} /><span>{spanStructureLabels[option.familyId]} · {option.dimension} 维 · 版本 {option.version}<span className="block text-xs leading-6 text-text-3">{option.supportedScope.replaceAll(option.familyId, spanStructureLabels[option.familyId]!)}</span></span></label>)}</>}
        </fieldset> : null}
        <div className="flex flex-wrap gap-3"><label className="min-w-0 flex-1 space-y-1"><span className={ui.label}>跨课证据题型（可选）</span><select className={ui.input} value={row.evidenceConditions?.responseFormat??""} onChange={event=>update(row.id,{evidenceConditions:event.target.value?{responseFormat:event.target.value as "numeric"|"choice"|"text",timeLimitSeconds:row.evidenceConditions?.timeLimitSeconds??null,assistance:"independent"}:undefined})}><option value="">未设，不跨课借分</option><option value="numeric">数值作答</option><option value="choice">选择作答</option><option value="text">文字与步骤</option></select></label>{row.evidenceConditions?<label className="min-w-0 flex-1 space-y-1"><span className={ui.label}>独立作答时限（秒，空为不限时）</span><input className={ui.input} type="number" min={1} max={14400} step={1} value={row.evidenceConditions.timeLimitSeconds??""} onChange={event=>update(row.id,{evidenceConditions:{...row.evidenceConditions!,timeLimitSeconds:event.target.value?Number(event.target.value):null}})}/></label>:null}</div>
        <fieldset className="space-y-2"><legend className={ui.label}>关联目标</legend>{availableGoals.map(goal => <label className="flex gap-2 text-sm" key={goal.id}><input type="checkbox" checked={row.goalIds.includes(goal.id)} onChange={event => update(row.id, { goalIds: event.target.checked ? [...row.goalIds, goal.id] : row.goalIds.filter(id => id !== goal.id) })} />{goal.title}</label>)}</fieldset>
        <fieldset className="space-y-2"><legend className={ui.label}>必要前置</legend>{editing.filter(item => item.id !== row.id).map(item => <label className="flex gap-2 text-sm" key={item.id}><input type="checkbox" checked={row.prerequisiteIds.includes(item.id)} onChange={event => update(row.id, { prerequisiteIds: event.target.checked ? [...row.prerequisiteIds, item.id] : row.prerequisiteIds.filter(id => id !== item.id) })} />{item.title}</label>)}</fieldset>
        <fieldset className="space-y-2"><legend className={ui.label}>对应资料</legend>{row.sourceRefs.length ? null : <p className="text-xs text-warn">{snapshot.materials.some(material => material.available) ? "勾选对应资料，否则这项会被标为受阻。" : "暂时没有可勾选的资料，这项会被标为受阻；资料解析完成后再来勾选。"}</p>}{snapshot.materials.map(material => { const key = pageInputKey(row.id, material.sourceId, material.sourceVersion); const selected = row.sourceRefs.some(ref => ref.sourceId === material.sourceId && ref.sourceVersion === material.sourceVersion); const lockedChunk = sourceHasChunk(row, material.sourceId, material.sourceVersion); return <div key={key} className="space-y-1"><label className="flex gap-2 text-sm"><input type="checkbox" disabled={!material.available} checked={selected} onChange={event => { if (!event.target.checked) { setPageInputs(current => ({ ...current, [key]: "" })); setPageTouched(current => ({ ...current, [key]: false })); } update(row.id, { sourceRefs: event.target.checked ? (selected ? row.sourceRefs : [...row.sourceRefs, { sourceId: material.sourceId, sourceVersion: material.sourceVersion }]) : row.sourceRefs.filter(ref => ref.sourceId !== material.sourceId || ref.sourceVersion !== material.sourceVersion) }); }} />{material.title}{!material.available ? "（不可用）" : ""}</label>{selected && lockedChunk ? <p className="ml-6 text-xs text-text-3">已确认片段，保留原范围</p> : selected && material.available ? <label className="ml-6 block space-y-1"><span className="text-xs text-text-3">物理页（留空为整份）</span><input aria-label={`${material.title}物理页`} className={ui.input} inputMode="numeric" value={pageInputs[key] ?? ""} onChange={event => { const value = event.target.value; setPageInputs(current => ({ ...current, [key]: value })); setPageTouched(current => ({ ...current, [key]: true })); update(row.id, applyPageInput(row, material.sourceId, material.sourceVersion, value)); }} />{pageTouched[key] && parsePhysicalPages(pageInputs[key] ?? "") === null ? <span className="text-xs text-danger">请输入逗号分隔的正整数，例如 3,4,5。</span> : null}</label> : null}</div>; })}</fieldset>
        <button type="button" className={ui.quiet} onClick={() => { setSpanChoices(current => { const next = { ...current }; delete next[row.id]; return next; }); setEditing(rows => rows?.filter(item => item.id !== row.id).map(item => ({ ...item, prerequisiteIds: item.prerequisiteIds.filter(id => id !== row.id) })) ?? null); }}>从本次范围移除</button>
      </details>)}<div className="flex flex-wrap gap-2"><button type="button" className={ui.quiet} onClick={() => { const id = safeRandomUUID(); setEditing(rows => [...(rows ?? []), { id, stableSkillId: safeRandomUUID(), knowledgeNodeId: null, requirementKey: `requirement:${id}`, title: "", position: rows?.length ?? 0, mandatory: true, goalIds: goalId ? [goalId] : [], prerequisiteIds: [], sourceRefs: [], verification: { kind: "unavailable", status: "missing", exerciseKeys: [], rubric: null, missingReasons: ["尚未提供验证题目或评分标准"] }, origin: "confirmed" }]); }}>添加课程要求</button><button type="button" className={ui.secondary} onClick={confirm}>确认这份全课范围</button><button type="button" className={ui.quiet} onClick={() => { setEditing(null); setSpanChoices({}); }}>取消编辑</button></div></fieldset>}
      <details className="border-t border-line pt-3"><summary className="cursor-pointer text-sm text-text-2">全部课程资料 · {snapshot.materials.length}</summary><ul className="mt-3 space-y-2 text-sm">{snapshot.materials.map(material => <li className="flex flex-wrap justify-between gap-2" key={`${material.sourceId}:${material.sourceVersion}`}><span>{material.title}</span><span className="text-xs text-text-3">{material.available ? "可用" : "不可用，请补齐或替换"}</span></li>)}</ul></details>
    </> : null}
    {pending ? <div role="status" className="space-y-2"><p className="text-sm text-warn">安排结果尚未确认，刚才的选择已保留。</p><button className={ui.secondary} type="button" disabled={busy || archived} onClick={() => void execute(pending)}>重新确认这次安排</button>{storageWarning ? <p className="text-xs text-warn">恢复信息无法保存，请保留本页；刷新后无法保证找回这次安排。</p> : null}</div> : null}
    {result?.kind === "choice" ? <div className="space-y-2"><p className="text-sm text-text-2" role="status">{result.message}</p><a className={ui.secondary} href={conversationObjectHref(result.href, originalConversationId)}>处理这项选择</a></div> : null}{conflictNotice ? <p role="status" className="text-xs text-text-2">{conflictNotice}</p> : null}{error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
    <CourseSharedSkillControl courseId={courseId} disabled={locked} onChanged={() => { setReload(value => value + 1); onChanged?.(); }}/>
    <button className={ui.quiet} type="button" disabled={busy || loading || Boolean(pending)} onClick={() => setReload(value => value + 1)}>重新读取课程路线</button>
  </section>;
}
