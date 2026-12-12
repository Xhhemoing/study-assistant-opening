"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import type { projectUnifiedBlindTransferSlot } from "@aistudy/domain";
import { Math1SprintWorkspace } from "./math1/math1-sprint-workspace";
import { PracticeWorkbenchHost } from "./practice-workbench-host";

type BlindSlotView = ReturnType<typeof projectUnifiedBlindTransferSlot>;
type PublicBlindProblem = NonNullable<BlindSlotView["publicProblem"]>;
type DeepHostProps = ComponentProps<typeof PracticeWorkbenchHost>;
type SprintHostProps = Pick<ComponentProps<typeof Math1SprintWorkspace>, "initialCurriculum" | "liveModelReady">;

export type StudyTemplateMode = BlindSlotView["activeTemplate"];
export type BlindSubmissionAnswer =
  | string
  | readonly string[]
  | { semValue: number; blockedIds: string[]; completedIds: string[] };

export type BlindSubmitReceipt = {
  kind: "accepted" | "retry_same" | "rejected";
  messageZh: string;
};

export type StudyTemplateShellProps = {
  mode: StudyTemplateMode;
  onModeChange: (mode: StudyTemplateMode) => void;
  deepAtelier: DeepHostProps;
  sprintExam: SprintHostProps;
  mastery: Readonly<{ e2: number; e1: number }>;
  blind: Pick<BlindSlotView, "phase" | "publicProblem" | "settledMark">;
  renderMath: (latex: string) => ReactNode;
  onSubmitBlind: (input: Readonly<{ itemId: string; answer: BlindSubmissionAnswer }>) => Promise<BlindSubmitReceipt>;
};

const controlClass =
  "min-h-11 min-w-0 rounded-md border border-line bg-studio-float px-3 text-xs text-text focus-visible:outline focus-visible:outline-2";
const btnClass = `${controlClass} disabled:opacity-50`;
const MODE_TABS = [
  ["deep_atelier", "深学活书台"],
  ["sprint_exam", "考前冲刺台"],
] as const;

const MARK_LABELS_ZH: Readonly<Record<NonNullable<BlindSlotView["settledMark"]>, string>> = {
  E2: "48h 跨日结构变式独立通过 · 已晋升实心竹绿印",
  independent_current: "当次独立作答正确 · 待 48h 变式盲测晋升",
  assisted_current: "当次受助完成 · 已记空心印（不计独立迁移）",
  retry: "推导存在错步 · 请对照错因订正",
  unverified: "作答格式或状态待核实",
};

