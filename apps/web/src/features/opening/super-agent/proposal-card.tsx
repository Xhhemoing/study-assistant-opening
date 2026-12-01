"use client";
import { useRef, useState } from "react";
import { Check, ExternalLink, PanelRightOpen, Sparkles, X } from "lucide-react";
import type { AssistantProposalRecord } from "@aistudy/contracts";
import { PlanProposalPreview, proposalLabels, proposalText } from "../assistant/proposal-panel";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { userFacingMessage } from "../../../lib/user-facing-error";

export type SuperAgentProposalCardProps = {
  proposal: AssistantProposalRecord;
  onDecide: (
    proposal: AssistantProposalRecord,
    action: "accept" | "reject",
  ) => Promise<AssistantProposalRecord>;
  onInspect?: (proposal: AssistantProposalRecord) => void;
  compact?: boolean;
  headingLevel?: "h3" | "h4";
  pending?: boolean;
};

/**
 * 显式一键确认建议卡：任何会改动计划、卡片、笔记或记忆的建议都需学习者明确点击确认。
 */
export function SuperAgentProposalCard({
  proposal,
  onDecide,
  onInspect,
  compact = false,
  headingLevel = "h4",
  pending = false,
}: SuperAgentProposalCardProps) {
  const Heading = headingLevel;
  const runningRef = useRef(false);
  const [busyAction, setBusyAction] = useState<"accept" | "reject" | null>(null);
  const [resolved, setResolved] = useState<AssistantProposalRecord | null>(
    proposal.status === "draft" ? null : proposal,
  );
  const [error, setError] = useState("");
  const [lastFailedAction, setLastFailedAction] = useState<"accept" | "reject" | null>(null);

  const effective = resolved ?? proposal;
  const isBusy = pending || busyAction !== null;
  const planPreviewMissing =
    effective.tool.name === "propose_plan_change" && !effective.prepared?.preview;

  async function decide(action: "accept" | "reject") {
    if (runningRef.current || pending || effective.status !== "draft") return;
    runningRef.current = true;
    setBusyAction(action);
    setError("");
    try {
      const updated = await onDecide(effective, action);
      setResolved(updated);
      setLastFailedAction(null);
    } catch (cause) {
      setLastFailedAction(action);
      setError(userFacingMessage(cause, "暂时无法保存这项决定，请重试。"));
    } finally {
      runningRef.current = false;
      setBusyAction(null);
    }
  }

  const safeHref =
    effective.result?.href &&
    effective.result.href.startsWith("/") &&
    !effective.result.href.startsWith("//")
      ? effective.result.href
      : null;

  return (
    <article
      aria-label={proposalLabels[effective.tool.name]}
      className={`rounded-tile border border-line bg-surface shadow-card ${compact ? "space-y-2.5 p-3.5" : "space-y-3 p-4"}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="grid size-7 shrink-0 place-items-center rounded-ctl bg-accent-soft text-accent"
          >
            <Sparkles size={14} />
          </span>
          <div className="min-w-0">
            <Heading className="truncate text-ui font-semibold text-text">
              {proposalLabels[effective.tool.name]}
            </Heading>
            <p className="text-cap text-text-2">需要你确认后才会生效</p>
          </div>
        </div>
        {onInspect ? (
          <button
            type="button"
            onClick={() => onInspect(effective)}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <PanelRightOpen size={13} aria-hidden="true" />
            <span>详情</span>
          </button>
        ) : null}
      </div>

      <p className="whitespace-pre-wrap break-words text-ui leading-6 text-text-2">
        {proposalText(effective)}
      </p>

      {effective.tool.name === "propose_plan_change" ? (
        <PlanProposalPreview row={effective} />
      ) : null}

      {error ? (
        <p role="alert" className="rounded-ctl bg-warn-soft px-3 py-2 text-meta text-warn">
          {error}
        </p>
      ) : null}

      {effective.status !== "draft" ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <span
            role="status"
            className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-cap font-medium ${
              effective.status === "accepted"
                ? "bg-accent-soft text-accent"
                : "bg-surface-2 text-text-2"
            }`}
          >
            {effective.status === "accepted" ? (
              <Check size={12} aria-hidden="true" />
            ) : (
              <X size={12} aria-hidden="true" />
            )}
            <span>{effective.status === "accepted" ? "已确认采纳" : "已暂不采用"}</span>
          </span>
          {safeHref ? (
            <Link
              href={safeHref}
              className="inline-flex h-7 items-center gap-1 rounded-pill border border-line bg-surface px-2.5 text-cap font-medium text-text hover:bg-surface-2"
            >
              <span>查看结果</span>
              <ExternalLink size={12} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            data-proposal-action="accept"
            disabled={isBusy || planPreviewMissing}
            onClick={() => void decide("accept")}
            className="keycap-ink inline-flex h-8 items-center gap-1.5 rounded-pill bg-ink px-3.5 text-meta font-medium text-on-ink transition-opacity hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45"
          >
            <Check size={14} aria-hidden="true" />
            <span>
              {busyAction === "accept" || pending
                ? "确认中…"
                : lastFailedAction === "accept"
                  ? "重试确认"
                  : "确认采纳"}
            </span>
          </button>
          <button
            type="button"
            data-proposal-action="reject"
            disabled={isBusy}
            onClick={() => void decide("reject")}
            className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-strong bg-surface px-3 text-meta font-medium text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45"
          >
            <X size={14} aria-hidden="true" />
            <span>
              {busyAction === "reject" || pending
                ? "处理中…"
                : lastFailedAction === "reject"
                  ? "重试不采用"
                  : "暂不采用"}
            </span>
          </button>
        </div>
      )}
    </article>
  );
}
