"use client";

import {
  useEffect, useId, useMemo, useReducer, useRef, useState, type ComponentType,
} from "react";
import {
  createDraftBus, isValidSaveReceiptForPending, reduceDraftBus,
  type DraftSaveCommand, type DraftSaveReceipt, type DraftScopeKey,
  type KernelJson, type SemanticFocusAnchor, type SessionDraftBusState,
  type StructuredDraft, type StudyBoundary,
} from "@aistudy/domain";
import { INTAKE_STORAGE_ERROR, openAgentDraft } from "../assistant/agent-intake";

export type StudyDraftBusHandle = Readonly<{
  state: SessionDraftBusState;
  edit: (draft: StructuredDraft) => void;
  focus: (anchor: SemanticFocusAnchor | null) => void;
}>;
export type OpenSurfaceContext = Readonly<{ bus: StudyDraftBusHandle; scope: string; signal: AbortSignal }>;
export type StudySurfaceSlot = Readonly<{
  id: string; labelZh: string; View: ComponentType<OpenSurfaceContext>; instrumentIds?: readonly string[];
}>;
export type StudyInstrumentSlot = Readonly<{ id: string; View: ComponentType<OpenSurfaceContext> }>;
export type SealedPublicInputContext = Readonly<{
  bus: StudyDraftBusHandle; itemId: string; prompt: KernelJson;
  pending: boolean; lockedDone: boolean; feedbackZh: string; submit: () => Promise<void>;
}>;
export type DraftSaveOutcome =
  | Readonly<{ kind: "saved"; receipt: DraftSaveReceipt }>
  | Readonly<{ kind: "conflict"; latestRemoteVersion?: number }>;
export type SealedSubmitCommand = Readonly<{
  key: DraftScopeKey; itemId: string; mutationId: string; draft: StructuredDraft;
}>;
export type SealedSubmitOutcome = Readonly<{ kind: "committed" | "retry_same" | "rejected"; messageZh: string }>;

export type UniversalStudyShellProps = Readonly<{
  boundary: StudyBoundary;
  initialDraft: StructuredDraft;
  initialVersion?: number;
  preferredSurfaceId: string;
  onSurfaceChange?: (surfaceId: string) => void;
  surfaces: readonly StudySurfaceSlot[];
  instruments?: ReadonlyMap<string, StudyInstrumentSlot>;
  publicInputs?: ReadonlyMap<string, ComponentType<SealedPublicInputContext>>;
  onSaveDraft?: (cmd: DraftSaveCommand) => Promise<DraftSaveOutcome>;
  onSubmitSealed?: (cmd: SealedSubmitCommand) => Promise<SealedSubmitOutcome>;
  onLeaveSealed?: () => void;
  /** An unsent draft, available only while the exercise is open. */
  agentHandoffPrompt?: (draft: StructuredDraft, scope: string) => string;
  mastery: Readonly<{ e2: number; e1: number }>;
  settledBannerZh?: string | null;
}>;

const btnClass =
  "min-h-11 min-w-0 rounded-md border border-line bg-studio-float px-3 text-xs text-text disabled:opacity-50 focus-visible:outline focus-visible:outline-2";

function EpistemicSealBadge({ filled, count }: { filled: boolean; count: number }) {
  return (
    <span
      data-ink-owner="verified"
      data-epistemic-tier={filled ? "verified-solid" : "verified-hollow"}
      className={`inline-flex items-center gap-1.5 border-l-2 pl-2 tabular-nums ${
        filled ? "border-solid text-verified" : "border-dashed text-warn"
      }`}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        <rect
          x="2.5" y="2.5" width="11" height="11" rx="1.5"
          fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5"
        />
      </svg>
      <span>{filled ? "E2 独立实印" : "E1 受助空印"}</span>
      <strong className="font-mono">{count}</strong>
    </span>
  );
}

