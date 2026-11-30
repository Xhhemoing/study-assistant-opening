"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Cpu, Layers } from "lucide-react";
import {
  IELTS_LEARNER_SPEAKING_SEED,
  IELTS_WRITING_SPEAKING_FIXTURE,
  IeltsDraftCritiqueWorkbench,
  IeltsSpeakingTransferCard,
  type IeltsWorkbenchFixture,
} from "../ielts";
import { PageHeader, ui } from "../design/ui";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";

export type StackCartridgeOverview = {
  readonly title: string;
  readonly requirements: readonly string[];
  readonly probes: readonly {
    readonly index: number;
    readonly requirementLabel: string;
    readonly prompt: string;
  }[];
};

type WritingReceipt = IeltsWorkbenchFixture["draft2Receipt"];

export function CartridgesHub({
  stackCartridge,
  conversationId,
}: {
  stackCartridge: StackCartridgeOverview;
  conversationId?: string;
}) {
  const { copy } = useOpeningLocale();
  const t = copy.cartridges;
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

  const conversationQuery = conversationId
    ? `?conversation=${encodeURIComponent(conversationId)}`
    : "";
  const coursesHref = `/opening/courses${conversationQuery}`;
  const stack408Href = `/opening/courses/cartridges/stack-408${conversationQuery}`;

  return (
    <section className="flex min-h-full flex-col bg-bg text-text">
      <PageHeader
        title={copy.terms.practiceSets}
        action={
          <Link className={ui.secondary} href={coursesHref} direction="back">
            <ArrowLeft size={14} aria-hidden="true" />
            {t.backToCourses}
          </Link>
        }
      />

      <div className="flex-1">
        <div className="mx-auto w-full max-w-[1040px] space-y-8 px-4 py-5 sm:px-6">
          <section aria-label={t.ieltsSectionLabel} className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers size={16} aria-hidden="true" className="text-accent" />
                <h2 className="text-base font-semibold text-text">{t.ieltsHeading}</h2>
              </div>
              <span className="rounded-pill border border-line bg-surface px-2.5 py-0.5 text-xs text-text-2">
                {t.ieltsFlowBadge}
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
            aria-label={t.stackSectionLabel}
            className="space-y-4 rounded-card border border-line bg-surface p-5 shadow-card"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu size={16} aria-hidden="true" className="text-accent" />
                  <h2 className="text-base font-semibold text-text">{stackCartridge.title}</h2>
                </div>
                <p className="text-xs text-text-2">
                  {t.stackProbeSummary(stackCartridge.probes.length)}
                </p>
              </div>
              <Link
                href={stack408Href}
                direction="forward"
                className={ui.primary}
              >
                {t.enterStack408}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            <div className="flex flex-wrap gap-2" aria-label={t.stackCheckpointsLabel}>
              {stackCartridge.requirements.map((label) => (
                <span
                  key={label}
                  className="rounded-pill border border-line bg-bg px-3 py-1 text-xs text-text-2"
                >
                  {label}
                </span>
              ))}
            </div>

            <ol className="space-y-2.5" aria-label={t.stackProbesLabel}>
              {stackCartridge.probes.map((probe) => (
                <li
                  key={probe.index}
                  className="space-y-1.5 rounded-xl border border-line bg-bg px-3.5 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                    <span className="font-medium text-text-2 tabular-nums">{t.probeIndex(probe.index)}</span>
                    <span>{probe.requirementLabel}</span>
                  </div>
                  <p className="text-sm leading-6 text-text">{probe.prompt}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </section>
  );
}
