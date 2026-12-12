"use client";

/**
 * Universal StudyTemplateShell (Microkernel Host — Zero Course / Subject Hardcoding)
 *
 * - Owns ONLY the cross-modality SessionDraftBus, 3-state security boundary ("open" | "locked" | "sealed"),
 *   epistemic seal summary (E2 solid vs E1 hollow), and surface/instrument lifecycle AbortSignals.
 * - Knows NOTHING about Math1, CS408, Law, or specific workspace components: any discipline or stage
 *   (deep_atelier, sprint_exam, single_shot_or, commute_recall, etc.) plugs in via `surfaces`,
 *   `instruments`, and `publicInputs`.
 */

import {
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  type ComponentType,
} from "react";
import {
  createDraftBus,
  reduceDraftBus,
  type DraftScopeKey,
  type DraftSaveCommand,
  type DraftSaveReceipt,
  type KernelJson,
  type SemanticFocusAnchor,
  type SessionDraftBusState,
  type StructuredDraft,
  type StudyBoundary,
} from "@aistudy/domain";

export type StudyDraftBusHandle = Readonly<{
  state: SessionDraftBusState;
  edit: (draft: StructuredDraft) => void;
  focus: (anchor: SemanticFocusAnchor | null) => void;
}>;

export type OpenSurfaceContext = Readonly<{
  bus: StudyDraftBusHandle;
  scope: string;
  signal: AbortSignal;
}>;

export type StudySurfaceSlot = Readonly<{
  id: string;
  labelZh: string;
  View: ComponentType<OpenSurfaceContext>;
  instrumentIds?: readonly string[];
}>;

export type StudyInstrumentSlot = Readonly<{
  id: string;
  View: ComponentType<OpenSurfaceContext>;
}>;

export type SealedPublicInputContext = Readonly<{
  bus: StudyDraftBusHandle;
  itemId: string;
  prompt: KernelJson;
  pending: boolean;
  lockedDone: boolean;
  feedbackZh: string;
  submit: () => Promise<void>;
}>;

export type DraftSaveOutcome =
  | Readonly<{ kind: "saved"; receipt: DraftSaveReceipt }>
  | Readonly<{ kind: "conflict" }>;

export type SealedSubmitCommand = Readonly<{
  key: DraftScopeKey;
  itemId: string;
  mutationId: string;
  draft: StructuredDraft;
}>;

export type SealedSubmitOutcome = Readonly<{
  kind: "committed" | "retry_same" | "rejected";
  messageZh: string;
}>;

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
          x="2.5"
          y="2.5"
          width="11"
          height="11"
          rx="1.5"
          fill={filled ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.5"
        />
      </svg>
      <span>{filled ? "E2 独立实印" : "E1 受助空印"}</span>
      <strong className="font-mono">{count}</strong>
    </span>
  );
}

