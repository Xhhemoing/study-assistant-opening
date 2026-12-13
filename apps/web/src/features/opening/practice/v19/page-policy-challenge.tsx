"use client";

import { useState } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { simulatePagePolicy } from "./parametric-probe-registry";

const prefix = [4, 7, 4, 9];

export function PagePolicyChallenge({ onExplore }: { onExplore: () => void }) {
  const [last, setLast] = useState<number | null>(null);
  const pages = last === null ? prefix : [...prefix, last];
  const lru = simulatePagePolicy(pages, 2, "LRU").trace;
  const fifo = simulatePagePolicy(pages, 2, "FIFO").trace;
  const separated = lru[4]?.fault !== fifo[4]?.fault;

  return (
    <section data-testid="z0-pre-tension-lab" data-lab-kind="cs408_pages" data-epistemic="rule_verified"
      className="v19-well space-y-4 p-4 sm:p-5" aria-label="快表规则热身">
      <div className="flex items-center justify-between gap-2 text-cap text-text-2">
        <span>热身 · 设计反例</span>
        <button type="button" onClick={() => setLast(null)} disabled={last === null}
          className="inline-flex min-h-11 items-center gap-1 text-studio-pine disabled:opacity-50">
          <RotateCcw size={14} aria-hidden="true" />重置
        </button>
      </div>
      <h2 className="font-serif text-lg font-semibold">再读哪一页，能分清 LRU 和 FIFO？</h2>
      <p className="text-sm leading-relaxed text-text-2">快表初始为空，只能放两页。三页均已映射，未命中时需要查页表。</p>
      <table className="w-full table-fixed text-center text-cap tabular-nums">
        <thead>
          <tr>
            <th className="w-14 py-2 text-left font-medium">读入</th>
            {prefix.map((page, i) => <th key={i} scope="col">{page}</th>)}
            <th scope="col" className="text-studio-pine">{last ?? "?"}</th>
          </tr>
        </thead>
        <tbody>
          {([["LRU", lru], ["FIFO", fifo]] as const).map(([policy, trace]) => (
            <tr key={policy} className="border-t border-line">
              <th scope="row" className="py-3 text-left font-medium">{policy}</th>
              {trace.map(step => (
                <td key={step.step} className={step.step === 5 && separated ? "bg-studio-pine-soft font-semibold text-studio-pine" : "text-text-2"}>
                  {step.fault ? "查表" : "命中"}
                </td>
              ))}
              {last === null && <td>—</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="第五次读页">
        {[4, 7, 9].map(page => (
          <button key={page} type="button" aria-pressed={page === last} onClick={() => setLast(page)}
            className="min-h-11 rounded-ctl border border-line bg-studio-paper text-sm font-medium hover:border-studio-pine aria-pressed:border-studio-pine aria-pressed:bg-studio-pine-soft aria-pressed:text-studio-pine">
            读 {page}
          </button>
        ))}
      </div>
      <div role="status" aria-atomic="true" className="space-y-2 text-sm leading-relaxed text-text-2">
        {last === null ? (
          <p>试着让最后一列出现两个不同的结果。</p>
        ) : separated ? (
          <>
            <p className="font-medium text-studio-pine">
              读 {last} 时，{lru[4]!.fault ? "FIFO 命中，LRU 查表" : "LRU 命中，FIFO 查表"}。
            </p>
            <p>第 3 步又读了 4。LRU 更新使用顺序，FIFO 保留进入顺序。第 4 步读入 9 时，两边就淘汰了不同的页。</p>
            <dl className="grid grid-cols-2 gap-3 border-t border-line pt-2 text-cap tabular-nums">
              {([["LRU", lru], ["FIFO", fifo]] as const).map(([policy, trace]) => (
                <div key={policy}>
                  <dt>{policy} 第 4 步后</dt>
                  <dd className="text-base font-medium text-text">{trace[3]!.resident.join(" · ")}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p>两边都保留了刚读入的 9。换成更早出现过的页，看看第 3 步重复读 4 有什么影响。</p>
        )}
      </div>
      <button type="button" onClick={onExplore} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-studio-pine hover:underline">
        继续学页面置换 <ArrowRight size={14} aria-hidden="true" />
      </button>
    </section>
  );
}