function EpistemicSealSummary({ filled, count }: { filled: boolean; count: number }) {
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

function ClosedBookBlindPanel({
  problem,
  renderMath,
  onSubmit,
}: {
  problem: PublicBlindProblem;
  renderMath: StudyTemplateShellProps["renderMath"];
  onSubmit: StudyTemplateShellProps["onSubmitBlind"];
}) {
  const id = useId();
  const spec = problem.inputSpec;
  const [text, setText] = useState("");
  const [ops, setOps] = useState<string[]>([]);
  const [sem, setSem] = useState("");
  const [blocked, setBlocked] = useState("");
  const [completed, setCompleted] = useState("");
  const [pending, setPending] = useState(false);
  const [frozenAnswer, setFrozenAnswer] = useState<BlindSubmissionAnswer | null>(null);
  const [done, setDone] = useState(false);
  const [feedback, setFeedback] = useState("");
  const inFlightRef = useRef(false);

  const parseList = (s: string) => s.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
  const draftAnswer: BlindSubmissionAnswer | null =
    spec.kind === "statement_seq"
      ? ops.length > 0
        ? ops
        : null
      : spec.kind === "pv_state"
        ? /^\d{1,9}$/.test(sem.trim())
          ? { semValue: Number(sem), blockedIds: parseList(blocked), completedIds: parseList(completed) }
          : null
        : text.trim() || null;

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = frozenAnswer ?? draftAnswer;
    if (inFlightRef.current || done || payload === null) return;
    inFlightRef.current = true;
    setPending(true);
    setFrozenAnswer(payload);
    try {
      const receipt = await onSubmit({ itemId: problem.itemId, answer: payload });
      setFeedback(receipt.messageZh);
      if (receipt.kind === "accepted") setDone(true);
      if (receipt.kind === "rejected") setFrozenAnswer(null);
    } catch {
      setFeedback("网络未返回交卷回执；可按原锁定答案幂等重试，不会重抽新题。");
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSend} aria-busy={pending || undefined} className="space-y-3">
      <div className="space-y-2">
        {problem.promptBlocks.map((block, idx) =>
          block.kind === "math" ? (
            <div key={idx}>{renderMath(block.latex)}</div>
          ) : block.kind === "text" ? (
            <p key={idx}>{block.text}</p>
          ) : (
            <div key={idx} className="max-w-full overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <caption className="sr-only">盲测题面数据表</caption>
                <thead>
                  <tr className="border-b border-line">
                    {block.headers.map((cell, j) => (
                      <th key={j} scope="col" className="p-1.5 font-medium">
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, j) => (
                    <tr key={j} className="border-b border-line-hair">
                      {row.map((cell, k) => (
                        <td key={k} className="p-1.5 font-mono">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        )}
      </div>

      <fieldset disabled={pending || frozenAnswer !== null || done} className="space-y-2">
        <legend className="mb-1 text-xs font-medium">闭卷独立作答</legend>
        {spec.kind === "statement_seq" ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {spec.allowedOps.map((op) => (
                <button
                  key={op}
                  type="button"
                  className={btnClass}
                  disabled={ops.length >= 32}
                  onClick={() => setOps((prev) => (prev.length < 32 ? [...prev, op] : prev))}
                >
                  {op}
                </button>
              ))}
            </div>
            <ol aria-label="已选指针操作序列" className="list-decimal pl-5 font-mono text-xs">
              {ops.map((op, idx) => (
                <li key={idx}>{op}</li>
              ))}
            </ol>
            <button
              type="button"
              className={btnClass}
              disabled={ops.length === 0}
              onClick={() => setOps((prev) => prev.slice(0, -1))}
            >
              撤销最后一步
            </button>
          </>
        ) : spec.kind === "pv_state" ? (
          <div className="grid gap-2">
            <label className="block text-xs">
              信号量终值 S
              <input className={`${controlClass} mt-1 block w-full`} value={sem} inputMode="numeric" maxLength={9} onChange={(e) => setSem(e.target.value)} />
            </label>
            <label className="block text-xs">
              阻塞队列进程（按 FIFO 逗号分隔）
              <input className={`${controlClass} mt-1 block w-full`} value={blocked} maxLength={128} onChange={(e) => setBlocked(e.target.value)} />
            </label>
            {spec.fields.includes("completedIds") ? (
              <label className="block text-xs">
                已完成进程（逗号分隔）
                <input className={`${controlClass} mt-1 block w-full`} value={completed} maxLength={128} onChange={(e) => setCompleted(e.target.value)} />
              </label>
            ) : null}
          </div>
        ) : (
          <>
            <label htmlFor={id} className="block text-xs font-medium">
              最终答案
            </label>
            <input
              id={id}
              aria-describedby={`${id}-fmt`}
              className={`${controlClass} block w-full font-mono tabular-nums`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={160}
              autoComplete="off"
              spellCheck={false}
            />
            <p id={`${id}-fmt`} className="text-xs text-muted">
              {spec.placeholder}
              {spec.kind === "rational_or_tag" && spec.allowedTags.length > 0 ? `（可用标签：${spec.allowedTags.join("、")}）` : ""}
            </p>
          </>
        )}
      </fieldset>

      <button type="submit" className={btnClass} disabled={pending || done || (frozenAnswer ?? draftAnswer) === null}>
        {pending ? "正在核验回执…" : done ? "已提交闭卷答案" : frozenAnswer !== null ? "按原锁定答案重试" : "提交闭卷独立答案"}
      </button>
      <p role="status" className="text-xs">
        {feedback}
      </p>
    </form>
  );
}

export function StudyTemplateShell(props: StudyTemplateShellProps) {
  const stageId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const sealedActive = props.blind.phase === "closed_book_active";
  const currentItemId = props.blind.publicProblem?.itemId;

  useEffect(() => {
    if (sealedActive) titleRef.current?.focus({ preventScroll: true });
  }, [sealedActive, currentItemId]);

  return (
    <div className="min-h-screen bg-studio-paper text-text">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-float px-4 py-2 text-xs">
        <div role="group" aria-label="学习母模板切换" className="flex flex-wrap gap-1.5">
          {MODE_TABS.map(([modeKey, label]) => (
            <button
              key={modeKey}
              type="button"
              aria-pressed={props.mode === modeKey}
              aria-controls={stageId}
              className={`${btnClass} ${props.mode === modeKey ? "bg-studio-well font-semibold" : ""}`}
              onClick={() => {
                if (props.mode !== modeKey) props.onModeChange(modeKey);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div aria-label="同源掌握度账本" className="flex flex-wrap items-center gap-3">
          <EpistemicSealSummary filled count={props.mastery.e2} />
          <EpistemicSealSummary filled={false} count={props.mastery.e1} />
        </div>
      </header>

      <div id={stageId}>
        {sealedActive ? (
          <section
            aria-labelledby={`${stageId}-blind-heading`}
            className={`mx-auto max-w-[64ch] space-y-3 px-4 py-5 text-sm ${
              props.mode === "deep_atelier" ? "bg-studio-float" : "bg-studio-paper"
            }`}
          >
            <h2 ref={titleRef} tabIndex={-1} id={`${stageId}-blind-heading`} className="font-serif text-[18px] font-medium">
              48 小时结构变式闭卷认证
            </h2>
            <p className="text-xs text-muted">
              闭卷认证期间已物理卸载伴学提示与例题抽屉；在深学与冲刺视图间切换不会更换已签发题或丢失当前草稿。
            </p>
            {props.blind.publicProblem ? (
              <ClosedBookBlindPanel
                key={props.blind.publicProblem.itemId}
                problem={props.blind.publicProblem}
                renderMath={props.renderMath}
                onSubmit={props.onSubmitBlind}
              />
            ) : (
              <p role="status" className="text-xs text-warn">
                正在同步已签发闭卷题面，闭卷防剧透保护保持生效。
              </p>
            )}
          </section>
        ) : (
          <>
            {props.blind.phase === "settled" && props.blind.settledMark ? (
              <p role="status" className="border-b border-line-hair bg-studio-float px-4 py-2 text-xs">
                {MARK_LABELS_ZH[props.blind.settledMark]}
              </p>
            ) : null}
            {props.mode === "deep_atelier" ? (
              <PracticeWorkbenchHost {...props.deepAtelier} />
            ) : (
              <Math1SprintWorkspace {...props.sprintExam} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
