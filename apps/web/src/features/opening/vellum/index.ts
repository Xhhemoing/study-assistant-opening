export {
  computeShellViewportMetrics,
  createInitialShellViewportState,
  ESCAPE_STACK_ORDER,
  getActiveEscapeStack,
  hasActiveSideDrawer,
  isSoftKeyboardLikelyOpen,
  shellViewportReducer,
  VELLUM_DEFAULT_SCROLLBAR_GUTTER_PX,
  VELLUM_DUAL_DRAWER_BREAKPOINT_PX,
  VELLUM_LEFT_RAIL_EXPANDED_PX,
  VELLUM_LEFT_RAIL_SPINE_PX,
  VELLUM_MIN_MAIN_PAPER_WIDTH_PX,
  VELLUM_MOBILE_BREAKPOINT_PX,
  VELLUM_MOBILE_THUMB_CAPSULE_PX,
  VELLUM_RIGHT_COMPANION_PX,
  VELLUM_SOFT_KEYBOARD_DELTA_PX,
  VELLUM_TOPBAR_HEIGHT_PX,
  type DrawerPresentation,
  type EscapeLayer,
  type LeftRailMode,
  type LeftRailTab,
  type ShellViewportAction,
  type ShellViewportMetrics,
  type ShellViewportState,
  type WorkspaceMode,
} from "./shell-viewport-reducer";

export {
  createVellumImeGuard,
  isEditableElement,
  isImeComposingEvent,
  normalizeVellumSingleKey,
  SAFARI_IME_GRACE_WINDOW_MS,
  useVellumSingleKeyShortcuts,
  VELLUM_SINGLE_KEY_SHORTCUTS,
  type KeyboardEventLike,
  type UseVellumSingleKeyShortcutsOptions,
  type VellumImeGuard,
  type VellumSingleKey,
} from "./vellum-ime-guard";

export {
  findForbiddenJargon,
  FORBIDDEN_DEFAULT_JARGON,
  getVellumCopy,
  isDevToolsEnabled,
  VELLUM_COPY,
  type DevSearchParamsInput,
  type VellumCopyDictionary,
  type VellumLocale,
  type VellumMicroCopy,
} from "./vellum-copy";

export {
  VellumWorkspaceShell,
  type VellumCourseOption,
  type VellumMasterySegment,
  type VellumParagraph,
  type VellumTheme,
  type VellumWorkspaceShellProps,
} from "./vellum-workspace-shell";

// Wave 2: Paper Stage, Anchor Jump, Draft Storage, Bilingual Reading Grid, Inplace Portal, Icebreaker, OmniComposer
export {
  icebreakerPackSchema,
  normalizedCropRectSchema,
  portalPayloadSchema,
  presetLabIdSchema,
  readingSegmentBlockSchema,
  sourceAnchorV1Schema,
  stageSubModeSchema,
  starterBlindCardSchema,
  symbolPerspectiveAnchorSchema,
  vellumAnchorV1Schema,
  type IcebreakerPack,
  type NormalizedCropRect,
  type PortalPayload,
  type PresetLabId,
  type ReadingSegmentBlock,
  type SourceAnchorV1,
  type StageSubMode,
  type StarterBlindCard,
  type SymbolPerspectiveAnchor,
  type VellumAnchorV1,
} from "./stage-types";

export {
  clearVellumDraft,
  DRAFT_KEY_PREFIX,
  readVellumDraft,
  saveVellumDraft,
  useDebouncedVellumDraft,
  withSafeStorage,
  type VellumDraftPayload,
} from "./draft-storage";

export {
  captureViewportAnchorOffset,
  escapeCssAttrValue,
  jumpToSourceAnchorSync,
  resolveAnchorDomNode,
  type AnchorJumpResult,
  type AnchorMatchKind,
} from "./anchor-jump";

export {
  computeResidentPages,
  renderWarmPaperThumbnail,
  VELLUM_PDF_RESIDENT_RADIUS,
  VELLUM_PDF_THUMB_MAX_BYTES,
  VELLUM_PDF_THUMB_MAX_ENTRIES,
  VELLUM_PDF_THUMB_SCALE,
  VellumPdfCanvasStage,
  type VellumPdfCanvasStageProps,
} from "./vellum-pdf-canvas-stage";

export {
  BilingualReadingGrid,
  shouldDisablePyodidePreload,
  type BilingualReadingGridProps,
} from "./bilingual-reading-grid";

export {
  computeAttentionLabMatrix,
  computeGreensSingularityLab,
  InplacePortal,
  type AttentionDkOption,
  type GreensRadiusOption,
  type InplacePortalProps,
} from "./inplace-portal";

export {
  buildIcebreakerPackFromPages,
  buildStarterBlindCardFromPages,
  extractCandidateSymbolsFromPages,
  fetchOrTriggerIcebreaker,
  type ExtractedCandidateSymbol,
  type IcebreakerPageSlice,
} from "./pdf-icebreaker";

export {
  BILINGUAL_EXPOSURE_DWELL_MS,
  MediumStage,
  type BilingualExposureEvent,
  type MediumStageProps,
} from "./medium-stage";

export {
  OmniComposer,
  parseSlashCommand,
  type OmniComposerProps,
  type OmniComposerVariant,
  type ParsedSlashCommand,
} from "./omni-composer";

// Wave 4: SealVerifyDrawer & InkDiffCard shared primitives
export {
  SEAL_DRAWER_UNDO_WINDOW_MS,
  SEAL_SESSION_HEADERS,
  SealVerifyDrawer,
  withSealSessionHeaders,
  type SealVerifyDrawerProps,
  type SealVerifyMode,
  type SealVerifySubmissionPayload,
  type SealVerifySubmissionResult,
} from "./seal-verify-drawer";

export {
  formatServerTemplatedDiffSummary,
  InkDiffCard,
  type InkDiffCardProps,
  type InkDiffCardStatus,
  type InkDiffLineItem,
  type InkDiffTargetKind,
  type ServerTemplatedDiffSummaryInput,
} from "./ink-diff-card";