function OpenSurfaceMount({
  surface,
  bus,
  scope,
  instruments,
}: {
  surface: StudySurfaceSlot;
  bus: StudyDraftBusHandle;
  scope: string;
  instruments?: ReadonlyMap<string, StudyInstrumentSlot>;
}) {
  const [signal, setSignal] = useState<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setSignal(controller.signal);
    return () => controller.abort();
  }, []);

  if (!signal || signal.aborted) return null;
  const ctx: OpenSurfaceContext = { bus, scope, signal };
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
  const [submitMsgZh, setSubmitMsgZh] = useState("");
  const [pendingSubmit, setPendingSubmit] = useState(false);
  const [committedDone, setCommittedDone] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mountedRef = useRef(false);
  const lockedCmdRef = useRef<SealedSubmitCommand | null>(null);
  const inFlightSubmitRef = useRef(false);
  const sentSaveTagRef = useRef<string | null>(null);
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
    };
  }, []);

  useEffect(() => {
    if (props.boundary.kind !== "open") {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [props.boundary.kind]);

  useEffect(() => {
    const p = busState.pending;
    if (!p || !props.onSaveDraft) return;
    const tag = `${p.mutationId}:${retryTick}`;
    if (sentSaveTagRef.current === tag) return;
    sentSaveTagRef.current = tag;
    void props.onSaveDraft(p).then(
      (res) => {
        if (!mountedRef.current) return;
        if (res.kind === "conflict") {
          dispatch({ kind: "conflict", key: p.key, mutationId: p.mutationId });
        } else {
          dispatch({ kind: "saved", key: p.key, receipt: res.receipt });
        }
      },
      () => {
        if (mountedRef.current) setSaveErrorZh("草稿保存未确认，再次点击将幂等重试同一修订。");
      },
    );
  }, [busState.pending, retryTick, props.onSaveDraft]);

  const bus: StudyDraftBusHandle = {
    state: busState,
    edit: (draft) => {
      if (props.boundary.kind !== "locked" && !lockedCmdRef.current && !committedDone) {
        dispatch({ kind: "edit", key, draft });
      }
    },
    focus: (anchor) => dispatch({ kind: "focus", key, focus: anchor }),
  };

  async function handleSubmitSealed() {
    if (
      props.boundary.kind !== "sealed"
      || !props.onSubmitSealed
      || inFlightSubmitRef.current
      || committedDone
    ) {
      return;
    }
    if (busState.pending || busState.conflict) {
      setSubmitMsgZh("请先确认或解决未决草稿保存后再交卷。");
      return;
    }
    inFlightSubmitRef.current = true;
    setPendingSubmit(true);
    const cmd =
      lockedCmdRef.current
      ?? {
        key,
        itemId: props.boundary.itemId,
        mutationId: nextMutationId("seal"),
        draft: busState.draft,
      };
    lockedCmdRef.current = cmd;
    try {
      const res = await props.onSubmitSealed(cmd);
      if (!mountedRef.current) return;
      setSubmitMsgZh(res.messageZh);
      if (res.kind === "committed") setCommittedDone(true);
      else if (res.kind === "rejected") lockedCmdRef.current = null;
    } catch {
      if (mountedRef.current) setSubmitMsgZh("网络未确认回执，再次提交将按同一锁定答案幂等重放。");
    } finally {
      inFlightSubmitRef.current = false;
      if (mountedRef.current) setPendingSubmit(false);
    }
  }

  const activeSurface =
    props.surfaces.find((s) => s.id === activeSurfaceId) ?? props.surfaces[0] ?? null;

  return (
    <div className="min-h-screen bg-studio-paper text-text">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-float px-4 py-2 text-xs">
        {props.boundary.kind === "open" && props.surfaces.length > 0 ? (
          <div role="group" aria-label="学习模态切换" className="flex flex-wrap gap-1.5">
            {props.surfaces.map((surf) => {
              const isCur = activeSurface?.id === surf.id;
              return (
                <button
                  key={surf.id}
                  type="button"
                  aria-pressed={isCur}
                  aria-controls={stageId}
                  className={`${btnClass} ${isCur ? "bg-studio-well font-semibold" : ""}`}
                  onClick={() => {
                    if (!isCur) {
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

        <div className="flex flex-wrap items-center gap-3" aria-label="同源掌握度账本">
          {props.onSaveDraft && props.boundary.kind !== "locked" ? (
            <button
              type="button"
              className={btnClass}
              disabled={busState.conflict || (!saveErrorZh && (Boolean(busState.pending) || busState.editSeq === busState.savedSeq))}
              onClick={() => {
                setSaveErrorZh("");
                if (busState.pending) setRetryTick((x) => x + 1);
                else dispatch({ kind: "queue_save", key, mutationId: nextMutationId("save") });
              }}
            >
              {busState.pending ? "保存确认中…" : "保存草稿"}
            </button>
          ) : null}
          <EpistemicSealBadge filled count={props.mastery.e2} />
          <EpistemicSealBadge filled={false} count={props.mastery.e1} />
        </div>
      </header>

      {busState.conflict || saveErrorZh ? (
        <p role="status" className="border-b border-line-hair bg-studio-well px-4 py-1.5 text-xs text-warn">
          {busState.conflict ? "检测到另一端已保存新修订；当前草稿已安全保留在本地，未覆盖远端。" : saveErrorZh}
        </p>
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
                  bus={bus}
                  itemId={props.boundary.itemId}
                  prompt={props.boundary.prompt}
                  pending={pendingSubmit}
                  lockedDone={committedDone}
                  feedbackZh={submitMsgZh}
                  submit={handleSubmitSealed}
                />
              ) : (
                <p role="status" className="text-xs text-warn">
                  未挂载对应题型的受审闭卷输入适配器或提交通道，闭卷保护持续锁定。
                </p>
              );
            })() : (
              <p role="status" className="text-xs text-warn">
                {props.boundary.reasonZh ?? "正在核验闭卷签发状态，伴学提示与开卷宿主保持物理隔离。"}
              </p>
            )}
          </section>
        ) : (
          <>
            {props.settledBannerZh ? (
              <p role="status" className="border-b border-line-hair bg-studio-float px-4 py-2 text-xs">
                {props.settledBannerZh}
              </p>
            ) : null}
            {activeSurface ? (
              <OpenSurfaceMount
                key={activeSurface.id}
                surface={activeSurface}
                bus={bus}
                scope={key.scope}
                instruments={props.instruments}
              />
            ) : (
              <p role="status" className="p-4 text-xs text-muted">
                当前学科卡带尚未注册可用学习视图。
              </p>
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
