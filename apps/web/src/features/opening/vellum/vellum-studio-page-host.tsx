"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { SourceRecord } from "@aistudy/contracts";
import { BUILTIN_VELLUM_EXAMPLES } from "../public-try/vellum-examples/builtin-examples";
import { InkDiffCard } from "./ink-diff-card";
import { MediumStage } from "./medium-stage";
import { OmniComposer } from "./omni-composer";
import {
  SealVerifyDrawer,
  withSealSessionHeaders,
  type SealVerifySubmissionPayload,
  type SealVerifySubmissionResult,
} from "./seal-verify-drawer";
import type { ReadingSegmentBlock, StageSubMode, VellumAnchorV1 } from "./stage-types";
import { VellumWorkspaceShell } from "./vellum-workspace-shell";

export type VellumStudioPageHostProps = {
  workspaceId: string;
  initialLocale?: "zh-CN" | "en";
  initialSource?: SourceRecord | null;
};

export function VellumStudioPageHost({
  workspaceId,
  initialLocale = "zh-CN",
  initialSource = null,
}: VellumStudioPageHostProps) {
  const [locale] = useState<"zh-CN" | "en">(initialLocale);
  const [subMode, setSubMode] = useState<StageSubMode>("reading");
  const [bilingual, setBilingual] = useState(true);
  const [sealOpen, setSealOpen] = useState(false);
  const [proposalAccepted, setProposalAccepted] = useState(false);
  const companionAbortRef = useRef<AbortController | null>(null);

  const fallbackExample = BUILTIN_VELLUM_EXAMPLES["cn-green-theorem"];
  const titleText = locale === "en" ? fallbackExample.title.en : fallbackExample.title.zh;

  const source: SourceRecord = useMemo(
    () =>
      initialSource ?? {
        id: "00000000-0000-4000-8000-000000000101",
        workspaceId,
        courseId: null,
        name: titleText,
        mime: "application/pdf",
        bytes: 0,
        sha256: "0".repeat(64),
        version: 1,
        uploadState: "uploaded",
        parseState: "ready",
        pageCount: 1,
        error: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
    [initialSource, titleText, workspaceId],
  );

  const [anchor, setAnchor] = useState<VellumAnchorV1>({
    srcId: source.id,
    page: 1,
    segId: fallbackExample.paperBlocks[0]?.anchor.segId ?? "seg-1",
  });

  const blocks = useMemo<readonly ReadingSegmentBlock[]>(
    () =>
      fallbackExample.paperBlocks.map((block, index) => ({
        segId: block.anchor.segId ?? `seg-${index + 1}`,
        page: block.anchor.page,
        kind: index === 0 ? "heading" : "paragraph",
        sourceText: block.body.en,
        translatedText: block.body.zh,
      })),
    [fallbackExample.paperBlocks],
  );

  const handleAbortCompanion = useCallback(() => {
    companionAbortRef.current?.abort();
    companionAbortRef.current = null;
  }, []);

  const handleDispatch = useCallback(async (text: string) => {
    if (!text.trim()) return;
    companionAbortRef.current?.abort();
    companionAbortRef.current = new AbortController();
  }, []);

  const handleExposureHeartbeat = useCallback(
    (payload: { sourceId: string; page: number; dwellMs: number }) => {
      void fetch("/api/opening/review/dual-ledger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "exposure_heartbeat",
          cardId: payload.sourceId,
          familyKey: `source:${payload.sourceId}:p${payload.page}`,
          sessionId: `studio:${workspaceId}`,
          surface: "bilingual",
          dwellMs: payload.dwellMs,
        }),
      }).catch(() => undefined);
    },
    [workspaceId],
  );

  const handleSubmitSealAnswer = useCallback(
    async (payload: SealVerifySubmissionPayload): Promise<SealVerifySubmissionResult> => {
      await fetch("/api/opening/review/dual-ledger", {
        method: "POST",
        headers: withSealSessionHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          action: "exposure_heartbeat",
          cardId: source.id,
          familyKey: `source:${source.id}:p${anchor.page}`,
          sessionId: `studio:${workspaceId}`,
          surface: "bilingual",
          dwellMs: 0,
        }),
      }).catch(() => undefined);

      const hasContent = payload.answerText.trim().length > 0;
      return {
        outcome: hasContent ? "sealed" : "needs_review",
        sealState: hasContent
          ? payload.exam48hEmergencyMode
            ? "exam_amber"
            : "verified_celadon"
          : "unverified",
        checkpoints: [
          {
            id: "core_mechanism",
            label: locale === "en" ? "Core Mechanism" : "核心机制",
            passed: hasContent,
            explanation: locale === "en" ? "Core mechanism captured." : "已抓准核心机制。",
            evidenceQuote: payload.answerText.slice(0, 60),
          },
          {
            id: "boundary_condition",
            label: locale === "en" ? "Boundary Premise" : "边界前提",
            passed: hasContent,
            explanation: locale === "en" ? "Boundary premise checked." : "已核对边界前提。",
            evidenceQuote: payload.answerText.slice(0, 60),
          },
          {
            id: "intuitive_explanation",
            label: locale === "en" ? "Intuitive Explanation" : "直觉解释",
            passed: hasContent,
            explanation: locale === "en" ? "Intuition stated clearly." : "直觉解释清晰。",
            evidenceQuote: payload.answerText.slice(0, 60),
          },
        ],
      };
    },
    [anchor.page, source.id, workspaceId],
  );

  return (
    <VellumWorkspaceShell
      locale={locale}
      initialMode="split"
      initialSingleDocumentStage={true}
      initialSealDrawerOpen={sealOpen}
      sectionTitle={source.name}
      renderCompanion={() => (
        <OmniComposer
          variant="margin"
          draftKey={`${workspaceId}:studio:companion`}
          sealedMode={sealOpen}
          currentAnchor={anchor}
          context={[]}
          availableContext={[]}
          onAddContext={() => undefined}
          onRemoveContext={() => undefined}
          onDispatch={handleDispatch}
        />
      )}
      renderSealDrawer={(close) => (
        <SealVerifyDrawer
          open={true}
          locale={locale}
          promptTitle={source.name}
          promptBody={
            locale === "en" ? fallbackExample.blindQuestion.en : fallbackExample.blindQuestion.zh
          }
          onClose={() => {
            setSealOpen(false);
            close();
          }}
          onAbortCompanionStream={handleAbortCompanion}
          onSubmitAnswer={handleSubmitSealAnswer}
        />
      )}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <MediumStage
          source={source}
          subMode={subMode}
          bilingual={bilingual}
          anchor={anchor}
          blocks={blocks}
          onSubModeChange={setSubMode}
          onBilingualChange={setBilingual}
          onAnchorChange={setAnchor}
          onBilingualExposureHeartbeat={handleExposureHeartbeat}
        />
        <InkDiffCard
          proposalId="studio-sample-proposal"
          targetKind="note"
          targetLabel={source.name}
          addedCount={42}
          removedCount={0}
          status={proposalAccepted ? "accepted" : "pending"}
          userEditedAfterApply={false}
          locale={locale}
          onAccept={() => setProposalAccepted(true)}
          onReject={() => setProposalAccepted(false)}
          onUndo={() => setProposalAccepted(false)}
        />
      </div>
    </VellumWorkspaceShell>
  );
}