function OpenSurfaceMount({
  surface, surfaceGen, isCurrentGen, baseBus, scope, instruments,
}: {
  surface: StudySurfaceSlot;
  surfaceGen: number;
  isCurrentGen: (gen: number) => boolean;
  baseBus: StudyDraftBusHandle;
  scope: string;
  instruments?: ReadonlyMap<string, StudyInstrumentSlot>;
}) {
  const [signal, setSignal] = useState<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setSignal(controller.signal);
    return () => controller.abort();
  }, []);

  const guardedBus = useMemo<StudyDraftBusHandle>(
    () => ({
      state: baseBus.state,
      edit: (draft) => { if (signal && !signal.aborted && isCurrentGen(surfaceGen)) baseBus.edit(draft); },
      focus: (anchor) => { if (signal && !signal.aborted && isCurrentGen(surfaceGen)) baseBus.focus(anchor); },
    }),
    [baseBus, isCurrentGen, signal, surfaceGen],
  );

  if (!signal || signal.aborted) return null;
  const ctx: OpenSurfaceContext = { bus: guardedBus, scope, signal };
  return (
    <>
      <surface.View {...ctx} />
      {(surface.instrumentIds ?? []).map((instId) => {
        const inst = instruments?.get(instId);
        return inst ? <inst.View key={instId} {...ctx} /> : null;
      })}
    </>
  );
}

