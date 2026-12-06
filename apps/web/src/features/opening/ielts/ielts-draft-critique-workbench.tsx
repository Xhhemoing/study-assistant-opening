"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useOpeningLocale } from "../opening-copy";
import {
  IELTS_CRITERIA,
  IELTS_CRITERION_META,
  analyzeCrossDraftTransfer,
  countDraftWords,
  evaluateRevisedDraftDeterministically,
  getWritingDraftSource,
  getWritingTransferSource,
  isVerifiedWritingReceipt,
  type IeltsCriterion,
  type IeltsCrossDraftTransferReport,
  type IeltsEssayDraft,
  type IeltsRubricReceipt,
  type IeltsSpanEvidence,
} from "./domain-bridge";
import {
  formatDraftLabel,
  formatTemplateHitAdvice,
  formatTransferItemExplanation,
  formatUpgradeTargetGuidance,
  formatUpgradeTargetLabel,
  formatWritingCriterionSummary,
  formatWritingDisqualificationReason,
  formatWritingEpistemicReason,
  formatWritingPromptTaskType,
  formatWritingPromptTitle,
  formatWritingSpanDiagnosis,
  getIeltsCopy,
} from "./ielts-copy";
import {
  IELTS_WRITING_SPEAKING_FIXTURE,
  type IeltsWorkbenchFixture,
} from "./ielts-fixtures";
import {
  CRITERION_STYLES,
  EPISTEMIC_BADGE_META,
  TRANSFER_STATUS_META,
  buildExposedGuidanceMatcher,
  collectAssistedFingerprints,
  formatBandScore,
  formatTimeBox,
  getCriterionLabel,
  getEpistemicWritingLabel,
  getTransferStatusLabel,
  getUpgradeCategoryLabel,
  matchesAssistedFingerprint,
  matchesExposedGuidance,
  segmentParagraphWithSpans,
  type DraftViewMode,
} from "./workbench-model";

export type IeltsDraftCritiqueWorkbenchProps = {
  readonly fixture?: IeltsWorkbenchFixture;
  readonly initialView?: DraftViewMode;
  readonly initialDraft?: string;
  readonly demoFixtureMode?: boolean;
  readonly onRevisionEvaluated?: (payload: {
    readonly revisedDraft: IeltsEssayDraft;
    readonly receipt: IeltsRubricReceipt;
    readonly transferReport: IeltsCrossDraftTransferReport;
  }) => void;
};

const VIEW_TAB_IDS: readonly DraftViewMode[] = ["draft1", "draft2", "compare"];

function collectAllSpans(receipt: IeltsRubricReceipt): IeltsSpanEvidence[] {
  return IELTS_CRITERIA.flatMap((code) => receipt.criteria[code].evidenceSpans);
}

function draftIdentity(draft: IeltsEssayDraft) {
  return [draft.promptId, draft.draftId, draft.version, draft.basedOnVersion, draft.assisted, draft.paragraphs];
}

function draftEditorText(draft: IeltsEssayDraft): string {
  return draft.paragraphs.join("\n\n").replace(/\r\n?/gu, "\n");
}

function collectAssistedWritingSources(
  draft: IeltsEssayDraft,
  receipt: IeltsRubricReceipt,
): string[] {
  const sources: string[] = [];
  if (draft.assisted) {
    const text = draftEditorText(draft).trim();
    if (text) sources.push(text);
  }
  if (receipt.sourceDraft?.assisted) {
    const text = receipt.sourceDraft.paragraphs.join("\n\n").trim();
    if (text) sources.push(text);
  }
  return sources;
}

function collectReceiptUpgradeRewrites(receipt: IeltsRubricReceipt): string[] {
  const rewrites: string[] = [];
  for (const code of IELTS_CRITERIA) {
    for (const span of receipt.criteria[code].evidenceSpans) {
      if (span.upgradeRewrite.trim()) rewrites.push(span.upgradeRewrite);
    }
  }
  return rewrites;
}

function collectFixtureSampleSources(fixture: IeltsWorkbenchFixture): string[] {
  const sources: string[] = [];
  if (fixture.draft1.promptId === fixture.promptId) {
    const d1 = draftEditorText(fixture.draft1).trim();
    if (d1) sources.push(d1);
  }
  if (fixture.draft2.promptId === fixture.promptId) {
    const d2 = draftEditorText(fixture.draft2).trim();
    if (d2) sources.push(d2);
  }
  if (fixture.draft1Receipt.promptId === fixture.promptId) {
    sources.push(...collectReceiptUpgradeRewrites(fixture.draft1Receipt));
  }
  if (fixture.draft2Receipt.promptId === fixture.promptId) {
    sources.push(...collectReceiptUpgradeRewrites(fixture.draft2Receipt));
  }
  return sources;
}

function collectVisibleWritingGuidanceSources(
  fixture: IeltsWorkbenchFixture,
  receipt: IeltsRubricReceipt,
): string[] {
  const sources: string[] = [];
  if (fixture.draft1.promptId === fixture.promptId) {
    const d1 = draftEditorText(fixture.draft1).trim();
    if (d1) sources.push(d1);
  }
  if (
    fixture.draft1Receipt.promptId === fixture.promptId &&
    fixture.draft1Receipt.sourceDraft?.promptId === fixture.promptId
  ) {
    sources.push(...collectReceiptUpgradeRewrites(fixture.draft1Receipt));
  }
  if (
    receipt.promptId === fixture.promptId &&
    receipt.sourceDraft?.promptId === fixture.promptId
  ) {
    sources.push(...collectReceiptUpgradeRewrites(receipt));
  }
  return [...new Set(sources)];
}

function stableSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== "object" || Array.isArray(nested)) return nested;
    const record = nested as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  });
}

function evaluationFingerprint(
  fixture: IeltsWorkbenchFixture,
  draft: IeltsEssayDraft,
  receipt: IeltsRubricReceipt,
  report: IeltsCrossDraftTransferReport,
): string {
  return stableSerialize([
    fixture.promptId, fixture.promptTitleZh, fixture.promptStatementEn, fixture.promptTaskTypeLabel,
    fixture.targetWordCount, fixture.draft1, fixture.draft1Receipt, fixture.targets, draft, receipt, report,
  ]);
}

const PARAGRAPH_BREAK = /\n\s*\n+/u;

function normalizePromptRecord<T extends { readonly promptId: string }>(record: T): T {
  if (typeof record.promptId !== "string") return record;
  const promptId = record.promptId.trim();
  return promptId === record.promptId ? record : { ...record, promptId };
}

function normalizeWritingEvidence<T extends Pick<IeltsRubricReceipt, "sourceDraft" | "transferSource">>(
  evidence: T,
): T {
  const sourceDraft = evidence.sourceDraft && normalizePromptRecord(evidence.sourceDraft);
  let transferSource = evidence.transferSource;
  if (transferSource?.baseline) {
    const baseline = normalizePromptRecord(transferSource.baseline);
    if (baseline !== transferSource.baseline) transferSource = { ...transferSource, baseline };
  }
  return sourceDraft === evidence.sourceDraft && transferSource === evidence.transferSource
    ? evidence
    : { ...evidence, sourceDraft, transferSource };
}

export function IeltsDraftCritiqueWorkbench(props: IeltsDraftCritiqueWorkbenchProps) {
  const fixture = useMemo(() => {
    const incoming = props.fixture;
    if (!incoming) return undefined;
    // Session keys and saved evaluation comparisons share the same prompt IDs as the domain.
    return {
      ...normalizePromptRecord(incoming),
      draft1: normalizePromptRecord(incoming.draft1),
      draft2: normalizePromptRecord(incoming.draft2),
      draft1Receipt: normalizeWritingEvidence(normalizePromptRecord(incoming.draft1Receipt)),
      draft2Receipt: normalizeWritingEvidence(normalizePromptRecord(incoming.draft2Receipt)),
      transferReport: normalizeWritingEvidence(incoming.transferReport),
    };
  }, [props.fixture]);
  const isDemoPreview = props.demoFixtureMode === true;
  const promptBoundaryKey = JSON.stringify([
    isDemoPreview,
    fixture !== undefined,
    (fixture ?? IELTS_WRITING_SPEAKING_FIXTURE).promptId,
  ]);

  return <WritingWorkbenchPromptSession key={promptBoundaryKey} {...props} fixture={fixture} />;
}

