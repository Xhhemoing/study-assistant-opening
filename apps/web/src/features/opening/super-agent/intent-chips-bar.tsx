"use client";

import { useState } from "react";
import { ArrowUpRight, CalendarClock, ChevronDown, Compass, Cpu, Layers, Lock, PenLine, Sparkles } from "lucide-react";
import { COLD_START_SAMPLES } from "../assistant/agent-intake";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { getSuperAgentHeaderCopy, getSuperAgentIntentChips, isSafeOpeningHref, type IntentChipIcon, type SuperAgentMode } from "./intent-chips";

const PRIMARY_CHIP_LIMIT = 3;

function IntentChipGlyph({ icon, className }: { icon: IntentChipIcon; className?: string }) {
  switch (icon) {
    case "file-lock":
      return <Lock size={13} aria-hidden="true" className={className} />;
    case "calendar-clock":
      return <CalendarClock size={13} aria-hidden="true" className={className} />;
    case "cpu":
      return <Cpu size={13} aria-hidden="true" className={className} />;
    case "layers":
      return <Layers size={13} aria-hidden="true" className={className} />;
    case "pen-line":
      return <PenLine size={13} aria-hidden="true" className={className} />;
    case "compass":
      return <Compass size={13} aria-hidden="true" className={className} />;
    case "sparkles":
    default:
      return <Sparkles size={13} aria-hidden="true" className={className} />;
  }
}

export function IntentChipsBar({ mode, disabled, onPrefill, prompts }: {
  mode: SuperAgentMode;
  disabled: boolean;
  onPrefill: (prompt: string) => void;
  prompts?: readonly string[];
}) {
  const { locale } = useOpeningLocale();
  const { chipsAriaLabel: ariaLabel } = getSuperAgentHeaderCopy(mode, locale);
  const chips = [
    ...(locale === "zh" ? prompts ?? [] : []).map(prompt => ({ id: prompt, prompt, label: prompt, kind: "prefill" as const, icon: "sparkles" as const })),
    ...getSuperAgentIntentChips(mode, locale),
    ...(mode === "today" && locale === "zh" ? COLD_START_SAMPLES.map(sample => ({
      id: sample.id, prompt: sample.prompt, label: sample.title, kind: "prefill" as const, icon: "pen-line" as const,
    })) : []),
  ];
  const [expanded, setExpanded] = useState(false);
  const hasMore = chips.length > PRIMARY_CHIP_LIMIT;
  const visibleChips = expanded || !hasMore ? chips : chips.slice(0, PRIMARY_CHIP_LIMIT);
  const moreLabel = locale === "en" ? (expanded ? "Fewer templates" : "More templates") : (expanded ? "收起模板" : "更多模板");

  return (
    <ul
      aria-label={ariaLabel}
      data-super-agent-intent-chips={mode}
      className="flex flex-wrap items-center gap-2 pt-0.5"
    >
      {visibleChips.map(chip => {
        if (chip.kind === "prefill") {
          return (
            <li key={chip.id} className="max-w-full">
              <button
                type="button"
                disabled={disabled}
                data-intent-chip-kind="prefill"
                data-intent-chip-id={chip.id}
                onClick={() => onPrefill(chip.prompt)}
                className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-[18px] border border-line bg-surface px-3.5 py-1 text-left text-xs font-medium text-text transition-colors hover:border-studio-pine/45 hover:bg-studio-pine-soft/45 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine disabled:pointer-events-none disabled:opacity-45"
              >
                <IntentChipGlyph icon={chip.icon} className="shrink-0 text-studio-pine" />
                <span className="truncate">{chip.label}</span>
              </button>
            </li>
          );
        }
        if (!isSafeOpeningHref(chip.href)) return null;
        return (
          <li key={chip.id} className="max-w-full">
            <Link
              href={chip.href}
              prefetch={false}
              data-intent-chip-kind="navigate"
              data-intent-chip-id={chip.id}
              className="group inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-[18px] border border-line bg-surface px-3.5 py-1 text-left text-xs font-medium text-text-2 transition-colors hover:border-studio-pine/45 hover:bg-studio-pine-soft/45 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine"
            >
              <IntentChipGlyph
                icon={chip.icon}
                className="shrink-0 text-studio-pine transition-colors"
              />
              <span className="truncate">{chip.label}</span>
              <ArrowUpRight
                size={12}
                aria-hidden="true"
                className="shrink-0 text-text-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text"
              />
            </Link>
          </li>
        );
      })}
      {hasMore ? (
        <li>
          <button
            type="button"
            aria-expanded={expanded}
            data-super-agent-more-chips="true"
            onClick={() => setExpanded(value => !value)}
            className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 py-1 text-cap font-medium text-text-3 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <span>{moreLabel}</span>
            <ChevronDown
              size={13}
              aria-hidden="true"
              className={`shrink-0 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        </li>
      ) : null}
    </ul>
  );
}