function ScopedStudyKernelHost(props: UniversalStudyShellProps) {
  const stageId = useId();
  const key: DraftScopeKey = { scope: props.boundary.scope, epoch: props.boundary.epoch };
  const [busState, dispatch] = useReducer(
    reduceDraftBus,
    null,
    () => createDraftBus(key, props.initialDraft, props.initialVersion ?? 0),
  );
  const [activeSurfaceId, setActiveSurfaceId] = useState(props.preferredSurfaceId);
  const [saveErrorZh, setSaveErrorZh] = useState("");
  const [conflictRemoteVer, setConflictRemoteVer] = useState<number | null>(null);
  const [submitMsgZh, setSubmitMsgZh] = useState("");
  const [pendingSubmit, setPendingSubmit] = useState(false);
  const [committedDone, setCommittedDone] = useState(false);
  const [lockedSubmission, setLockedSubmission] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mountedRef = useRef(false);
  const surfaceGenRef = useRef(1);
  const lockedCmdRef = useRef<SealedSubmitCommand | null>(null);
  const inFlightWriteRef = useRef<"save" | "submit" | null>(null);
  const sentMutationRef = useRef<string | null>(null);
  const seqCounterRef = useRef(0);

  const nextMutationId = (prefix: string) => {
    seqCounterRef.current += 1;
    return typeof crypto !== "undefined" && "randomUUID" in crypto
      ? `${prefix}_${crypto.randomUUID()}`
      : `${prefix}_${Date.now()}_${seqCounterRef.current}`;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      surfaceGenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (props.boundary.kind !== "open") {
      surfaceGenRef.current += 1;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [props.boundary.kind]);

  useEffect(() => {
    const p = busState.pending;
    if (!p || !props.onSaveDraft || sentMutationRef.current === p.mutationId) return;
    sentMutationRef.current = p.mutationId;
    inFlightWriteRef.current = "save";
    Promise.resolve()
      .then(() => props.onSaveDraft!(p))
      .then(
        (res) => {
          inFlightWriteRef.current = null;
          sentMutationRef.current = null;
          if (!mountedRef.current) return;
          if (res.kind === "conflict") {
            setConflictRemoteVer(res.latestRemoteVersion ?? busState.version + 1);
            dispatch({ kind: "conflict", key: p.key, mutationId: p.mutationId });
          } else if (!isValidSaveReceiptForPending(p, res.receipt)) {
            setSaveErrorZh("保存确认状态不一致，草稿仍待同步，点击可原样重试。");
            dispatch({ kind: "save_failed", key: p.key, mutationId: p.mutationId });
          } else {
            setSaveErrorZh("");
            dispatch({ kind: "saved", key: p.key, receipt: res.receipt });
          }
        },
        () => {
          inFlightWriteRef.current = null;
          sentMutationRef.current = null;
          if (mountedRef.current) {
            setSaveErrorZh("草稿保存未确认，再次点击将按原内容安全重试。");
            dispatch({ kind: "save_failed", key: p.key, mutationId: p.mutationId });
          }
        },
      );
  }, [busState.pending, busState.version, props.onSaveDraft]);

  const submissionFrozen = pendingSubmit || lockedSubmission || committedDone || lockedCmdRef.current !== null;
  const baseBus: StudyDraftBusHandle = {
    state: busState,
    edit: (draft) => { if (props.boundary.kind !== "locked" && !submissionFrozen) dispatch({ kind: "edit", key, draft }); },
    focus: (anchor) => dispatch({ kind: "focus", key, focus: anchor }),
  };

  async function handleSubmitSealed() {
    if (props.boundary.kind !== "sealed" || !props.onSubmitSealed || inFlightWriteRef.current !== null || committedDone) return;
    if (busState.pending || busState.conflict) {
      setSubmitMsgZh("请先完成或解决未决的草稿保存后再交卷。");
      return;
    }
    inFlightWriteRef.current = "submit";
    setPendingSubmit(true);
    setLockedSubmission(true);
    const cmd = lockedCmdRef.current ?? {
      key, itemId: props.boundary.itemId, mutationId: nextMutationId("seal"), draft: busState.draft,
    };
    lockedCmdRef.current = cmd;
    try {
      const res = await props.onSubmitSealed(cmd);
      if (!mountedRef.current) return;
      setSubmitMsgZh(res.messageZh);
      if (res.kind === "committed") setCommittedDone(true);
      else if (res.kind === "rejected") {
        lockedCmdRef.current = null;
        setLockedSubmission(false);
      }
    } catch {
      if (mountedRef.current) setSubmitMsgZh("网络未确认提交结果，再次提交将按原锁定答案安全重试。");
    } finally {
      inFlightWriteRef.current = null;
      if (mountedRef.current) setPendingSubmit(false);
    }
  }

  const activeSurface = props.surfaces.find((s) => s.id === activeSurfaceId) ?? props.surfaces[0] ?? null;
  const saveDisabled =
    submissionFrozen || inFlightWriteRef.current !== null || busState.conflict || Boolean(busState.pending) || busState.editSeq === busState.savedSeq;

  return (
    <div className="min-h-screen bg-studio-paper text-text">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-float px-4 py-2 text-xs">
        {props.boundary.kind === "open" && props.surfaces.length > 0 ? (
          <div role="group" aria-label="学习模态切换" className="flex flex-wrap gap-1.5">
            {props.surfaces.map((surf) => {
              const isCur = activeSurface?.id === surf.id;
              return (
                <button
                  key={surf.id} type="button" aria-pressed={isCur} aria-controls={stageId}
                  className={`${btnClass} ${isCur ? "bg-studio-well font-semibold" : ""}`}
                  onClick={() => {
                    if (!isCur) {
                      surfaceGenRef.current += 1;
                      setActiveSurfaceId(surf.id);
                      props.onSurfaceChange?.(surf.id);
                    }
                  }}
                >
                  {surf.labelZh}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="font-medium text-warn">闭卷断路器已激活 · 伴学与外部工具已物理卸载</span>
        )}
        <div className="flex flex-wrap items-center gap-3" aria-label="同源掌握度记录">
          {props.onSaveDraft && props.boundary.kind !== "locked" ? (
            <button
              type="button" className={btnClass} disabled={saveDisabled}
              onClick={() => {
                if (inFlightWriteRef.current !== null || submissionFrozen) return;
                setSaveErrorZh("");
                dispatch({ kind: "queue_save", key, mutationId: nextMutationId("save") });
              }}
            >
              {busState.pending ? "保存确认中…" : busState.lastFailedCommand ? "重试保存草稿" : "保存草稿"}
            </button>
          ) : null}
          {props.boundary.kind === "open" && props.agentHandoffPrompt ? (
            <button type="button" className={btnClass} onClick={() => {
              if (!openAgentDraft({ text: props.agentHandoffPrompt!(busState.draft, key.scope) })) setSaveErrorZh(INTAKE_STORAGE_ERROR);
            }}>带草稿去资料助手</button>
          ) : null}
          <EpistemicSealBadge filled count={props.mastery.e2} />
          <EpistemicSealBadge filled={false} count={props.mastery.e1} />
        </div>
      </header>

      {busState.conflict || saveErrorZh ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-well px-4 py-1.5 text-xs text-warn">
          <span>{busState.conflict ? "检测到另一会话已提交新修订；当前内存草稿未覆盖远端。" : saveErrorZh}</span>
          {busState.conflict ? (
            <button
              type="button" className={btnClass}
              onClick={() => {
                dispatch({ kind: "resolve_conflict", key, remoteVersion: conflictRemoteVer ?? busState.version + 1 });
                setConflictRemoteVer(null);
              }}
            >
              基于最新进度保留当前草稿继续
            </button>
          ) : null}
        </div>
      ) : null}

      <div id={stageId}>
        {props.boundary.kind !== "open" ? (
          <section aria-labelledby={`${stageId}-sealed-title`} className="mx-auto max-w-[64ch] space-y-3 px-4 py-5 text-sm">
            <h2 ref={headingRef} tabIndex={-1} id={`${stageId}-sealed-title`} className="font-serif text-[18px] font-medium">
              48 小时结构变式闭卷认证
            </h2>
            {props.boundary.kind === "sealed" ? (() => {
              const PublicInput = props.publicInputs?.get(props.boundary.inputSchemaKey);
              return PublicInput && props.onSubmitSealed ? (
                <PublicInput
                  bus={baseBus} itemId={props.boundary.itemId} prompt={props.boundary.prompt}
                  pending={pendingSubmit} lockedDone={committedDone} feedbackZh={submitMsgZh} submit={handleSubmitSealed}
                />
              ) : (
                <p role="status" className="text-xs text-warn">未挂载对应题型的受审闭卷输入适配器或提交通道，闭卷保护持续锁定。</p>
              );
            })() : (
              <p role="status" className="text-xs text-warn">
                {props.boundary.reasonZh ?? "正在确认闭卷状态，伴学提示与开卷练习保持隔离。"}
              </p>
            )}
            {props.boundary.kind === "sealed" && props.onLeaveSealed && !submissionFrozen ? (
              <button type="button" className={btnClass} onClick={props.onLeaveSealed}>退出复测，暂不交卷</button>
            ) : null}
          </section>
        ) : (
          <>
            {props.settledBannerZh ? (
              <p role="status" className="border-b border-line-hair bg-studio-float px-4 py-2 text-xs">{props.settledBannerZh}</p>
            ) : null}
            {activeSurface ? (
              <OpenSurfaceMount
                key={`${activeSurface.id}:${surfaceGenRef.current}`}
                surface={activeSurface} surfaceGen={surfaceGenRef.current}
                isCurrentGen={(g) => g === surfaceGenRef.current}
                baseBus={baseBus} scope={key.scope} instruments={props.instruments}
              />
            ) : (
              <p role="status" className="p-4 text-xs text-muted">当前学科卡带尚未注册可用学习视图。</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function StudyTemplateShell(props: UniversalStudyShellProps) {
  const b = props.boundary;
  const scopeInstanceKey = `${b.scope}:${b.epoch}:${b.kind}:${b.kind === "sealed" ? b.itemId : ""}`;
  return <ScopedStudyKernelHost key={scopeInstanceKey} {...props} />;
}
