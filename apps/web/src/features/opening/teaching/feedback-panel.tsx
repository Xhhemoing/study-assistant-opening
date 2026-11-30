import type { ReactNode } from "react";
import { CheckCircle2, CircleHelp, RotateCcw } from "lucide-react";

type FeedbackVerdict = "correct" | "incorrect" | "unverified";

const verdictStyles: Record<FeedbackVerdict, { container: string; iconWrap: string }> = {
  correct: {
    container: "border-accent/35 bg-accent-soft/55 reduced-transparency:bg-accent-soft",
    iconWrap: "bg-accent-soft text-accent ring-1 ring-inset ring-accent/25 motion-safe:animate-check-in motion-reduce:animate-none",
  },
  incorrect: {
    container: "border-danger/30 bg-danger-soft/50 reduced-transparency:bg-danger-soft",
    iconWrap: "bg-danger-soft text-danger ring-1 ring-inset ring-danger/25",
  },
  unverified: {
    container: "border-warn/30 bg-warn-soft/50 reduced-transparency:bg-warn-soft",
    iconWrap: "bg-warn-soft text-warn ring-1 ring-inset ring-warn/25",
  },
};

export function FeedbackPanel({ verdict, title, evidence, children }: { verdict: FeedbackVerdict; title: string; evidence: string; children?: ReactNode }) {
  const Icon = verdict === "correct" ? CheckCircle2 : verdict === "incorrect" ? RotateCcw : CircleHelp;
  const style = verdictStyles[verdict];
  return <section
    aria-label="本题反馈"
    data-feedback-verdict={verdict}
    className={`space-y-3 rounded-card border p-4 shadow-card transition-colors duration-200 motion-safe:animate-enter motion-reduce:animate-none motion-reduce:transition-none ${style.container}`}
  >
    <div role="status" aria-live="polite" className="flex items-start gap-3">
      <span aria-hidden="true" className={`mt-0.5 inline-grid size-7 shrink-0 place-items-center rounded-pill ${style.iconWrap}`}>
        <Icon size={16} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <h4 className="text-base font-semibold leading-6 text-text">{title}</h4>
        <p className="text-sm leading-6 text-text-2">{evidence}</p>
      </div>
    </div>{children}
  </section>;
}