function WritingWorkbenchPromptSession({
  fixture: providedFixture,
  initialView = "draft2",
  initialDraft,
  demoFixtureMode = false,
  onRevisionEvaluated,
}: IeltsDraftCritiqueWorkbenchProps) {
  const { locale } = useOpeningLocale();
  const copy = getIeltsCopy(locale).writing;
  const hasExternalFixture = providedFixture !== undefined;
  const fixture = providedFixture ?? IELTS_WRITING_SPEAKING_FIXTURE;
  const isDemoPreview = demoFixtureMode === true;
  const hasPromptMatchingDraft2 =
    fixture.draft2.promptId === fixture.promptId &&
    fixture.draft2Receipt.promptId === fixture.promptId &&
    fixture.draft2Receipt.sourceDraft !== undefined &&
    fixture.draft2Receipt.sourceDraft.promptId === fixture.promptId &&
    (fixture.draft2Receipt.transferSource === undefined ||
      fixture.draft2Receipt.evidenceSource !== "unassisted_cross_draft_transfer" ||
      fixture.draft2Receipt.transferSource.baseline.promptId === fixture.promptId) &&
    countDraftWords(fixture.draft2.paragraphs) > 0;
  const hasPreloadedSubmission =
    isDemoPreview || (hasExternalFixture && hasPromptMatchingDraft2);

  const attemptKey = JSON.stringify(
    hasPreloadedSubmission
      ? [
          isDemoPreview,
          hasExternalFixture,
          fixture.promptId,
          draftIdentity(fixture.draft1),
          draftIdentity(fixture.draft2),
          fixture.draft2Receipt.receiptId,
        ]
      : [
          isDemoPreview,
          hasExternalFixture,
          fixture.promptId,
          draftIdentity(fixture.draft1),
          initialDraft ?? "",
        ],
  );
  const tabsIdPrefix = useId();
  const tabRefs = useRef<Partial<Record<DraftViewMode, HTMLButtonElement | null>>>({});

  const [viewMode, setViewMode] = useState<DraftViewMode>(initialView);
  const [criterionFilter, setCriterionFilter] = useState<IeltsCriterion | "ALL">("ALL");
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);

  const authorityFingerprint = evaluationFingerprint(
    fixture,
    fixture.draft2,
    fixture.draft2Receipt,
    fixture.transferReport,
  );
  const authoritativeSubmissionFingerprint = stableSerialize([
    fixture.promptId,
    fixture.promptTitleZh,
    fixture.promptStatementEn,
    fixture.promptTaskTypeLabel,
    fixture.targetWordCount,
    fixture.draft1,
    fixture.targets,
    fixture.draft2,
    fixture.draft2Receipt,
    fixture.transferReport,
  ]);
  const authoritative = {
    promptId: fixture.promptId,
    attemptKey,
    authorityFingerprint,
    authoritativeSubmissionFingerprint,
    draft2: fixture.draft2,
    draft2Receipt: fixture.draft2Receipt,
    transferReport: fixture.transferReport,
  };
  const [evaluation, setEvaluation] = useState({
    ...authoritative,
    cachedFingerprint: hasPreloadedSubmission ? (authorityFingerprint as string | null) : null,
  });
  const { draft2, draft2Receipt, transferReport: savedReport } = evaluation;

  const authoritativeAssistedSources = hasPreloadedSubmission
    ? collectAssistedWritingSources(fixture.draft2, fixture.draft2Receipt)
    : [];
  const fixtureSampleSources = !hasExternalFixture && !isDemoPreview
    ? collectFixtureSampleSources(fixture)
    : [];
  const initialAssistedSources = [
    ...fixtureSampleSources,
    ...authoritativeAssistedSources,
  ];
  const initialAssistedFingerprints = collectAssistedFingerprints(initialAssistedSources);
  const authoritativeDraft2Text = hasPreloadedSubmission ? draftEditorText(fixture.draft2) : "";
  const initiallyLatched =
    hasPreloadedSubmission &&
    (fixture.draft2.assisted ||
      Boolean(fixture.draft2Receipt.sourceDraft?.assisted) ||
      matchesAssistedFingerprint(authoritativeDraft2Text, initialAssistedFingerprints));
  const initialRestoredGuidanceSources = hasPreloadedSubmission
    ? collectVisibleWritingGuidanceSources(fixture, fixture.draft2Receipt)
    : [];

  const [hasSubmitted, setHasSubmitted] = useState(hasPreloadedSubmission);
  const [hintsRevealed, setHintsRevealed] = useState(false);
  const [attemptAssistedLatched, setAttemptAssistedLatched] = useState(initiallyLatched);
  const [resetPastAuthorityFingerprint, setResetPastAuthorityFingerprint] = useState<string | null>(
    null,
  );
  const [composerOpen, setComposerOpen] = useState(!hasPreloadedSubmission);
  const [composerText, setComposerText] = useState(() =>
    hasPreloadedSubmission ? draftEditorText(fixture.draft2) : (initialDraft ?? ""),
  );
  const [composerAssisted, setComposerAssisted] = useState(() => initiallyLatched);
  const [composerNeedsText, setComposerNeedsText] = useState(false);
  const composerGuidanceId = `${tabsIdPrefix}-revision-guidance`;
  const [revisionCount, setRevisionCount] = useState(0);
  // Composer drafts captured locally while hints/assistance were active; evaluated baseline-aware
  // against unassistedBaselineTexts so revealing hints then resetting never poisons a prior
  // independent verified essay.
  const [localAssistedSources, setLocalAssistedSources] = useState<readonly string[]>(() => []);
  // Monotonic per-prompt history of explicitly revealed scaffold/exemplar guidance.
  // Never erased by same-prompt host prop refreshes before or after submission.
  const [revealedScaffoldSources, setRevealedScaffoldSources] = useState<readonly string[]>(() => []);
  // Monotonic per-prompt history of visible exemplar/critique guidance.
  // Seeded immediately from any initial/restored visible receipt on mount so copying a displayed
  // rewrite or baseline exemplar before reset is always detected as assisted.
  const [exposedGuidanceSources, setExposedGuidanceSources] = useState<readonly string[]>(
    () => initialRestoredGuidanceSources,
  );
  const [unassistedBaselineTexts, setUnassistedBaselineTexts] = useState<readonly string[]>(() =>
    hasPreloadedSubmission && !initiallyLatched && authoritativeDraft2Text.trim().length > 0
      ? [authoritativeDraft2Text]
      : [],
  );

  const isSyncedAuthority = evaluation.authorityFingerprint === authorityFingerprint;
  if (!isSyncedAuthority) {
    const samePrompt = evaluation.promptId === fixture.promptId;
    const hasLocalPromptSubmission =
      samePrompt &&
      hasSubmitted &&
      evaluation.draft2.promptId === fixture.promptId &&
      evaluation.draft2Receipt.promptId === fixture.promptId &&
      evaluation.draft2Receipt.sourceDraft !== undefined &&
      evaluation.draft2Receipt.sourceDraft.promptId === fixture.promptId;
    const isDraft1FeedbackOnlyRefresh =
      hasPreloadedSubmission &&
      revisionCount > 0 &&
      evaluation.authoritativeSubmissionFingerprint === authoritativeSubmissionFingerprint;
    const preserveLocalSubmission =
      evaluation.attemptKey === attemptKey &&
      hasLocalPromptSubmission &&
      (!hasPreloadedSubmission || isDraft1FeedbackOnlyRefresh);

    if (preserveLocalSubmission) {
      setEvaluation({
        ...evaluation,
        promptId: fixture.promptId,
        attemptKey,
        authorityFingerprint,
        authoritativeSubmissionFingerprint,
        cachedFingerprint: null,
      });
    } else {
      setEvaluation({ ...authoritative, cachedFingerprint: null });
      if (evaluation.attemptKey === attemptKey && !hasPreloadedSubmission && hasSubmitted) {
        setHasSubmitted(false);
        setComposerOpen(true);
      }
    }
    setComposerNeedsText(false);
    setSelectedSpanId(null);
    if (evaluation.attemptKey !== attemptKey) {
      const isOwnWriteBack =
        samePrompt &&
        revisionCount > 0 &&
        hasExternalFixture &&
        (fixture.draft2.draftId === evaluation.draft2.draftId ||
          fixture.draft2Receipt.receiptId === evaluation.draft2Receipt.receiptId);
      const isNewPreloadedAttempt =
        hasPreloadedSubmission &&
        fixture.draft2.draftId !== evaluation.draft2.draftId &&
        !isOwnWriteBack;
      const preserveActiveSession = samePrompt && !isNewPreloadedAttempt;
      const nextHintsRevealed = preserveActiveSession ? hintsRevealed : false;
      const nextLocalAssistedSources = preserveActiveSession ? localAssistedSources : [];
      const nextRevealedSources = samePrompt
        ? [
            ...new Set([
              ...revealedScaffoldSources,
              ...(nextHintsRevealed ? collectFixtureSampleSources(fixture) : []),
            ]),
          ]
        : [];
      const nextExposedSources = samePrompt
        ? [...new Set([...exposedGuidanceSources, ...initialRestoredGuidanceSources])]
        : initialRestoredGuidanceSources;
      const nextUnconditionalFingerprints = collectAssistedFingerprints(initialAssistedSources);
      const nextLatched = preserveActiveSession
        ? attemptAssistedLatched || initiallyLatched
        : initiallyLatched;
      const nextBaselines = samePrompt
        ? hasPreloadedSubmission && !nextLatched && authoritativeDraft2Text.trim().length > 0
          ? [...new Set([...unassistedBaselineTexts, authoritativeDraft2Text])]
          : unassistedBaselineTexts
        : hasPreloadedSubmission && !nextLatched && authoritativeDraft2Text.trim().length > 0
          ? [authoritativeDraft2Text]
          : [];
      const nextExposedMatcher = buildExposedGuidanceMatcher(
        [...new Set([...nextExposedSources, ...nextRevealedSources, ...nextLocalAssistedSources])],
        nextBaselines,
      );
      const nextComposerText = hasPreloadedSubmission
        ? draftEditorText(fixture.draft2)
        : preserveActiveSession && composerText.trim().length > 0
          ? composerText
          : (initialDraft ?? "");
      setLocalAssistedSources(nextLocalAssistedSources);
      setRevealedScaffoldSources(nextRevealedSources);
      setExposedGuidanceSources(nextExposedSources);
      setUnassistedBaselineTexts(nextBaselines);
      setAttemptAssistedLatched(nextLatched);
      setHintsRevealed(nextHintsRevealed);
      setHasSubmitted(hasPreloadedSubmission);
      if (!preserveActiveSession) {
        setResetPastAuthorityFingerprint(null);
      }
      setComposerText(nextComposerText);
      setComposerAssisted(
        nextLatched ||
          (preserveActiveSession && composerAssisted) ||
          matchesAssistedFingerprint(nextComposerText, nextUnconditionalFingerprints) ||
          matchesExposedGuidance(nextComposerText, nextExposedMatcher),
      );
      setViewMode(initialView);
      setCriterionFilter("ALL");
      setComposerOpen(!hasPreloadedSubmission);
      setRevisionCount(0);
    } else {
      if (hintsRevealed) {
        const refreshedScaffolds = collectFixtureSampleSources(fixture);
        if (refreshedScaffolds.some((src) => !revealedScaffoldSources.includes(src))) {
          setRevealedScaffoldSources([...new Set([...revealedScaffoldSources, ...refreshedScaffolds])]);
        }
      }
      if (hasPreloadedSubmission && authorityFingerprint !== resetPastAuthorityFingerprint) {
        if (initialRestoredGuidanceSources.some((src) => !exposedGuidanceSources.includes(src))) {
          setExposedGuidanceSources([...new Set([...exposedGuidanceSources, ...initialRestoredGuidanceSources])]);
        }
        if (
          !fixture.draft2.assisted &&
          !fixture.draft2Receipt.sourceDraft?.assisted &&
          authoritativeDraft2Text.trim().length > 0 &&
          !unassistedBaselineTexts.includes(authoritativeDraft2Text)
        ) {
          setUnassistedBaselineTexts([...unassistedBaselineTexts, authoritativeDraft2Text]);
        }
        if (fixture.draft2.assisted || Boolean(fixture.draft2Receipt.sourceDraft?.assisted)) {
          setAttemptAssistedLatched(true);
          setComposerAssisted(true);
        }
      }
    }
  }

  const currentlyVisibleGuidance = useMemo(
    () =>
      isSyncedAuthority && hasSubmitted
        ? collectVisibleWritingGuidanceSources(fixture, draft2Receipt)
        : [],
    [isSyncedAuthority, hasSubmitted, fixture, draft2Receipt],
  );
  if (isSyncedAuthority && hasSubmitted && currentlyVisibleGuidance.length > 0) {
    const missingGuidance = currentlyVisibleGuidance.filter(
      (source) => !exposedGuidanceSources.includes(source),
    );
    if (missingGuidance.length > 0) {
      setExposedGuidanceSources([...exposedGuidanceSources, ...missingGuidance]);
    }
  }

  const currentlyVisibleScaffolds = useMemo(
    () => (isSyncedAuthority && hintsRevealed ? collectFixtureSampleSources(fixture) : []),
    [isSyncedAuthority, hintsRevealed, fixture],
  );
  if (isSyncedAuthority && hintsRevealed && currentlyVisibleScaffolds.length > 0) {
    const missingScaffolds = currentlyVisibleScaffolds.filter(
      (source) => !revealedScaffoldSources.includes(source),
    );
    if (missingScaffolds.length > 0) {
      setRevealedScaffoldSources([...revealedScaffoldSources, ...missingScaffolds]);
    }
  }

  const stickyAssistedFingerprints = useMemo(
    () =>
      collectAssistedFingerprints([
        ...fixtureSampleSources,
        ...authoritativeAssistedSources,
        ...(hasSubmitted ? collectAssistedWritingSources(draft2, draft2Receipt) : []),
      ]),
    [fixtureSampleSources, authoritativeAssistedSources, hasSubmitted, draft2, draft2Receipt],
  );
  const allExposedGuidanceSources = useMemo(
    () => [
      ...new Set([
        ...exposedGuidanceSources,
        ...revealedScaffoldSources,
        ...localAssistedSources,
        ...currentlyVisibleGuidance,
        ...currentlyVisibleScaffolds,
      ]),
    ],
    [
      exposedGuidanceSources,
      revealedScaffoldSources,
      localAssistedSources,
      currentlyVisibleGuidance,
      currentlyVisibleScaffolds,
    ],
  );
  const exposedGuidanceMatcher = useMemo(
    () => buildExposedGuidanceMatcher(allExposedGuidanceSources, unassistedBaselineTexts),
    [allExposedGuidanceSources, unassistedBaselineTexts],
  );
  const draft2EffectivelyAssisted =
    attemptAssistedLatched ||
    (hasSubmitted && draft2.assisted) ||
    (hasSubmitted &&
      (matchesAssistedFingerprint(draftEditorText(draft2), stickyAssistedFingerprints) ||
        matchesExposedGuidance(draftEditorText(draft2), exposedGuidanceMatcher)));
  const isComposerMatchingAssistedText =
    matchesAssistedFingerprint(composerText, stickyAssistedFingerprints) ||
    matchesExposedGuidance(composerText, exposedGuidanceMatcher);
  const isComposerStickyAssisted = attemptAssistedLatched || isComposerMatchingAssistedText;
  const effectiveComposerAssisted = composerAssisted || isComposerStickyAssisted;

  const draftSource = stableSerialize(getWritingDraftSource(draft2));
  const transferSource = getWritingTransferSource(fixture.draft1, fixture.targets, fixture.promptStatementEn);
  const { promptStatement, ...legacyTransferSource } = transferSource;
  const currentTransferKey = stableSerialize(transferSource);
  const legacyTransferKey = stableSerialize(legacyTransferSource);
  const { transferReport, matchesSavedEvaluation } = useMemo(() => {
    const savedTransferKey = stableSerialize(savedReport.transferSource);
    const matchesReportDraft =
      savedReport.fromDraftId === fixture.draft1.draftId &&
      savedReport.toDraftId === draft2.draftId &&
      stableSerialize(savedReport.sourceDraft) === draftSource;
    const matchesCurrentReport = matchesReportDraft && savedTransferKey === currentTransferKey;
    return {
      transferReport: matchesCurrentReport
        ? savedReport
        : analyzeCrossDraftTransfer({
            draft1: fixture.draft1,
            draft2,
            targets: fixture.targets,
            promptStatement,
          }),
      matchesSavedEvaluation:
        matchesReportDraft &&
        (savedTransferKey === currentTransferKey || savedTransferKey === legacyTransferKey) &&
        stableSerialize(draft2Receipt.sourceDraft) === draftSource &&
        stableSerialize(draft2Receipt.transferSource) === savedTransferKey,
    };
  }, [
    fixture.draft1,
    fixture.targets,
    promptStatement,
    draft2,
    draft2Receipt,
    savedReport,
    draftSource,
    currentTransferKey,
    legacyTransferKey,
  ]);
  const activeDraft = viewMode === "draft1" ? fixture.draft1 : draft2;
  const activeReceipt = viewMode === "draft1" ? fixture.draft1Receipt : draft2Receipt;
  const activeDraftAssisted = viewMode === "draft1" ? activeDraft.assisted : draft2EffectivelyAssisted;
  const receiptPromptStatement = activeReceipt.promptStatement;
  const transferPromptStatement = activeReceipt.transferSource?.promptStatement;
  const verifiedForCurrentPrompt = useMemo(() =>
    activeReceipt.epistemicStatus === "rubric_verified_evidence" && isVerifiedWritingReceipt(activeReceipt, {
      expectedPromptId: fixture.promptId,
      expectedDraftId: activeDraft.draftId,
      promptStatement,
    }),
  [activeReceipt, activeDraft.draftId, fixture.promptId, promptStatement]);
  const canShowVerifiedReceipt =
    !isDemoPreview &&
    hasSubmitted &&
    verifiedForCurrentPrompt &&
    !activeDraftAssisted &&
    activeDraft.promptId === fixture.promptId &&
    activeReceipt.sourceDraft !== undefined &&
    activeReceipt.draftVersion === activeDraft.version &&
    (viewMode === "draft1"
      ? promptStatement !== undefined &&
        (receiptPromptStatement?.trim() === promptStatement || transferPromptStatement?.trim() === promptStatement) &&
        stableSerialize(activeReceipt.sourceDraft) === stableSerialize(getWritingDraftSource(activeDraft))
      : matchesSavedEvaluation && transferReport.summary.masteryQualified);
  const epistemicStatus =
    activeReceipt.epistemicStatus === "rubric_verified_evidence" && !canShowVerifiedReceipt
      ? "practice_feedback"
      : activeReceipt.epistemicStatus;
  const epistemicMeta = EPISTEMIC_BADGE_META[epistemicStatus];

  const activeWordCount = useMemo(() => {
    if (!hasSubmitted) {
      return viewMode === "draft1" && hintsRevealed
        ? countDraftWords(fixture.draft1.paragraphs)
        : countDraftWords(composerText.split(PARAGRAPH_BREAK));
    }
    return countDraftWords(activeDraft.paragraphs);
  }, [hasSubmitted, hintsRevealed, viewMode, fixture.draft1.paragraphs, composerText, activeDraft.paragraphs]);

  const visibleCriteria = useMemo(
    () =>
      criterionFilter === "ALL"
        ? IELTS_CRITERIA
        : IELTS_CRITERIA.filter((code) => code === criterionFilter),
    [criterionFilter],
  );

  const tabDomId = (mode: DraftViewMode) => `${tabsIdPrefix}-tab-${mode}`;
  const panelDomId = (mode: DraftViewMode) => `${tabsIdPrefix}-panel-${mode}`;

  function activateTab(mode: DraftViewMode, moveFocus = false) {
    setViewMode(mode);
    setSelectedSpanId(null);
    if (moveFocus) {
      tabRefs.current[mode]?.focus();
    }
  }

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    if (event.nativeEvent.isComposing) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % VIEW_TAB_IDS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + VIEW_TAB_IDS.length) % VIEW_TAB_IDS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = VIEW_TAB_IDS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = VIEW_TAB_IDS[nextIndex];
      if (targetTab) {
        activateTab(targetTab, true);
      }
    }
  }

  function handleRevealScaffold() {
    const sampleSources = collectFixtureSampleSources(fixture);
    const currentTrimmed = composerText.trim();
    setHintsRevealed(true);
    setAttemptAssistedLatched(true);
    setComposerAssisted(true);
    if (sampleSources.length > 0) {
      setRevealedScaffoldSources((current) => [...new Set([...current, ...sampleSources])]);
    }
    if (currentlyVisibleGuidance.length > 0) {
      setExposedGuidanceSources((current) => [...new Set([...current, ...currentlyVisibleGuidance])]);
    }
    if (currentTrimmed) {
      setLocalAssistedSources((current) => [...new Set([...current, currentTrimmed])]);
    }
  }

  function handleAnalyzeRevision() {
    const paragraphs = composerText.split(PARAGRAPH_BREAK);
    const mergedExposedSources = [
      ...new Set([...allExposedGuidanceSources, ...currentlyVisibleGuidance]),
    ];
    const activeExposedMatcher =
      mergedExposedSources.length > allExposedGuidanceSources.length
        ? buildExposedGuidanceMatcher(mergedExposedSources, unassistedBaselineTexts)
        : exposedGuidanceMatcher;
    const nextAssisted =
      isDemoPreview ||
      composerAssisted ||
      attemptAssistedLatched ||
      matchesAssistedFingerprint(composerText, stickyAssistedFingerprints) ||
      matchesExposedGuidance(composerText, activeExposedMatcher);
    const promptBoundDraftId =
      fixture.draft2.promptId === fixture.promptId
        ? fixture.draft2.draftId
        : `${fixture.promptId}-draft-2`;
    const baseDraft: IeltsEssayDraft = hasSubmitted
      ? draft2
      : {
          ...fixture.draft2,
          promptId: fixture.promptId,
          draftId: promptBoundDraftId,
          version: Math.max(2, fixture.draft1.version + 1),
          basedOnVersion: fixture.draft1.version,
          paragraphs: [],
          assisted: false,
          timeSpentSeconds: 0,
        };
    const composerDraft = { ...baseDraft, paragraphs, assisted: nextAssisted };
    const fingerprint = evaluationFingerprint(
      fixture,
      composerDraft,
      draft2Receipt,
      savedReport,
    );
    if (hasSubmitted && matchesSavedEvaluation && fingerprint === evaluation.cachedFingerprint) {
      setComposerNeedsText(false);
      activateTab("draft2");
      return;
    }

    const nextCount = revisionCount + 1;
    const updatedDraft: IeltsEssayDraft = {
      ...composerDraft,
      promptId: fixture.promptId,
      draftId: `${promptBoundDraftId}-rev-${nextCount}`,
      version: Math.max(2, baseDraft.version),
      createdAt: new Date().toISOString(),
    };

    const evaluated = evaluateRevisedDraftDeterministically({
      baselineDraft: fixture.draft1,
      revisedDraft: updatedDraft,
      targets: fixture.targets,
      promptStatement: fixture.promptStatementEn,
      receiptId: `receipt-live-${nextCount}`,
    });

    if (!evaluated.ok) {
      setComposerNeedsText(true);
      return;
    }

    setComposerNeedsText(false);
    setHasSubmitted(true);
    setRevisionCount(nextCount);
    if (updatedDraft.assisted) {
      setAttemptAssistedLatched(true);
      setComposerAssisted(true);
      const trimmedSource = composerText.trim();
      if (trimmedSource) {
        setLocalAssistedSources((current) => [...new Set([...current, trimmedSource])]);
      }
    }
    // Monotonically latch all newly displayed critique rewrites and unlocked baseline exemplars
    // so any subsequent edit or reset retry that copies them is marked assisted.
    const newlyVisibleGuidance = collectVisibleWritingGuidanceSources(fixture, evaluated.receipt);
    setExposedGuidanceSources((current) => [
      ...new Set([...current, ...currentlyVisibleGuidance, ...newlyVisibleGuidance]),
    ]);
    if (!updatedDraft.assisted && composerText.trim().length > 0) {
      setUnassistedBaselineTexts((current) =>
        current.includes(composerText) ? current : [...current, composerText],
      );
    }
    setEvaluation({
      ...authoritative,
      draft2: updatedDraft,
      draft2Receipt: evaluated.receipt,
      transferReport: evaluated.transferReport,
      cachedFingerprint: evaluationFingerprint(
        fixture,
        updatedDraft,
        evaluated.receipt,
        evaluated.transferReport,
      ),
    });
    activateTab("draft2");
    onRevisionEvaluated?.({
      revisedDraft: updatedDraft,
      receipt: evaluated.receipt,
      transferReport: evaluated.transferReport,
    });
  }

  function handleResetForFreshAttempt() {
    if (isDemoPreview) {
      setEvaluation({
        ...authoritative,
        cachedFingerprint:
          evaluation.cachedFingerprint === authorityFingerprint ? authorityFingerprint : null,
      });
      setComposerText(draftEditorText(fixture.draft2));
      setComposerAssisted(fixture.draft2.assisted);
      setAttemptAssistedLatched(fixture.draft2.assisted);
      setComposerNeedsText(false);
      setSelectedSpanId(null);
      return;
    }
    // Preserve unassistedBaselineTexts and keep exposed/revealed guidance in their baseline-aware
    // lists so retyping an earlier independent essay with benign edits is never falsely marked assisted,
    // while copying any novel exposed rewrite, baseline exemplar, revealed scaffold, or prior assisted
    // draft still locks assistance.
    if (currentlyVisibleGuidance.length > 0) {
      setExposedGuidanceSources((current) => [...new Set([...current, ...currentlyVisibleGuidance])]);
    }
    if (hintsRevealed) {
      const sampleSources = collectFixtureSampleSources(fixture);
      if (sampleSources.length > 0) {
        setRevealedScaffoldSources((current) => [...new Set([...current, ...sampleSources])]);
      }
    }
    if (hintsRevealed || attemptAssistedLatched || effectiveComposerAssisted) {
      const currentTrimmed = composerText.trim();
      if (currentTrimmed) {
        setLocalAssistedSources((current) => [...new Set([...current, currentTrimmed])]);
      }
    }
    setHasSubmitted(false);
    setHintsRevealed(false);
    setAttemptAssistedLatched(false);
    setComposerAssisted(false);
    setComposerText("");
    setComposerNeedsText(false);
    setSelectedSpanId(null);
    setComposerOpen(true);
    setResetPastAuthorityFingerprint(authorityFingerprint);
    activateTab("draft2");
  }

  return (
    <section
      aria-label={copy.sectionAria}
      className="mx-auto w-full max-w-6xl space-y-6 rounded-panel bg-bg p-4 text-text sm:p-6"
    >
      {/* Studio Desk Header */}
      <header className="rounded-panel border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-cap font-medium tracking-wide text-text-2">
              {formatWritingPromptTaskType(fixture.promptTaskTypeLabel, locale)}
            </p>
            <h1 className="text-display font-semibold text-text">
              {formatWritingPromptTitle(fixture.promptTitleZh, fixture.promptId, locale)}
            </h1>
            <p className="rounded-tile border border-line bg-surface-2/70 px-4 py-3 font-reading text-read text-text">
              {fixture.promptStatementEn}
            </p>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-2">
            {hasSubmitted ? (
              <>
                <div className="flex items-baseline gap-2 rounded-tile border border-line bg-surface-2/60 px-4 py-2.5">
                  <span className="text-meta text-text-2">
                    {isDemoPreview ? copy.sampleBandLabel : copy.estimatedBandLabel}
                  </span>
                  <span
                    data-overall-band
                    className="text-display font-semibold tabular-nums text-text"
                  >
                    Band {formatBandScore(activeReceipt.overallBand)}
                  </span>
                </div>

                <div
                  data-epistemic-badge={epistemicStatus}
                  data-demo-preview={isDemoPreview ? "true" : undefined}
                  className={`inline-flex items-center gap-2 rounded-pill border px-3 py-1 text-meta font-medium ${epistemicMeta.badgeClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`size-2 rounded-pill ${epistemicMeta.dotClass}`}
                  />
                  <span>
                    {isDemoPreview
                      ? copy.demoPreviewBadge
                      : getEpistemicWritingLabel(epistemicStatus, locale)}
                  </span>
                </div>
              </>
            ) : (
              <div
                data-submission-state="unsubmitted"
                className="inline-flex items-center gap-2 rounded-pill border border-line-strong bg-surface-2 px-3 py-1.5 text-meta font-medium text-text-2"
              >
                <span aria-hidden="true" className="size-2 rounded-pill bg-text-3" />
                <span>
                  {attemptAssistedLatched
                    ? copy.unsubmittedAssistedBadge
                    : copy.unsubmittedIndependentBadge}
                </span>
              </div>
            )}
          </div>
        </div>

        <p className="mt-3 border-t border-line pt-3 text-meta text-text-2">
          {!hasSubmitted
            ? attemptAssistedLatched
              ? copy.unsubmittedAssistedNotice
              : copy.unsubmittedIndependentNotice
            : isDemoPreview
              ? copy.demoPreviewNotice
              : epistemicStatus === activeReceipt.epistemicStatus
                ? formatWritingEpistemicReason(activeReceipt, epistemicStatus, locale)
                : activeDraftAssisted
                  ? copy.assistedFallbackNotice
                  : formatWritingDisqualificationReason(
                      transferReport.summary.disqualificationReason,
                      locale,
                    ) ?? copy.transferUpdatedNotice}
        </p>
      </header>

      {/* Asymmetric Dual-Column Studio Desk Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.95fr)]">
        {/* Left Column: Multi-Draft Manuscript & Inline Revision */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-tile border border-line bg-surface px-4 py-3 shadow-card">
            <div
              role="tablist"
              aria-label={copy.tablistAria}
              className="inline-flex items-center gap-1 rounded-pill bg-surface-2 p-1"
            >
              {VIEW_TAB_IDS.map((tabId, index) => {
                const selected = viewMode === tabId;
                return (
                  <button
                    key={tabId}
                    ref={(node) => {
                      tabRefs.current[tabId] = node;
                    }}
                    id={tabDomId(tabId)}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={panelDomId(tabId)}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => activateTab(tabId)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={`rounded-pill px-3.5 py-1.5 text-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                      selected
                        ? "bg-surface text-text shadow-card"
                        : "text-text-2 hover:text-text"
                    }`}
                  >
                    {copy.viewTabs[tabId]}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-meta tabular-nums">
              <span
                data-word-count
                className={`rounded-pill border px-3 py-1 ${
                  activeWordCount >= fixture.targetWordCount
                    ? "border-accent/30 bg-accent-soft text-accent"
                    : "border-warn/30 bg-warn-soft text-warn"
                }`}
              >
                {copy.wordCountSummary(activeWordCount, fixture.targetWordCount)}
              </span>
              {hasSubmitted && (
                <span
                  data-time-box
                  className="rounded-pill border border-line bg-surface-2 px-3 py-1 text-text-2"
                >
                  {copy.timeBoxPrefix}{" "}
                  {formatTimeBox(
                    activeDraft.timeSpentSeconds,
                    activeDraft.timeBoxSeconds,
                    locale,
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Criterion Highlight Filter Bar (single-draft mode) */}
          {viewMode !== "compare" && (
            <div
              role="group"
              aria-label={copy.criterionFilterAria}
              className="flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                aria-pressed={criterionFilter === "ALL"}
                onClick={() => setCriterionFilter("ALL")}
                className={`rounded-pill border px-3 py-1 text-meta transition-colors ${
                  criterionFilter === "ALL"
                    ? "border-ink bg-ink text-on-ink font-medium"
                    : "border-line bg-surface text-text-2 hover:text-text"
                }`}
              >
                {copy.allCriteriaLabel}
              </button>
              {IELTS_CRITERIA.map((code) => {
                const style = CRITERION_STYLES[code];
                const active = criterionFilter === code;
                return (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setCriterionFilter((prev) => (prev === code ? "ALL" : code))
                    }
                    className={`rounded-pill border px-3 py-1 text-meta transition-colors ${
                      active ? style.activeChipClass : style.chipClass
                    }`}
                  >
                    {code} · {getCriterionLabel(code, locale)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Manuscript Paper Sheets & Comparison Tabpanels (all 3 mounted for valid aria-controls) */}
          {(["draft1", "draft2"] as const).map((sheetMode) => {
            const isActiveSheet = viewMode === sheetMode;
            const hasPromptBoundDraft2 =
              isDemoPreview ||
              (draft2.promptId === fixture.promptId &&
                draft2Receipt.promptId === fixture.promptId &&
                draft2Receipt.sourceDraft !== undefined &&
                draft2Receipt.sourceDraft.promptId === fixture.promptId);

            if ((!hasSubmitted || !hasPromptBoundDraft2) && !isDemoPreview && sheetMode === "draft2") {
              return (
                <article
                  key={sheetMode}
                  id={panelDomId(sheetMode)}
                  role="tabpanel"
                  aria-labelledby={tabDomId(sheetMode)}
                  hidden={!isActiveSheet}
                  tabIndex={isActiveSheet ? 0 : -1}
                  className="rounded-panel border border-dashed border-line-strong bg-surface p-6 shadow-card focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <p className="text-ui font-medium text-text">{copy.draft2GatedTitle}</p>
                  <p className="mt-1.5 text-meta text-text-2">
                    {copy.draft2GatedBody}
                  </p>
                </article>
              );
            }

            if (!hasSubmitted && !isDemoPreview && !hintsRevealed && sheetMode === "draft1") {
              return (
                <article
                  key={sheetMode}
                  id={panelDomId(sheetMode)}
                  role="tabpanel"
                  aria-labelledby={tabDomId(sheetMode)}
                  hidden={!isActiveSheet}
                  tabIndex={isActiveSheet ? 0 : -1}
                  data-draft1-gated="true"
                  className="rounded-panel border border-dashed border-line-strong bg-surface p-6 shadow-card focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <p className="text-ui font-medium text-text">{copy.draft1GatedTitle}</p>
                  <p className="mt-1.5 text-meta text-text-2">
                    {copy.draft1GatedBody}
                  </p>
                </article>
              );
            }

            const sheetDraft = sheetMode === "draft1" ? fixture.draft1 : draft2;
            const sheetReceipt =
              sheetMode === "draft1" ? fixture.draft1Receipt : draft2Receipt;
            const sheetSpans = hasSubmitted ? collectAllSpans(sheetReceipt) : [];

            return (
              <article
                key={sheetMode}
                id={panelDomId(sheetMode)}
                role="tabpanel"
                aria-labelledby={tabDomId(sheetMode)}
                hidden={!isActiveSheet}
                tabIndex={isActiveSheet ? 0 : -1}
                className="rounded-panel border border-line bg-surface p-6 shadow-card focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
                  <div className="flex items-center gap-2">
                    <span className="rounded-pill bg-surface-2 px-2.5 py-0.5 text-cap font-medium text-text">
                      {formatDraftLabel(sheetDraft.label, sheetMode, locale)}
                    </span>
                    <span className="text-meta text-text-2">
                      {(sheetMode === "draft1" ? sheetDraft.assisted : draft2EffectivelyAssisted)
                        ? copy.draftAssistedTag
                        : copy.draftIndependentTag}
                    </span>
                  </div>
                  <span className="text-cap text-text-3">
                    {hasSubmitted ? copy.sheetHintSubmitted : copy.sheetHintBaseline}
                  </span>
                </div>

                <div className="space-y-5 font-reading text-read leading-7 text-text">
                  {sheetDraft.paragraphs.map((paragraph, pIndex) => {
                    const paragraphSpans = sheetSpans.filter(
                      (span) => span.paragraphIndex === pIndex,
                    );
                    const segments = segmentParagraphWithSpans(
                      paragraph,
                      paragraphSpans,
                      criterionFilter,
                    );

                    return (
                      <div key={`${sheetDraft.draftId}-p-${pIndex}`} className="flex gap-3">
                        <span className="mt-1 shrink-0 font-mono text-cap tabular-nums text-text-3">
                          P{pIndex + 1}
                        </span>
                        <p className="min-w-0 flex-1">
                          {segments.map((segment, segIdx) => {
                            if (segment.kind === "text") {
                              return <span key={segIdx}>{segment.text}</span>;
                            }
                            const style = CRITERION_STYLES[segment.span.criterion];
                            const isSelected = selectedSpanId === segment.span.id;
                            return (
                              <button
                                key={segment.span.id}
                                type="button"
                                data-span-id={segment.span.id}
                                data-criterion={segment.span.criterion}
                                aria-pressed={isSelected}
                                onClick={() =>
                                  setSelectedSpanId((prev) =>
                                    prev === segment.span.id ? null : segment.span.id,
                                  )
                                }
                                className={`inline cursor-pointer rounded-sm px-0.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                                  isSelected ? style.activeMarkClass : style.markClass
                                }`}
                              >
                                {segment.text}
                                <sup className="ml-0.5 font-sans text-micro font-semibold">
                                  {segment.span.criterion}
                                </sup>
                              </button>
                            );
                          })}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}

          <section
            id={panelDomId("compare")}
            role="tabpanel"
            aria-labelledby={tabDomId("compare")}
            hidden={viewMode !== "compare"}
            tabIndex={viewMode === "compare" ? 0 : -1}
            className="space-y-3 rounded-panel border border-line bg-surface p-5 shadow-card focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-ui-lg font-semibold text-text">{copy.compareHeading}</h2>
              <span className="text-meta text-text-2">
                {hasSubmitted
                  ? copy.compareCountSummary(transferReport.paragraphDiffs.length)
                  : copy.comparePendingSubtitle}
              </span>
            </div>

            {hasSubmitted ? (
              <div className="space-y-4">
                {transferReport.paragraphDiffs.map((diff) => (
                  <div
                    key={diff.paragraphIndex}
                    className="rounded-tile border border-line bg-bg p-4"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-cap font-semibold text-text-2">
                          P{diff.paragraphIndex + 1}
                        </span>
                        <span className="rounded-pill border border-line bg-surface px-2.5 py-0.5 text-cap text-text-2">
                          {copy.diffStatus[diff.status]}
                        </span>
                      </div>
                      <span className="text-cap tabular-nums text-text-2">
                        {copy.compareWordDelta(diff.wordDelta)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-ctl border border-line bg-surface p-3">
                        <p className="mb-1.5 text-cap font-medium text-text-3">
                          {copy.compareDraft1Label}
                        </p>
                        <p className="font-reading text-ui-lg leading-6 text-text-2">
                          {diff.draft1Text || copy.compareDraft1Empty}
                        </p>
                      </div>
                      <div className="rounded-ctl border border-accent/25 bg-surface p-3">
                        <p className="mb-1.5 text-cap font-medium text-accent">
                          {copy.compareDraft2Label}
                        </p>
                        <p className="font-reading text-ui-lg leading-6 text-text">
                          {diff.draft2Text || copy.compareDraft2Empty}
                        </p>
                      </div>
                    </div>

                    {diff.addedTerms.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-cap text-text-3">
                          {copy.compareAddedTermsLabel}
                        </span>
                        {diff.addedTerms.slice(0, 6).map((term) => (
                          <span
                            key={term}
                            className="rounded-pill border border-accent/25 bg-accent-soft px-2 py-0.5 text-cap text-accent"
                          >
                            {term}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-meta text-text-2">
                {copy.compareEmptyBody}
              </p>
            )}
          </section>

          {/* Inline Revision Composer */}
          <section
            aria-label={copy.composerSectionAria}
            className="rounded-panel border border-line bg-surface p-5 shadow-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-ui-lg font-semibold text-text">{copy.composerHeading}</h2>
                <p className="text-meta text-text-2">
                  {copy.composerSubtitle}
                </p>
              </div>
              <button
                type="button"
                aria-expanded={composerOpen}
                onClick={() => setComposerOpen((prev) => !prev)}
                className="rounded-pill border border-line-strong bg-surface px-3.5 py-1.5 text-meta font-medium text-text hover:bg-surface-2"
              >
                {composerOpen ? copy.composerClose : copy.composerOpen}
              </button>
            </div>

            {composerOpen && (
              <div className="mt-4 space-y-3 border-t border-line pt-4">
                <label className="block space-y-1.5">
                  <span className="text-meta font-medium text-text-2">
                    {copy.composerLabel}
                  </span>
                  <textarea
                    aria-label={copy.composerTextareaAria}
                    aria-invalid={composerNeedsText || undefined}
                    aria-describedby={composerNeedsText ? composerGuidanceId : undefined}
                    rows={8}
                    value={composerText}
                    placeholder={copy.composerPlaceholder(fixture.targetWordCount)}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      const mergedExposedSources =
                        currentlyVisibleGuidance.length > 0
                          ? [...new Set([...allExposedGuidanceSources, ...currentlyVisibleGuidance])]
                          : allExposedGuidanceSources;
                      if (currentlyVisibleGuidance.some((s) => !exposedGuidanceSources.includes(s))) {
                        setExposedGuidanceSources((current) => [
                          ...new Set([...current, ...currentlyVisibleGuidance]),
                        ]);
                      }
                      const activeExposedMatcher =
                        mergedExposedSources.length > allExposedGuidanceSources.length
                          ? buildExposedGuidanceMatcher(
                              mergedExposedSources,
                              unassistedBaselineTexts,
                            )
                          : exposedGuidanceMatcher;
                      if (
                        matchesAssistedFingerprint(nextValue, stickyAssistedFingerprints) ||
                        matchesExposedGuidance(nextValue, activeExposedMatcher)
                      ) {
                        setAttemptAssistedLatched(true);
                        setComposerAssisted(true);
                      }
                      setComposerText(nextValue);
                      setComposerNeedsText(false);
                    }}
                    className="block w-full rounded-ctl border border-line-strong bg-bg px-3.5 py-2.5 font-reading text-read leading-6 text-text placeholder:text-text-3 focus:border-text focus:outline-none"
                  />
                </label>
                {composerNeedsText && (
                  <p id={composerGuidanceId} role="alert" className="text-meta text-danger">
                    {copy.composerEmptyError}
                  </p>
                )}

                {!isDemoPreview && !hasSubmitted && (
                  <div className="space-y-2 rounded-ctl border border-line bg-surface-2/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-cap text-text-2">
                        {copy.scaffoldPrompt}
                      </span>
                      <button
                        type="button"
                        data-reveal-scaffold
                        disabled={hintsRevealed}
                        onClick={handleRevealScaffold}
                        className="rounded-pill border border-line-strong bg-surface px-3 py-1 text-cap font-medium text-text hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {hintsRevealed
                          ? copy.scaffoldRevealedButton
                          : copy.scaffoldRevealButton}
                      </button>
                    </div>

                    {hintsRevealed && (
                      <div
                        data-writing-scaffold="true"
                        className="space-y-2 border-t border-line pt-2.5 text-meta"
                      >
                        <p className="text-cap font-medium text-warn">
                          {copy.scaffoldRevealedNotice}
                        </p>
                        <ul className="space-y-1.5 text-text-2">
                          {fixture.targets.map((target) => (
                            <li key={target.id}>
                              <strong className="font-medium text-text">
                                {formatUpgradeTargetLabel(target, locale)}
                                {copy.scaffoldTargetSeparator}
                              </strong>
                              {formatUpgradeTargetGuidance(target, locale)}
                            </li>
                          ))}
                        </ul>
                        <div className="space-y-1.5 border-t border-line pt-2">
                          <p className="text-cap font-medium text-text-3">
                            {copy.scaffoldRewritesHeading}
                          </p>
                          {IELTS_CRITERIA.flatMap((code) =>
                            fixture.draft1Receipt.criteria[code].evidenceSpans.map((span) => (
                              <p
                                key={span.id}
                                data-exemplar-rewrite={span.id}
                                className="font-reading text-meta text-text"
                              >
                                <span className="mr-1.5 font-sans text-cap font-semibold text-accent">
                                  {code}
                                </span>
                                {span.upgradeRewrite}
                              </p>
                            )),
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label
                    className={`inline-flex items-center gap-2 text-meta text-text-2 ${
                      isComposerStickyAssisted ? "cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={effectiveComposerAssisted}
                      disabled={isComposerStickyAssisted}
                      onChange={(event) => {
                        if (isComposerStickyAssisted) return;
                        setComposerAssisted(event.target.checked);
                      }}
                      className="size-4 accent-ink disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <span>
                      {isComposerStickyAssisted
                        ? copy.assistedCheckboxSticky
                        : copy.assistedCheckboxNormal}
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-reset-attempt
                      onClick={handleResetForFreshAttempt}
                      className="rounded-pill px-3 py-1.5 text-meta text-text-2 hover:bg-surface-2 hover:text-text"
                    >
                      {isDemoPreview ? copy.resetDemoButton : copy.resetAttemptButton}
                    </button>
                    <button
                      type="button"
                      data-submit-writing
                      onClick={handleAnalyzeRevision}
                      className="rounded-pill bg-ink px-4 py-1.5 text-meta font-medium text-on-ink hover:bg-ink/90"
                    >
                      {hasSubmitted ? copy.reanalyzeButton : copy.submitEvaluateButton}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Right Column: 4-Dimension Official Rubric Evidence & Cross-Draft Transfer Checklist */}
        <aside className="space-y-4">
          {/* 4-Dimension Quick Band Strip */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
            {IELTS_CRITERIA.map((code) => {
              const assessment = activeReceipt.criteria[code];
              const style = CRITERION_STYLES[code];
              const isSelected = criterionFilter === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() =>
                    setCriterionFilter((prev) => (prev === code ? "ALL" : code))
                  }
                  className={`flex items-center justify-between rounded-tile border px-3.5 py-2.5 text-left transition-colors ${
                    isSelected
                      ? style.activeChipClass
                      : "border-line bg-surface hover:border-line-strong"
                  }`}
                >
                  <div>
                    <p className="text-cap font-semibold text-text">{code}</p>
                    <p className="text-cap text-text-2">{getCriterionLabel(code, locale)}</p>
                  </div>
                  <span className="text-title font-semibold tabular-nums text-text">
                    {hasSubmitted ? formatBandScore(assessment.band) : "—"}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Memorized Template Warning Banner */}
          {hasSubmitted && activeReceipt.memorizedTemplateFlags.length > 0 && (
            <section
              role="alert"
              aria-label={copy.templateAlertAria}
              className="space-y-2 rounded-tile border border-danger/30 bg-danger-soft p-4 text-danger"
            >
              <p className="text-ui font-semibold">
                {copy.templateAlertHeading(activeReceipt.memorizedTemplateFlags.length)}
              </p>
              <ul className="space-y-1.5 text-meta">
                {activeReceipt.memorizedTemplateFlags.map((hit, index) => (
                  <li key={`${hit.phrase}-${index}`}>
                    <span className="font-mono font-semibold">
                      P{hit.paragraphIndex + 1} · &ldquo;{hit.phrase}&rdquo;
                    </span>
                    {copy.templateAdviceSeparator}
                    {formatTemplateHitAdvice(hit, locale)}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 4-Dimension Structured Evidence Cards */}
          <section aria-label={copy.rubricSectionAria} className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-ui-lg font-semibold text-text">
                {copy.rubricHeading}
              </h2>
              <span className="text-cap text-text-3">
                {hasSubmitted ? copy.rubricSubtitleSubmitted : copy.rubricSubtitlePending}
              </span>
            </div>

            {visibleCriteria.map((code) => {
              const assessment = activeReceipt.criteria[code];
              const style = CRITERION_STYLES[code];
              return (
                <article
                  key={code}
                  data-criterion-card={code}
                  className="overflow-hidden rounded-tile border border-line bg-surface shadow-card"
                >
                  <div className={`h-1 w-full ${style.accentBarClass}`} />
                  <div className="space-y-3 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-pill border px-2 py-0.5 text-cap font-semibold ${style.badgeClass}`}
                        >
                          {code}
                        </span>
                        <h3 className="text-ui font-semibold text-text">
                          {locale === "en" ? (
                            style.officialName
                          ) : (
                            <>
                              {style.zhLabel}
                              <span className="ml-1.5 font-normal text-text-3">
                                {style.officialName}
                              </span>
                            </>
                          )}
                        </h3>
                      </div>
                      {hasSubmitted && (
                        <span className="text-ui-lg font-semibold tabular-nums text-text">
                          Band {formatBandScore(assessment.band)}
                        </span>
                      )}
                    </div>

                    {hasSubmitted ? (
                      <>
                        <p className="text-meta text-text-2">
                          {formatWritingCriterionSummary(code, assessment, locale)}
                        </p>

                        <div className="space-y-2.5">
                          {assessment.evidenceSpans.map((span) => {
                            const isFocused = selectedSpanId === span.id;
                            return (
                              <div
                                key={span.id}
                                className={`rounded-ctl border p-3 transition-colors ${
                                  isFocused
                                    ? "border-text bg-surface-2"
                                    : "border-line bg-bg"
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (viewMode === "compare") setViewMode("draft2");
                                    setSelectedSpanId(span.id);
                                  }}
                                  className="w-full text-left"
                                >
                                  <p className="mb-1 text-cap font-medium text-text-3">
                                    {copy.excerptLabel(span.paragraphIndex + 1)}
                                  </p>
                                  <blockquote className="border-l-2 border-line-strong pl-2.5 font-reading text-ui text-text">
                                    &ldquo;{span.excerpt}&rdquo;
                                  </blockquote>
                                </button>
                                <p className="mt-2 text-meta text-text-2">
                                  <strong className="font-medium text-text">
                                    {copy.diagnosisPrefix}
                                  </strong>
                                  {formatWritingSpanDiagnosis(span, locale)}
                                </p>
                                <p
                                  data-exemplar-rewrite={span.id}
                                  className="mt-1 text-meta text-text-2"
                                >
                                  <strong className="font-medium text-accent">
                                    {copy.upgradeRewritePrefix}
                                  </strong>
                                  <span className="font-reading text-text">
                                    {span.upgradeRewrite}
                                  </span>
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <p className="text-meta text-text-2">
                        {locale === "en"
                          ? copy.criterionFocus[code]
                          : IELTS_CRITERION_META[code].focusSummary}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* Cross-Draft Transfer Checklist */}
          <section
            aria-label={copy.transferSectionAria}
            className="space-y-3 rounded-panel border border-line bg-surface p-4 shadow-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <h2 className="text-ui-lg font-semibold text-text">{copy.transferHeading}</h2>
                <p className="text-cap text-text-2">
                  {copy.transferSubtitle}
                </p>
              </div>
              <span
                data-transfer-summary
                className="rounded-pill border border-line bg-surface-2 px-3 py-1 text-meta font-medium tabular-nums text-text"
              >
                {copy.transferSummary(
                  hasSubmitted ? transferReport.summary.transferredCount : 0,
                  hasSubmitted ? transferReport.summary.totalTargets : fixture.targets.length,
                )}
              </span>
            </div>

            {hasSubmitted ? (
              <ul className="space-y-2.5">
                {transferReport.items.map((item) => {
                  const statusMeta = TRANSFER_STATUS_META[item.status];
                  const critStyle = CRITERION_STYLES[item.criterion];
                  return (
                    <li
                      key={item.targetId}
                      data-transfer-item={item.targetId}
                      data-transfer-status={item.status}
                      className="rounded-tile border border-line bg-bg p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-pill border px-2 py-0.5 text-micro font-semibold ${critStyle.badgeClass}`}
                          >
                            {item.criterion}
                          </span>
                          <span className="rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-text-2">
                            {getUpgradeCategoryLabel(item.category, locale)}
                          </span>
                          <span className="text-ui font-medium text-text">
                            {formatUpgradeTargetLabel(item, locale)}
                          </span>
                        </div>

                        <span
                          className={`rounded-pill border px-2.5 py-0.5 text-cap font-medium ${statusMeta.badgeClass}`}
                        >
                          {getTransferStatusLabel(item.status, locale)}
                        </span>
                      </div>

                      <p className="mt-1.5 text-meta text-text-2">
                        {formatTransferItemExplanation(item, locale)}
                      </p>

                      {item.revisedMatched.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {item.revisedMatched.map((phrase) => (
                            <span
                              key={phrase}
                              className="rounded-pill border border-accent/25 bg-accent-soft px-2 py-0.5 font-reading text-cap text-accent"
                            >
                              {phrase}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="space-y-2.5">
                {fixture.targets.map((target) => {
                  const statusMeta = TRANSFER_STATUS_META.pending;
                  const critStyle = CRITERION_STYLES[target.criterion];
                  return (
                    <li
                      key={target.id}
                      data-transfer-item={target.id}
                      data-transfer-status="pending"
                      className="rounded-tile border border-line bg-bg p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-pill border px-2 py-0.5 text-micro font-semibold ${critStyle.badgeClass}`}
                          >
                            {target.criterion}
                          </span>
                          <span className="rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-text-2">
                            {getUpgradeCategoryLabel(target.category, locale)}
                          </span>
                          <span className="text-ui font-medium text-text">
                            {formatUpgradeTargetLabel(target, locale)}
                          </span>
                        </div>
                        <span
                          className={`rounded-pill border px-2.5 py-0.5 text-cap font-medium ${statusMeta.badgeClass}`}
                        >
                          {getTransferStatusLabel("pending", locale)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </section>
  );
}
