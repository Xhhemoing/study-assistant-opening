"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";

const inputClass =
  "min-h-11 min-w-0 rounded-md border border-line bg-studio-float px-3 text-xs text-text focus-visible:outline focus-visible:outline-2";
const actionClass =
  "min-h-11 rounded-md border border-line bg-studio-float px-3 text-xs text-text disabled:opacity-50 focus-visible:outline focus-visible:outline-2";

export type ProgressiveParseBannerProps = {
  readyCount: number;
  totalCount: number;
  currentStageZh: string;
};

export function ProgressiveParseBanner({
  readyCount,
  totalCount,
  currentStageZh,
}: ProgressiveParseBannerProps) {
  const known = Number.isSafeInteger(totalCount) && totalCount > 0;
  const ready = Number.isSafeInteger(readyCount)
    ? Math.max(0, known ? Math.min(readyCount, totalCount) : readyCount)
    : 0;
  const label = currentStageZh.trim() || "正在准备解析";
  return (
    <section
      className="relative flex min-h-[34px] items-center border-y border-line-hair bg-studio-float px-3 py-1 text-xs text-warn"
      aria-label="资料解析分诊带"
    >
      <p role="status" className="tabular-nums">
        {label} · {known ? `已就绪 ${ready} / ${totalCount} 节（可先行研读）` : `已就绪 ${ready} 节，后台统计总量中`}
      </p>
      <div
        role="progressbar"
        aria-label="资料解析进度"
        aria-valuenow={known ? ready : undefined}
        aria-valuemin={known ? 0 : undefined}
        aria-valuemax={known ? totalCount : undefined}
        className="absolute inset-x-0 bottom-0 h-px overflow-hidden bg-studio-well"
      >
        {known ? (
          <div
            aria-hidden="true"
            className="h-full origin-left bg-current motion-safe:transition-transform"
            style={{ transform: `scaleX(${ready / totalCount})` }}
          />
        ) : null}
      </div>
    </section>
  );
}

export type VerifierChoice = Readonly<{ id: string; label: string }>;

export type ConceptualDualLockEvidence = Readonly<{
  questionId: string;
  premiseIds: readonly string[];
  counterexampleId: string;
}>;

export type DisciplineVerifierSlotProps =
  | { slot: "cs408_vm" }
  | {
      slot: "conceptual_rubric";
      questionId: string;
      premises: readonly VerifierChoice[];
      counterexamples: readonly VerifierChoice[];
      busy?: boolean;
      onSubmit: (value: ConceptualDualLockEvidence) => void | Promise<unknown>;
    }
  | {
      slot: "math_multivariable";
      titleZh: string;
      conditions: readonly string[];
      children?: ReactNode;
    };

function Cs408BitfieldRuler() {
  const id = useId();
  const [raw, setRaw] = useState("");
  const [twoLevel, setTwoLevel] = useState(false);
  const value = raw.trim();
  const parsed = /^(?:0[xX][0-9a-fA-F]{1,8}|[0-9]{1,10})$/.test(value) ? Number(value) : null;
  const addr = parsed !== null && Number.isInteger(parsed) && parsed >= 0 && parsed <= 0xffff_ffff ? parsed : null;
  const bad = value !== "" && addr === null;
  const toHex = (v: number) => `0x${v.toString(16).toUpperCase()}`;
  const slices =
    addr === null
      ? []
      : twoLevel
        ? ([
            ["PDX", toHex(Math.floor(addr / 2 ** 22))],
            ["PTX", toHex(Math.floor(addr / 2 ** 12) % 1024)],
            ["Offset", toHex(addr % 4096)],
          ] as const)
        : ([
            ["VPN", toHex(Math.floor(addr / 4096))],
            ["Offset", toHex(addr % 4096)],
          ] as const);

  return (
    <section aria-label="408 虚拟地址位域切分尺" className="space-y-2 rounded-md border border-line-hair bg-studio-well p-3 text-xs text-text">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="font-medium">练习逻辑地址</label>
        <input
          id={id}
          className={inputClass}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          maxLength={12}
          placeholder="如 0xCAFEBABE"
          aria-invalid={bad || undefined}
          aria-describedby={`${id}-help`}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className={actionClass}
          aria-pressed={twoLevel}
          onClick={() => setTwoLevel((v) => !v)}
        >
          两级页表 10-10-12
        </button>
      </div>
      <p id={`${id}-help`} className="text-muted">
        {bad ? "请输入合法的无符号 32 位十进制或 0x 十六进制地址。" : "仅辅助切分你输入的练习地址位域，不直接给出页框号或目标物理地址。"}
      </p>
      <div
        aria-hidden="true"
        className={`grid min-w-0 font-mono text-[11px] tabular-nums ${twoLevel ? "grid-cols-[10fr_10fr_12fr]" : "grid-cols-[20fr_12fr]"}`}
      >
        {(twoLevel ? ["31..22 (PDX)", "21..12 (PTX)", "11..0 (Offset)"] : ["31..12 (VPN)", "11..0 (Offset)"]).map((range, i) => (
          <span
            key={range}
            className={i % 2 === 1 ? "bg-studio-float p-1 text-center" : "border-b border-line p-1 text-center"}
          >
            {range}
          </span>
        ))}
      </div>
      <output className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums" aria-label="位域结果" aria-live="polite">
        {slices.map(([name, v]) => (
          <span key={name}>
            {name}: {v}
          </span>
        ))}
      </output>
    </section>
  );
}

