"use client";

import type { KnowledgeAtomGraph, KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { StudioGroundedSourceChunk } from "../studio-agent-service";
import type { StudioC408ProgramId } from "../studio-c408-programs";
import type { CourseScope } from "../studio-course-scope";
import type { StudioNoteBlock, StudioParkedQuestion, StudioUploadedMaterial } from "../studio-local-store";
import type { PersistedRetestHook, PersistedReviewCard } from "../workbench-local-store";
import type { WorkbenchSubject } from "../workbench-contract";
import { ClosedBookShutter, type ClosedBookActionsSlice, type ClosedBookAttemptSlice, type ClosedBookDraftSlice } from "./closed-book-shutter";
import { CompassConstellationLens, type TrailItem } from "./compass-constellation-lens";
import { LivingBookLens } from "./living-book-lens";
import { SourceSplitLens } from "./source-split-lens";
import type {
  CompanionToolTab,
  LiveScratchSeed,
  MarginTraceItem,
  ProbePresetOverride,
  StageShutter,
  StageSplit,
  StudyDepth,
  ZoomLens,
} from "./stage-types";

export type StudioStageContentProps = {
  shutter: StageShutter;
  split: StageSplit;
  lens: ZoomLens;
  zoom: number;
  studyDepth: StudyDepth;
  zoomDir: "in" | "out";
  graph: KnowledgeAtomGraph;
  courseScope: CourseScope;
  focalNode: KnowledgeAtomNode;
  highlightedRefId: string | null;
  microVeilActive: boolean;
  probeOverride: ProbePresetOverride | null;
  solidCount: number;
  practicedCount: number;
  subjectMasteryMap: Partial<Record<WorkbenchSubject, "solid" | "practiced">>;
  pendingReviewCards: readonly PersistedReviewCard[];
  dueRetestHooks: readonly PersistedRetestHook[];
  nextRetest: PersistedRetestHook | undefined;
  dailyCap: number;
  reviewedTodayCount: number;
  parkedQuestions: readonly StudioParkedQuestion[];
  trail: readonly TrailItem[];
  missionAnchorNodeId: string | null;
  initialReviewExpanded: boolean;
  excludeDrillProblemIds: readonly string[];
  lastErrorSignature?: string;
  marginTraces: readonly MarginTraceItem[];
  courseNotes: readonly StudioNoteBlock[];
  courseMaterials: readonly StudioUploadedMaterial[];
  groundedSources: readonly StudioGroundedSourceChunk[];
  attempt: ClosedBookAttemptSlice;
  draft: ClosedBookDraftSlice;
  closedActions: ClosedBookActionsSlice;
  captureOpen: boolean;
  onExitCompare: () => void;
  onCompareNodes: (leftNodeId: string, rightNodeId: string) => void;
  onOpenCompanion: (tab: CompanionToolTab) => void;
  onOpenVmScratch: (programId: StudioC408ProgramId) => void;
  onSendSelectionToScratch: (selectedText: string) => void;
  onCarryScratchToStudy: (seed: LiveScratchSeed) => void;
  onAskDirector: (prompt: string) => void;
  onParkDoubt: (text: string) => void;
  onExposeExample: (problemId: string) => void;
  onAddMaterial: (title: string, rawText: string, kind: "text" | "markdown" | "pdf_text") => void;
  onToggleMaterial: (id: string) => void;
  onDeleteMaterial: (id: string) => void;
  onAddNote: (cue: string, body: string, sourceLabel: string) => void;
  onChangeStudyDepth: (next: StudyDepth) => void;
  onToggleMicroVeil: (next: boolean) => void;
  onToggleTraceExpanded: (id: string) => void;
  onAddMarginStamp: (summary: string) => void;
  onSelectFocal: (nodeId: string, nextZoom?: number) => void;
  onOpenCommandPalette: () => void;
  onEnterClosedBook: (
    subject: WorkbenchSubject,
    problemId?: string,
    extraExcludeIds?: readonly string[],
    capturedText?: string,
  ) => void;
  onOpenCapture: () => void;
  onCompleteReviewCard: (id: string) => void;
  onResetReview: () => void;
  onApplyDailyCap: (cap: number) => void;
  onResolveDoubt: (id: string) => void;
};

/**
 * Extracted V22 Stage Lens Router (thins PracticeWorkbenchHost and provides compositor-only
 * `.v22-zoom-in` / `.v22-zoom-out` optical depth transitions across Z0..Z3).
 */
export function StudioStageContent({
  shutter,
  split,
  lens,
  zoom,
  studyDepth,
  zoomDir,
  graph,
  courseScope,
  focalNode,
  highlightedRefId,
  microVeilActive,
  probeOverride,
  solidCount,
  practicedCount,
  subjectMasteryMap,
  pendingReviewCards,
  dueRetestHooks,
  nextRetest,
  dailyCap,
  reviewedTodayCount,
  parkedQuestions,
  trail,
  missionAnchorNodeId,
  initialReviewExpanded,
  excludeDrillProblemIds,
  lastErrorSignature,
  marginTraces,
  courseMaterials,
  groundedSources,
  attempt,
  draft,
  closedActions,
  captureOpen,
  onExitCompare,
  onCompareNodes,
  onOpenCompanion,
  onOpenVmScratch,
  onSendSelectionToScratch,
  onCarryScratchToStudy,
  onAskDirector,
  onParkDoubt,
  onExposeExample,
  onAddMaterial,
  onToggleMaterial,
  onDeleteMaterial,
  onAddNote,
  onChangeStudyDepth,
  onToggleMicroVeil,
  onToggleTraceExpanded,
  onAddMarginStamp,
  onSelectFocal,
  onOpenCommandPalette,
  onEnterClosedBook,
  onOpenCapture,
  onCompleteReviewCard,
  onResetReview,
  onApplyDailyCap,
  onResolveDoubt,
}: StudioStageContentProps) {
  if (shutter.mode === "CLOSED_BOOK") {
    return (
      <ClosedBookShutter
        attempt={attempt}
        draft={draft}
        suppressPrimary={captureOpen}
        actions={closedActions}
      />
    );
  }

  const animClass = zoomDir === "in" ? "v22-zoom-in" : "v22-zoom-out";
  const stageKey = split.kind === "COMPARE_NODES" ? "COMPARE" : lens;

  return (
    <div key={stageKey} data-zoom-dir={zoomDir} className={animClass}>
      {split.kind === "COMPARE_NODES" || lens === "Z3_SOURCE_PROOF" ? (
        <SourceSplitLens
          graph={graph}
          focalNodeId={focalNode.id}
          split={split}
          highlightedRefId={highlightedRefId}
          activeSessionToken={attempt.problem?.sessionToken}
          uploadedMaterials={courseMaterials}
          groundedSources={groundedSources}
          probeOverride={probeOverride}
          onExitCompare={onExitCompare}
          onCompareNodes={onCompareNodes}
          onOpenCompanion={onOpenCompanion}
          onOpenVmScratch={onOpenVmScratch}
          onSendSelectionToScratch={onSendSelectionToScratch}
          onParkDoubt={onParkDoubt}
          onAddMaterial={onAddMaterial}
          onToggleMaterial={onToggleMaterial}
          onDeleteMaterial={onDeleteMaterial}
          onAddNote={(cue, body) => onAddNote(cue, body, "原书摘录")}
          onSelectFocal={onSelectFocal}
          onEnterClosedBook={onEnterClosedBook}
        />
      ) : lens === "Z2_LIVING_BOOK" ? (
        <LivingBookLens
          graph={graph}
          courseScope={courseScope}
          focalNodeId={focalNode.id}
          zoom={zoom}
          studyDepth={studyDepth}
          microVeilActive={microVeilActive}
          activeSessionToken={attempt.problem?.sessionToken}
          excludeDrillProblemIds={excludeDrillProblemIds}
          lastErrorSignature={lastErrorSignature}
          marginTraces={marginTraces}
          groundedSources={groundedSources}
          probeOverride={probeOverride}
          onChangeStudyDepth={onChangeStudyDepth}
          onToggleMicroVeil={onToggleMicroVeil}
          onToggleTraceExpanded={onToggleTraceExpanded}
          onSelectFocal={onSelectFocal}
          onOpenCommandPalette={onOpenCommandPalette}
          onOpenCompanion={onOpenCompanion}
          onOpenVmScratch={onOpenVmScratch}
          onSendSelectionToScratch={onSendSelectionToScratch}
          onAddMarginStamp={onAddMarginStamp}
          onSaveNote={onAddNote}
          onParkDoubt={onParkDoubt}
          onExposeExample={onExposeExample}
          onEnterClosedBook={onEnterClosedBook}
        />
      ) : (
        <CompassConstellationLens
          lens={lens}
          graph={graph}
          courseScope={courseScope}
          focalNodeId={focalNode.id}
          zoom={zoom}
          activeSessionToken={attempt.problem?.sessionToken}
          solidCount={solidCount}
          practicedCount={practicedCount}
          subjectMasteryMap={subjectMasteryMap}
          pendingReviewCards={pendingReviewCards}
          dueRetestHooks={dueRetestHooks}
          nextRetest={nextRetest}
          dailyCap={dailyCap}
          reviewedTodayCount={reviewedTodayCount}
          parkedQuestions={parkedQuestions}
          trail={trail}
          missionAnchorNodeId={missionAnchorNodeId}
          initialReviewExpanded={initialReviewExpanded}
          onCompleteReviewCard={onCompleteReviewCard}
          onResetReview={onResetReview}
          onApplyDailyCap={onApplyDailyCap}
          onSelectFocal={onSelectFocal}
          onCompareNodes={onCompareNodes}
          onOpenCommandPalette={onOpenCommandPalette}
          onCarryScratchToStudy={onCarryScratchToStudy}
          onEnterClosedBook={onEnterClosedBook}
          onOpenCapture={onOpenCapture}
          onResolveDoubt={onResolveDoubt}
          onAskDirector={onAskDirector}
        />
      )}
    </div>
  );
}
