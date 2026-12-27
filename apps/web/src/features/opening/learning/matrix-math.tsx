"use client";

import type { MatrixExerciseSpec } from "@aistudy/contracts";
import { formatMatrixEntry } from "./matrix-input";

export function MatrixGrid({ label, rows, caption }: {
  label?: string;
  rows: ReadonlyArray<ReadonlyArray<string | number>>;
  caption: string;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
      {label ? (
        <>
          <span className="font-serif text-sm font-medium italic text-text">{label}</span>
          <span className="text-sm text-text-2">=</span>
        </>
      ) : null}
      <span className="inline-flex items-stretch">
        <span aria-hidden="true" className="w-1.5 shrink-0 rounded-l-[2px] border-y-[1.5px] border-l-[1.5px] border-text/75" />
        <table className="border-collapse text-center font-mono text-sm leading-6 tabular-nums text-text">
          <caption className="sr-only">{caption}</caption>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="whitespace-nowrap px-2 py-0.5 sm:px-2.5">
                    {formatMatrixEntry(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <span aria-hidden="true" className="w-1.5 shrink-0 rounded-r-[2px] border-y-[1.5px] border-r-[1.5px] border-text/75" />
      </span>
    </span>
  );
}

/** Accessible, horizontally scrollable math display for structured matrix exercises. */
export function MatrixStemView({ spec }: { spec: MatrixExerciseSpec }) {
  const isDimensions = spec.exerciseKey === "dimensions";
  const aCaption = isDimensions ? "矩阵 A" : `矩阵 A，${spec.matrixA.length} 行 ${spec.matrixA[0]?.length ?? 0} 列`;
  const bCaption = spec.matrixB ? `矩阵 B，${spec.matrixB.length} 行 ${spec.matrixB[0]?.length ?? 0} 列` : "";
  const prompt = isDimensions
    ? "写出矩阵 A 的行数与列数。"
    : spec.exerciseKey === "scalar"
      ? `计算 (${formatMatrixEntry(spec.scalar ?? "")})A。`
      : spec.exerciseKey === "addition"
        ? "计算 A + B。"
        : "计算 AB。";

  return (
    <div className="min-w-0 max-w-full space-y-2.5 overflow-x-auto rounded border border-line bg-bg px-3 py-3 text-sm text-text">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <MatrixGrid label="A" rows={spec.matrixA} caption={aCaption} />
        {spec.matrixB ? <MatrixGrid label="B" rows={spec.matrixB} caption={bCaption} /> : null}
      </div>
      <p className="text-sm font-medium leading-6 text-text">{prompt}</p>
    </div>
  );
}
