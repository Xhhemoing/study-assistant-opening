"use client";

import { useState } from "react";

export type Trace408PageOutcome = "mapped" | "unmapped" | "walk" | "hit" | "fault";

export type Trace408RowDef = Readonly<{
  stepNumber: number;
  label: string;
  paDisplay: string;
  options: readonly Trace408PageOutcome[];
}>;

export type Trace408RowVerdict = Readonly<{
  stepNumber: number;
  state: "valid" | "first-error" | "dependent" | "unknown";
  label: string;
}>;

export type TraceTable408Props = {
  premiseLine: string;
  rows: readonly Trace408RowDef[];
  values: readonly Trace408PageOutcome[];
  verdicts?: readonly Trace408RowVerdict[];
  onChangeValue: (rowIndex: number, value: Trace408PageOutcome) => void;
};

/**
 * CS 408 Page-Table & TLB trace table mounted inside the SAME PracticeWorkbench DraftSlot.
 * Highlights ONLY the first mismatched cell in sacred vermilion (--color-vermilion).
 */
export function TraceTable408({
  premiseLine,
  rows,
  values,
  verdicts,
  onChangeValue,
}: TraceTable408Props) {
  return (
    <div className="space-y-3" data-testid="trace-table-408">
      <div className="rounded-[8px] bg-surface-2 px-3 py-2.5 text-ui-lg text-text-2">
        {premiseLine}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-ui-lg tabular-nums">
          <thead>
            <tr className="border-b border-line bg-surface-2 text-left text-text-3">
              <th className="px-2.5 py-2 font-semibold">步</th>
              <th className="px-2.5 py-2 font-semibold">事件</th>
              <th className="px-2.5 py-2 font-semibold">你判断的结果</th>
              <th className="px-2.5 py-2 font-semibold">虚地址 / 说明</th>
              <th className="px-2.5 py-2 font-semibold">状态</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const verdict = verdicts?.find(v => v.stepNumber === row.stepNumber);
              const isErr = verdict?.state === "first-error";
              const isDep = verdict?.state === "dependent";
              return (
                <tr
                  key={row.stepNumber}
                  data-row-state={verdict?.state ?? "idle"}
                  className={`border-b border-line ${isDep ? "bg-surface-2 text-text-3" : "bg-surface text-text"}`}
                >
                  <td className="px-2.5 py-2.5">{row.stepNumber}</td>
                  <td className="px-2.5 py-2.5">{row.label}</td>
                  <td
                    className={`px-2.5 py-2 ${
                      isErr ? "bg-vermilion-soft outline-2 -outline-offset-2 outline-vermilion" : ""
                    }`}
                  >
                    <div
                      role="radiogroup"
                      aria-label={`第 ${row.stepNumber} 步结果`}
                      className="flex flex-wrap gap-1"
                    >
                      {row.options.map(opt => {
                        const selected = (values[idx] ?? row.options[0]) === opt;
                        const shortLabel =
                          opt === "walk"
                            ? "walk 查页表"
                            : opt === "hit"
                              ? "hit 快表命中"
                              : opt === "fault"
                                ? "fault 缺页"
                                : opt === "unmapped"
                                  ? "unmapped 撤映射"
                                  : "mapped 建映射";
                        return (
                          <button
                            key={opt}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => onChangeValue(idx, opt)}
                            className={`min-h-9 rounded-pill px-2.5 font-mono text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                              selected
                                ? "bg-studio-pine text-studio-on-pine"
                                : "bg-surface-2 text-text-2 hover:text-text"
                            }`}
                          >
                            {shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-2.5 py-2.5">{row.paDisplay}</td>
                  <td className={`px-2.5 py-2.5 font-sans text-ui-lg font-medium ${isErr ? "text-vermilion" : verdict?.state === "valid" ? "text-verified" : "text-text-3"}`}>
                    {verdict ? verdict.label : "待核对"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export type Trace408TcpValue = Readonly<{
  cwnd: number;
  ssthresh: number;
  recovery: boolean;
}>;

export type Trace408TcpRowDef = Readonly<{
  stepNumber: number;
  label: string;
}>;

export type TraceTable408TcpProps = {
  premiseLine: string;
  rows: readonly Trace408TcpRowDef[];
  values: readonly Trace408TcpValue[];
  verdicts?: readonly Trace408RowVerdict[];
  onChangeValue: (rowIndex: number, value: Trace408TcpValue) => void;
  onValidationChange?: (hasInvalidInput: boolean) => void;
};

/**
 * CS 408 TCP Reno / NewReno congestion-control trace table inside the SAME DraftSlot.
 * Highlights ONLY the first mismatched row in sacred vermilion (--color-vermilion).
 * Dot Wave 9 R2 P1 #1: Never silently clamp out-of-range/empty digits; keep visible error until valid.
 */
export function TraceTable408Tcp({
  premiseLine,
  rows,
  values,
  verdicts,
  onChangeValue,
  onValidationChange,
}: TraceTable408TcpProps) {
  const [rawEdits, setRawEdits] = useState<Record<string, string>>({});

  function fieldKey(idx: number, field: "cwnd" | "ssthresh"): string {
    return `${idx}:${field}`;
  }

  function isEditInvalid(key: string, minVal: number): boolean {
    if (!(key in rawEdits)) return false;
    const raw = rawEdits[key]!;
    if (!raw) return true;
    const n = Number.parseInt(raw, 10);
    return !Number.isSafeInteger(n) || n < minVal || n > 65535;
  }

  function updateRawEdit(idx: number, field: "cwnd" | "ssthresh", raw: string, val: Trace408TcpValue) {
    const key = fieldKey(idx, field);
    const minVal = field === "cwnd" ? 1 : 2;
    const nextEdits = { ...rawEdits, [key]: raw };
    const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
    const valid = Boolean(raw) && Number.isSafeInteger(n) && n >= minVal && n <= 65535;
    if (valid) {
      delete nextEdits[key];
      onChangeValue(idx, field === "cwnd" ? { ...val, cwnd: n } : { ...val, ssthresh: n });
    }
    setRawEdits(nextEdits);
    onValidationChange?.(Object.keys(nextEdits).length > 0);
  }

  const hasAnyInvalid = Object.keys(rawEdits).length > 0;

  return (
    <div className="space-y-3" data-testid="trace-table-408-tcp">
      <div className="rounded-[8px] bg-surface-2 px-3 py-2.5 text-ui-lg text-text-2">
        {premiseLine}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-ui-lg tabular-nums">
          <thead>
            <tr className="border-b border-line bg-surface-2 text-left text-text-3">
              <th className="px-2 py-2 font-semibold">步</th>
              <th className="px-2 py-2 font-semibold">网络事件</th>
              <th className="px-2 py-2 font-semibold">cwnd</th>
              <th className="px-2 py-2 font-semibold">ssthresh</th>
              <th className="px-2 py-2 font-semibold">快恢复</th>
              <th className="px-2 py-2 font-semibold">状态</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const val = values[idx] ?? { cwnd: 1, ssthresh: 2, recovery: false };
              const verdict = verdicts?.find(v => v.stepNumber === row.stepNumber);
              const isErr = verdict?.state === "first-error";
              const isDep = verdict?.state === "dependent";
              const cwndKey = fieldKey(idx, "cwnd");
              const ssthreshKey = fieldKey(idx, "ssthresh");
              const cwndBad = isEditInvalid(cwndKey, 1);
              const ssthreshBad = isEditInvalid(ssthreshKey, 2);
              return (
                <tr
                  key={row.stepNumber}
                  data-row-state={verdict?.state ?? "idle"}
                  className={`border-b border-line ${
                    isErr
                      ? "bg-vermilion-soft/40 text-text"
                      : isDep
                        ? "bg-surface-2 text-text-3"
                        : "bg-surface text-text"
                  }`}
                >
                  <td className="px-2 py-2.5">{row.stepNumber}</td>
                  <td className="px-2 py-2.5 font-sans text-ui-lg">{row.label}</td>
                  <td className={`px-1.5 py-2 ${isErr ? "outline-2 -outline-offset-2 outline-vermilion" : ""}`}>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`第 ${row.stepNumber} 步 cwnd`}
                      aria-invalid={cwndBad || undefined}
                      value={cwndKey in rawEdits ? rawEdits[cwndKey] : String(val.cwnd)}
                      onChange={e => updateRawEdit(idx, "cwnd", e.target.value.replace(/[^0-9]/g, ""), val)}
                      className={`min-h-10 w-16 rounded-[6px] border bg-surface px-2 py-1 font-mono text-ui-lg text-text focus-visible:outline-2 focus-visible:outline-focus-ring ${
                        cwndBad ? "border-ocr-uncertain bg-ocr-uncertain-soft" : "border-line"
                      }`}
                    />
                  </td>
                  <td className="px-1.5 py-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`第 ${row.stepNumber} 步 ssthresh`}
                      aria-invalid={ssthreshBad || undefined}
                      value={ssthreshKey in rawEdits ? rawEdits[ssthreshKey] : String(val.ssthresh)}
                      onChange={e => updateRawEdit(idx, "ssthresh", e.target.value.replace(/[^0-9]/g, ""), val)}
                      className={`min-h-10 w-16 rounded-[6px] border bg-surface px-2 py-1 font-mono text-ui-lg text-text focus-visible:outline-2 focus-visible:outline-focus-ring ${
                        ssthreshBad ? "border-ocr-uncertain bg-ocr-uncertain-soft" : "border-line"
                      }`}
                    />
                  </td>
                  <td className="px-1.5 py-2">
                    <div
                      role="radiogroup"
                      aria-label={`第 ${row.stepNumber} 步快恢复状态`}
                      className="inline-flex rounded-pill bg-surface-2 p-0.5 font-sans text-cap"
                    >
                      {(
                        [
                          { val: false, label: "否" },
                          { val: true, label: "是" },
                        ] as const
                      ).map(item => {
                        const active = val.recovery === item.val;
                        return (
                          <button
                            key={item.label}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => onChangeValue(idx, { ...val, recovery: item.val })}
                            className={`min-h-9 rounded-pill px-3 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                              active ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className={`whitespace-nowrap px-2 py-2.5 font-sans text-ui-lg font-medium ${isErr ? "text-vermilion" : verdict?.state === "valid" ? "text-verified" : "text-text-3"}`}>
                    {verdict ? verdict.label : "待核对"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hasAnyInvalid ? (
        <p role="status" className="rounded-[6px] border border-ocr-uncertain bg-ocr-uncertain-soft px-3 py-1.5 text-ui font-medium text-ocr-uncertain">
          请填写合法整数：cwnd ≥ 1、ssthresh ≥ 2（修正后才能核对，避免误提交旧值）。
        </p>
      ) : null}
    </div>
  );
}
