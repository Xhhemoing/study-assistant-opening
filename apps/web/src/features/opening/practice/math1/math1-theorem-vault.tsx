"use client";

import { useState } from "react";
import { Check, Eye, EyeOff, ShieldCheck } from "lucide-react";
import type { Math1CurriculumPayload } from "../math1-exam-types";
import { MathProse } from "./math1-formula-text";

export type Math1TheoremVaultProps = {
  curriculum: Math1CurriculumPayload;
  memorizedIds: readonly string[];
  onToggleMemorized: (theoremId: string) => void;
  onJumpToAtom: (atomId: string) => void;
};

export function Math1TheoremVault({
  curriculum,
  memorizedIds,
  onToggleMemorized,
  onJumpToAtom,
}: Math1TheoremVaultProps) {
  const [blindMode, setBlindMode] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const memorizedSet = new Set(memorizedIds);

  function toggleReveal(id: string) {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-10">
      <section className="rounded-card border border-line bg-studio-panel p-5 shadow-studio-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-[64ch] space-y-1">
            <p className="text-xs font-medium tracking-wider text-indigo uppercase">
              考场守分红线 · Justify & Complete Statement Vault
            </p>
            <h2 className="font-serif text-xl font-semibold text-text">
              Units 7–12 必背英文定理完整陈述与前提条件库
            </h2>
            <p className="text-xs text-text-2">
              模拟卷明确规定：“When a theorem is used, check that its hypotheses are satisfied; when asked to state a theorem, write its complete statement.” 开启遮罩自测，考前把这 {curriculum.theoremVault.length} 个定理前提刻进肌肉记忆。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-pill border border-line bg-studio-well px-3 py-1 text-xs tabular-nums text-text-2">
              已默写稳固 {memorizedIds.length} / {curriculum.theoremVault.length}
            </span>
            <button
              type="button"
              onClick={() => {
                setBlindMode((v) => !v);
                setRevealedIds({});
              }}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-opacity ${
                blindMode
                  ? "border-studio-pine bg-studio-pine text-studio-on-pine"
                  : "border-line bg-studio-paper text-text"
              }`}
            >
              {blindMode ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {blindMode ? "退出抽背遮罩" : "开启考前默写抽背"}
            </button>
          </div>
        </div>
      </section>

      <div className="grid gap-4">
        {curriculum.theoremVault.map((th) => {
          const hidden = blindMode && !revealedIds[th.id];
          const done = memorizedSet.has(th.id);
          return (
            <article
              key={th.id}
              className={`rounded-card border p-5 shadow-studio-card ${
                done
                  ? "border-studio-pine-border bg-studio-panel"
                  : "border-line bg-studio-panel"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] font-medium text-indigo">
                    {th.unit}
                  </span>
                  <h3 className="mt-0.5 font-serif text-base font-semibold text-text">
                    {th.nameEn}
                    <span className="ml-2 font-sans text-xs font-normal text-text-3">
                      {th.nameZh}
                    </span>
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToAtom(th.atomId)}
                    className="rounded-sm border border-line bg-studio-paper px-2.5 py-1 text-xs text-text-2 hover:border-line-strong"
                  >
                    看考点星图
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleMemorized(th.id)}
                    className={`inline-flex items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium ${
                      done
                        ? "bg-verified-soft text-verified"
                        : "border border-line bg-studio-paper text-text-2"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {done ? "已背熟 ●" : "标为背熟"}
                  </button>
                </div>
              </div>

              <div className="mt-3 rounded-md border-l-2 border-indigo bg-studio-well px-4 py-3">
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-indigo">
                  <span>考场英文完整陈述（Complete Statement）</span>
                  {blindMode && (
                    <button
                      type="button"
                      onClick={() => toggleReveal(th.id)}
                      className="underline underline-offset-2"
                    >
                      {hidden ? "核对原文" : "重新遮住"}
                    </button>
                  )}
                </div>
                {hidden ? (
                  <p className="mt-2 select-none text-xs italic text-text-3">
                    已封印：先在草稿纸上口述或写下该定理的全部假设条件与结论，再点击右侧「核对原文」。
                  </p>
                ) : (
                  <p className="mt-1.5 text-sm leading-relaxed text-text">
                    <MathProse text={th.statementEn} />
                  </p>
                )}
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="rounded-md bg-studio-paper p-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-studio-pine">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    使用前必检查假设（漏一条必扣分）
                  </p>
                  <ul className="mt-1.5 space-y-1 text-xs text-text-2">
                    {th.hypotheses.map((h, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span className="font-mono text-studio-pine">{i + 1}.</span>
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex flex-col justify-between gap-2 rounded-md bg-studio-paper p-3 text-xs">
                  <div>
                    <p className="font-semibold text-text">速记钩子</p>
                    <p className="mt-1 text-text-2">{th.memoryHookZh}</p>
                  </div>
                  <div className="border-t border-line-hair pt-2">
                    <p className="font-semibold text-text-3">本卷对应考法</p>
                    <p className="mt-0.5 text-text-2">{th.examUsageZh}</p>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