function ConceptualDualLockSlot(props: Extract<DisciplineVerifierSlotProps, { slot: "conceptual_rubric" }>) {
  const id = useId();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [counter, setCounter] = useState("");
  const [localPending, setLocalPending] = useState(false);
  const inFlightRef = useRef(false);
  const isBusy = Boolean(props.busy) || localPending;
  const chosenPremises = props.premises.filter((c) => selected.includes(c.id)).map((c) => c.id);
  const ready = chosenPremises.length > 0 && props.counterexamples.some((c) => c.id === counter);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || isBusy || inFlightRef.current) return;
    inFlightRef.current = true;
    setLocalPending(true);
    try {
      await props.onSubmit({
        questionId: props.questionId,
        premiseIds: chosenPremises,
        counterexampleId: counter,
      });
    } finally {
      inFlightRef.current = false;
      setLocalPending(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-busy={isBusy || undefined}
      className="space-y-2 rounded-md border border-line-hair bg-studio-well p-3 text-xs text-text"
    >
      <fieldset disabled={isBusy} className="flex flex-wrap gap-x-3">
        <legend className="mb-1 font-medium">第一锁：勾选成立所需的因果前提</legend>
        {props.premises.map((c) => (
          <label key={c.id} className="inline-flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={selected.includes(c.id)}
              onChange={(e) => {
                const on = e.target.checked;
                setSelected((xs) => (on ? [...xs, c.id] : xs.filter((x) => x !== c.id)));
              }}
            />
            <span>{c.label}</span>
          </label>
        ))}
      </fieldset>
      <label className="block font-medium" htmlFor={id}>
        第二锁：定位可证伪伪命题的最小反例
      </label>
      <select
        id={id}
        className={inputClass}
        value={counter}
        disabled={isBusy}
        onChange={(e) => setCounter(e.target.value)}
      >
        <option value="">请选择反例</option>
        {props.counterexamples.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <p id={`${id}-state`} role="status" className="text-muted">
        {ready ? "双锁证据已齐备，可提交服务端核验。" : "须同时完成因果前提与反例定位两把锁才可提交。"}
      </p>
      <button type="submit" className={actionClass} disabled={!ready || isBusy} aria-describedby={`${id}-state`}>
        提交双锁证据
      </button>
    </form>
  );
}

export function DisciplineVerifierSlot(props: DisciplineVerifierSlotProps) {
  if (props.slot === "cs408_vm") return <Cs408BitfieldRuler />;
  if (props.slot === "conceptual_rubric") return <ConceptualDualLockSlot key={props.questionId} {...props} />;
  return (
    <section aria-label={props.titleZh} className="space-y-2 rounded-md border border-line-hair bg-studio-well p-3 text-xs text-text">
      <h3 className="font-serif text-[16px] font-medium">{props.titleZh}</h3>
      <ul className="list-disc space-y-1 pl-5">
        {props.conditions.map((c, idx) => (
          <li key={idx}>{c}</li>
        ))}
      </ul>
      {props.children}
    </section>
  );
}
