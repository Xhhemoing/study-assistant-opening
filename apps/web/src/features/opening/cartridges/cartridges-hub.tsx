"use client";

import { ArrowLeft, ArrowRight, ArrowUpRight, Cpu } from "lucide-react";
import { PageHeader } from "../design/ui";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";

export type CartridgeTrack = "all" | "408";

export function parseCartridgeTrack(raw: string | string[] | undefined): CartridgeTrack {
  if (raw === "408") return raw;
  return "all";
}

export type StackCartridgeOverview = {
  readonly title: string;
  readonly requirements: readonly string[];
  readonly probes: readonly {
    readonly index: number;
    readonly requirementLabel: string;
    readonly prompt: string;
  }[];
};

export function CartridgesHub({
  stackCartridge,
  conversationId,
  initialTrack = "all",
}: {
  stackCartridge: StackCartridgeOverview;
  conversationId?: string;
  initialTrack?: CartridgeTrack;
}) {
  const { locale, copy } = useOpeningLocale();
  const isEn = locale === "en";
  const t = copy.cartridges;
  const activeTrack = parseCartridgeTrack(initialTrack);

  const conversationQuery = conversationId
    ? `?conversation=${encodeURIComponent(conversationId)}`
    : "";
  const coursesHref = `/opening/courses${conversationQuery}`;
  const stack408Href = `/opening/courses/cartridges/stack-408${conversationQuery}`;
  const tryWarmupHref = isEn ? "/opening/practice?view=warmup&lang=en" : "/opening/practice?view=warmup";
  const tryWarmupLabel = isEn ? "Three-question warmup" : "三题热身";

  return (
    <section className="flex min-h-full flex-col bg-bg text-text">
      <PageHeader
        title={copy.terms.practiceSets}
        action={
          <Link
            className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-sm font-medium text-text transition-colors hover:border-studio-pine/45 hover:text-studio-pine"
            href={coursesHref}
            direction="back"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            {t.backToCourses}
          </Link>
        }
      />

      <div className="flex-1">
        <div className="mx-auto w-full max-w-[1040px] space-y-6 px-4 pb-12 pt-2 sm:px-6">
          <section
            aria-label={t.stackSectionLabel}
            className="space-y-5 rounded-[17px] border border-line bg-surface p-5 sm:p-7"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu size={17} aria-hidden="true" className="text-studio-pine" />
                  <h2 className="font-serif text-[20px] font-semibold text-text">{stackCartridge.title}</h2>
                </div>
                <p className="text-xs text-text-2">
                  {t.stackProbeSummary(stackCartridge.probes.length)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activeTrack === "408" ? (
                  <Link
                    href={tryWarmupHref}
                    direction="forward"
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-sm font-medium text-text transition-colors hover:border-studio-pine/45 hover:text-studio-pine"
                  >
                    {tryWarmupLabel}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                ) : null}
                <Link
                  href={stack408Href}
                  direction="forward"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-studio-pine px-4 text-sm font-medium text-studio-on-pine transition-opacity hover:opacity-90"
                >
                  {t.enterStack408}
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="flex flex-wrap gap-2" aria-label={t.stackCheckpointsLabel}>
              {stackCartridge.requirements.map((label) => (
                <span
                  key={label}
                  className="rounded-[6px] bg-studio-pine-soft px-2.5 py-1 text-xs font-medium text-studio-pine"
                >
                  {label}
                </span>
              ))}
            </div>

            <ol className="divide-y divide-line border-t border-line" aria-label={t.stackProbesLabel}>
              {stackCartridge.probes.map((probe) => (
                <li
                  key={probe.index}
                  className="space-y-1.5 py-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                    <span className="font-medium text-studio-pine tabular-nums">{t.probeIndex(probe.index)}</span>
                    <span>{probe.requirementLabel}</span>
                  </div>
                  <p className="text-sm leading-7 text-text">{probe.prompt}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </section>
  );
}
