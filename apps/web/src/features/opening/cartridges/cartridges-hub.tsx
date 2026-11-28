"use client";

import { useState } from "react";
import { ArrowLeft, Cpu, Layers } from "lucide-react";
import { STACK_408_REQUIREMENTS, stack408Cartridge } from "@aistudy/domain/opening/cartridges";
import {
  IELTS_LEARNER_SPEAKING_SEED,
  IELTS_WRITING_SPEAKING_FIXTURE,
  IeltsDraftCritiqueWorkbench,
  IeltsSpeakingTransferCard,
  type IeltsWorkbenchFixture,
} from "../ielts";
import { PageHeader, ui } from "../design/ui";
import { TransitionLink as Link } from "../v3/motion/view-transition";

const STACK_REQUIREMENT_LABELS: Readonly<Record<(typeof STACK_408_REQUIREMENTS)[number], string>> = {
  "408.ds.stack.lifo-trace": "LIFO 出栈序列追踪",
  "408.ds.stack.pointer-convention": "顺序栈 top 指针约定",
  "408.ds.stack.pop-sequence-feasibility": "出栈序列可行性判定",
};

type WritingReceipt = IeltsWorkbenchFixture["draft2Receipt"];

export function CartridgesHub() {
  const [writingReceipt, setWritingReceipt] = useState<WritingReceipt | undefined>(undefined);
  const stackProbes = stack408Cartridge.listProbes();

  return (
    <section className="flex min-h-full flex-col bg-bg text-text">
      <PageHeader
        title="卡带工坊"
        action={
          <Link className={ui.secondary} href="/opening/courses">
            <ArrowLeft size={14} aria-hidden="true" />
            返回课程
          </Link>
        }
      />

      <div className="flex-1">
        <div className="mx-auto w-full max-w-[1040px] space-y-8 px-4 py-5 sm:px-6">
          <section aria-label="雅思写作与口语迁移卡带" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers size={16} aria-hidden="true" className="text-accent" />
                <h2 className="text-base font-semibold text-text">雅思写作批改与口语迁移</h2>
              </div>
              <span className="rounded-pill border border-line bg-surface px-2.5 py-0.5 text-xs text-text-2">
                Task 2 批改 → Part 3 口语复述
              </span>
            </div>

            <IeltsDraftCritiqueWorkbench
              fixture={IELTS_WRITING_SPEAKING_FIXTURE}
              onRevisionEvaluated={({ receipt }) => setWritingReceipt(receipt)}
            />

            <IeltsSpeakingTransferCard
              seed={IELTS_LEARNER_SPEAKING_SEED}
              verifiedWritingReceipt={writingReceipt}
            />
          </section>

          <section
            aria-label="408 栈卡带"
            className="space-y-4 rounded-card border border-line bg-surface p-5 shadow-card"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu size={16} aria-hidden="true" className="text-accent" />
                  <h2 className="text-base font-semibold text-text">
                    {stack408Cartridge.manifest.title}
                  </h2>
                </div>
                <p className="text-xs text-text-2">
                  卡带标识 <code className="font-mono text-text">{stack408Cartridge.manifest.id}</code> ·
                  版本 {stack408Cartridge.manifest.version} · 证据级别 {stack408Cartridge.manifest.level}
                </p>
              </div>
              <span className="rounded-pill border border-line bg-surface-2 px-2.5 py-1 text-xs font-medium text-text-2">
                408 栈卡带 · 即将接入完整交互
              </span>
            </div>

            <div className="flex flex-wrap gap-2" aria-label="408 栈能力检查点">
              {STACK_408_REQUIREMENTS.map((key) => (
                <span
                  key={key}
                  className="rounded-pill border border-line bg-bg px-3 py-1 text-xs text-text-2"
                >
                  {STACK_REQUIREMENT_LABELS[key]}
                </span>
              ))}
            </div>

            <ol className="space-y-2.5" aria-label="408 栈诊断探针">
              {stackProbes.map((probe) => {
                const misconceptions = probe.hypotheses.filter(
                  (hypothesis) => hypothesis.role === "misconception",
                );
                return (
                  <li
                    key={probe.probeId}
                    className="space-y-1.5 rounded-xl border border-line bg-bg px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                      <span className="font-mono">{probe.probeId}</span>
                      <span>
                        {STACK_REQUIREMENT_LABELS[
                          probe.requirementKey as (typeof STACK_408_REQUIREMENTS)[number]
                        ] ?? probe.requirementKey}
                      </span>
                    </div>
                    <p className="text-sm leading-6 text-text">{probe.prompt}</p>
                    <p className="text-xs text-text-2">
                      可区分错因（{misconceptions.length} 项）：
                      {misconceptions.map((item) => item.label).join(" · ")}
                    </p>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </div>
    </section>
  );
}
