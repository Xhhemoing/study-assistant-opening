"use client";

import { useState } from "react";
import { ArrowLeft, Cpu, Layers } from "lucide-react";
import {
  IELTS_LEARNER_SPEAKING_SEED,
  IELTS_WRITING_SPEAKING_FIXTURE,
  IeltsDraftCritiqueWorkbench,
  IeltsSpeakingTransferCard,
  type IeltsWorkbenchFixture,
} from "../ielts";
import { PageHeader, ui } from "../design/ui";
import { TransitionLink as Link } from "../v3/motion/view-transition";

export type StackCartridgeOverview = {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly level: string;
  readonly requirements: readonly { readonly key: string; readonly label: string }[];
  readonly probes: readonly {
    readonly probeId: string;
    readonly requirementLabel: string;
    readonly prompt: string;
    readonly misconceptionLabels: readonly string[];
  }[];
};

type WritingReceipt = IeltsWorkbenchFixture["draft2Receipt"];

export function CartridgesHub({ stackCartridge }: { stackCartridge: StackCartridgeOverview }) {
  const [writingEvaluation, setWritingEvaluation] = useState<{
    readonly draftId: string;
    readonly receipt: WritingReceipt;
  } | null>(null);
  const speakingSeed = writingEvaluation
    ? {
        ...IELTS_LEARNER_SPEAKING_SEED,
        sourceDraftId: writingEvaluation.draftId,
        verifiedWritingReceipt: writingEvaluation.receipt,
      }
    : IELTS_LEARNER_SPEAKING_SEED;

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
              onRevisionEvaluated={({ revisedDraft, receipt }) =>
                setWritingEvaluation({ draftId: revisedDraft.draftId, receipt })
              }
            />

            <IeltsSpeakingTransferCard
              seed={speakingSeed}
              sampleTranscript={IELTS_WRITING_SPEAKING_FIXTURE.initialSpeakingTranscript}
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
                  <h2 className="text-base font-semibold text-text">{stackCartridge.title}</h2>
                </div>
                <p className="text-xs text-text-2">
                  卡带标识 <code className="font-mono text-text">{stackCartridge.id}</code> ·
                  版本 {stackCartridge.version} · 证据级别 {stackCartridge.level}
                </p>
              </div>
              <span className="rounded-pill border border-line bg-surface-2 px-2.5 py-1 text-xs font-medium text-text-2">
                408 栈卡带 · 即将接入完整交互
              </span>
            </div>

            <div className="flex flex-wrap gap-2" aria-label="408 栈能力检查点">
              {stackCartridge.requirements.map((requirement) => (
                <span
                  key={requirement.key}
                  className="rounded-pill border border-line bg-bg px-3 py-1 text-xs text-text-2"
                >
                  {requirement.label}
                </span>
              ))}
            </div>

            <ol className="space-y-2.5" aria-label="408 栈诊断探针">
              {stackCartridge.probes.map((probe) => (
                <li
                  key={probe.probeId}
                  className="space-y-1.5 rounded-xl border border-line bg-bg px-3.5 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                    <span className="font-mono">{probe.probeId}</span>
                    <span>{probe.requirementLabel}</span>
                  </div>
                  <p className="text-sm leading-6 text-text">{probe.prompt}</p>
                  <p className="text-xs text-text-2">
                    可区分错因（{probe.misconceptionLabels.length} 项）：
                    {probe.misconceptionLabels.join(" · ")}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </section>
  );
}
