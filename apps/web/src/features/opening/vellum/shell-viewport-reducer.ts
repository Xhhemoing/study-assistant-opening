export type WorkspaceMode = "assistant" | "split" | "library";

export type LeftRailTab = "collab" | "files" | "extensions" | "plan";

export type LeftRailMode = "expanded" | "spine";

export type DrawerPresentation = "none" | "docked" | "overlay" | "sheet";

export type EscapeLayer =
  | "portal"
  | "seal_drawer"
  | "side_drawer"
  | "immersive"
  | "assistant_hub";

export const VELLUM_TOPBAR_HEIGHT_PX = 48;
export const VELLUM_LEFT_RAIL_EXPANDED_PX = 268;
export const VELLUM_LEFT_RAIL_SPINE_PX = 48;
export const VELLUM_RIGHT_COMPANION_PX = 340;
export const VELLUM_DUAL_DRAWER_BREAKPOINT_PX = 1440;
export const VELLUM_MOBILE_BREAKPOINT_PX = 768;
export const VELLUM_MIN_MAIN_PAPER_WIDTH_PX = 892;
export const VELLUM_DEFAULT_SCROLLBAR_GUTTER_PX = 16;
export const VELLUM_MOBILE_THUMB_CAPSULE_PX = 48;
export const VELLUM_SOFT_KEYBOARD_DELTA_PX = 120;

export const ESCAPE_STACK_ORDER: readonly EscapeLayer[] = [
  "portal",
  "seal_drawer",
  "side_drawer",
  "immersive",
  "assistant_hub",
] as const;

export type ShellViewportState = {
  mode: WorkspaceMode;
  viewportWidth: number;
  scrollbarGutterPx: number;
  leftRailMode: LeftRailMode;
  activeLeftTab: LeftRailTab;
  /** Transient 268px overlay drawer (in split/spine) or mobile sheet. */
  leftDrawerOpen: boolean;
  /** 340px right companion drawer. */
  rightCompanionOpen: boolean;
  /** Zen Immersive Learning Panel (`F`). */
  immersive: boolean;
  /** Spotlight paragraph dim toggle (`L`). */
  spotlightEnabled: boolean;
  /** Optional Pomodoro chip in Zen strip (hidden by default). */
  pomodoroVisible: boolean;
  /** Focused paragraph index for J/K navigation. */
  focusedParagraphIndex: number;
  /** Active InplacePortal / modal card (innermost Esc layer). */
  portalOpen: boolean;
  activePortalId: string | null;
  /** Active SealVerifyDrawer (2nd Esc layer). */
  sealDrawerOpen: boolean;
  /** Single-document/paper stage flag (hides global MobileTabBar on mobile). */
  inSingleDocumentStage: boolean;
  /** Soft keyboard open state derived from visualViewport shrink. */
  softKeyboardOpen: boolean;
  /** Records the exact single layer closed by the most recent PRESS_ESCAPE. */
  lastEscapeClosedLayer: EscapeLayer | null;
};

export type ShellViewportMetrics = {
  isMobile: boolean;
  isDualDrawerAllowed: boolean;
  leftFlowWidthPx: number;
  rightFlowWidthPx: number;
  leftDrawerPresentation: DrawerPresentation;
  rightCompanionPresentation: DrawerPresentation;
  mainPaperNetWidthPx: number;
  showTopbar: boolean;
  showLeftRail: boolean;
  showGlobalMobileTabBar: boolean;
  showMobileThumbCapsule: boolean;
  activeEscapeStack: EscapeLayer[];
};

export type ShellViewportAction =
  | { type: "SET_MODE"; mode: WorkspaceMode }
  | { type: "SET_VIEWPORT"; viewportWidth: number; scrollbarGutterPx?: number }
  | { type: "TOGGLE_LEFT_RAIL" }
  | { type: "SELECT_LEFT_TAB"; tab: LeftRailTab }
  | { type: "OPEN_LEFT_DRAWER"; tab?: LeftRailTab }
  | { type: "CLOSE_LEFT_DRAWER" }
  | { type: "OPEN_RIGHT_COMPANION" }
  | { type: "CLOSE_RIGHT_COMPANION" }
  | { type: "TOGGLE_RIGHT_COMPANION" }
  | { type: "SET_IMMERSIVE"; active: boolean }
  | { type: "TOGGLE_IMMERSIVE" }
  | { type: "SET_SPOTLIGHT"; active: boolean }
  | { type: "TOGGLE_SPOTLIGHT" }
  | { type: "TOGGLE_POMODORO"; visible?: boolean }
  | { type: "STEP_PARAGRAPH"; delta: 1 | -1; totalParagraphs: number }
  | { type: "SET_FOCUSED_PARAGRAPH"; index: number; totalParagraphs?: number }
  | { type: "OPEN_PORTAL"; portalId?: string | null }
  | { type: "CLOSE_PORTAL" }
  | { type: "OPEN_SEAL_DRAWER" }
  | { type: "CLOSE_SEAL_DRAWER" }
  | { type: "TOGGLE_SEAL_DRAWER" }
  | { type: "SET_SINGLE_DOCUMENT_STAGE"; active: boolean }
  | { type: "SET_SOFT_KEYBOARD"; open: boolean }
  | { type: "PRESS_ESCAPE" };

export function isSoftKeyboardLikelyOpen(
  layoutViewportHeight: number,
  visualViewportHeight: number,
): boolean {
  if (!Number.isFinite(layoutViewportHeight) || !Number.isFinite(visualViewportHeight)) {
    return false;
  }
  if (layoutViewportHeight <= 0 || visualViewportHeight <= 0) {
    return false;
  }
  return layoutViewportHeight - visualViewportHeight >= VELLUM_SOFT_KEYBOARD_DELTA_PX;
}

export function createInitialShellViewportState(
  overrides: Partial<ShellViewportState> = {},
): ShellViewportState {
  const viewportWidth = overrides.viewportWidth ?? 1280;
  const mode = overrides.mode ?? "assistant";
  const isMobile = viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
  const defaultLeftRailMode: LeftRailMode =
    mode === "split" || isMobile ? "spine" : "expanded";

  const base: ShellViewportState = {
    mode,
    viewportWidth,
    scrollbarGutterPx: VELLUM_DEFAULT_SCROLLBAR_GUTTER_PX,
    leftRailMode: defaultLeftRailMode,
    activeLeftTab: "collab",
    leftDrawerOpen: false,
    rightCompanionOpen: false,
    immersive: false,
    spotlightEnabled: false,
    pomodoroVisible: false,
    focusedParagraphIndex: 0,
    portalOpen: false,
    activePortalId: null,
    sealDrawerOpen: false,
    inSingleDocumentStage: mode === "split",
    softKeyboardOpen: false,
    lastEscapeClosedLayer: null,
    ...overrides,
  };

  return enforceViewportInvariants(base);
}

function isLeftDrawerPhysicallyOpen(state: ShellViewportState): boolean {
  if (state.immersive) return false;
  if (state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX) {
    return state.leftDrawerOpen;
  }
  return state.leftDrawerOpen || state.leftRailMode === "expanded";
}

function enforceViewportInvariants(state: ShellViewportState): ShellViewportState {
  let next = state;

  if (next.mode === "split" && next.leftRailMode !== "spine") {
    next = { ...next, leftRailMode: "spine" };
  }

  // Below 1440px, left 268px drawer and right 340px companion are physically mutually exclusive.
  if (
    next.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX &&
    next.rightCompanionOpen &&
    isLeftDrawerPhysicallyOpen(next)
  ) {
    next = {
      ...next,
      leftDrawerOpen: false,
      leftRailMode: "spine",
    };
  }

  return next;
}

export function hasActiveSideDrawer(state: ShellViewportState): boolean {
  return state.rightCompanionOpen || state.leftDrawerOpen;
}

export function getActiveEscapeStack(state: ShellViewportState): EscapeLayer[] {
  const layers: EscapeLayer[] = [];
  if (state.portalOpen) layers.push("portal");
  if (state.sealDrawerOpen) layers.push("seal_drawer");
  if (hasActiveSideDrawer(state)) layers.push("side_drawer");
  if (state.immersive) layers.push("immersive");
  if (state.mode !== "assistant") layers.push("assistant_hub");
  return layers;
}

export function computeShellViewportMetrics(
  state: ShellViewportState,
): ShellViewportMetrics {
  const isMobile = state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
  const isDualDrawerAllowed = state.viewportWidth >= VELLUM_DUAL_DRAWER_BREAKPOINT_PX;
  const showTopbar = !state.immersive;
  const showLeftRail = !state.immersive && !isMobile;

  let leftFlowWidthPx = 0;
  let leftDrawerPresentation: DrawerPresentation = "none";

  if (!state.immersive) {
    if (isMobile) {
      leftFlowWidthPx = 0;
      leftDrawerPresentation = state.leftDrawerOpen ? "sheet" : "none";
    } else if (state.leftRailMode === "expanded" && state.mode !== "split") {
      leftFlowWidthPx = VELLUM_LEFT_RAIL_EXPANDED_PX;
      leftDrawerPresentation = "docked";
    } else {
      leftFlowWidthPx = VELLUM_LEFT_RAIL_SPINE_PX;
      leftDrawerPresentation = state.leftDrawerOpen ? "overlay" : "none";
    }
  } else if (state.leftDrawerOpen) {
    leftDrawerPresentation = isMobile ? "sheet" : "overlay";
  }

  let rightFlowWidthPx = 0;
  let rightCompanionPresentation: DrawerPresentation = "none";
  const gutter = Math.max(0, state.scrollbarGutterPx);

  if (state.rightCompanionOpen) {
    if (isMobile) {
      rightCompanionPresentation = "sheet";
      rightFlowWidthPx = 0;
    } else if (state.immersive) {
      rightCompanionPresentation = "overlay";
      rightFlowWidthPx = 0;
    } else {
      const candidateDockedNetWidth =
        state.viewportWidth - leftFlowWidthPx - VELLUM_RIGHT_COMPANION_PX - gutter;
      if (candidateDockedNetWidth >= VELLUM_MIN_MAIN_PAPER_WIDTH_PX) {
        rightCompanionPresentation = "docked";
        rightFlowWidthPx = VELLUM_RIGHT_COMPANION_PX;
      } else {
        // Keeps main paper net width deterministically >= 892px at 1280px even with scrollbar-gutter: stable.
        rightCompanionPresentation = "overlay";
        rightFlowWidthPx = 0;
      }
    }
  }

  const mainPaperNetWidthPx = Math.max(
    0,
    state.viewportWidth - leftFlowWidthPx - rightFlowWidthPx - gutter,
  );

  const inMobileReadingStage = state.inSingleDocumentStage || state.immersive;
  const showGlobalMobileTabBar =
    isMobile && !inMobileReadingStage && !state.softKeyboardOpen;
  const showMobileThumbCapsule =
    isMobile && inMobileReadingStage && !state.softKeyboardOpen;

  return {
    isMobile,
    isDualDrawerAllowed,
    leftFlowWidthPx,
    rightFlowWidthPx,
    leftDrawerPresentation,
    rightCompanionPresentation,
    mainPaperNetWidthPx,
    showTopbar,
    showLeftRail,
    showGlobalMobileTabBar,
    showMobileThumbCapsule,
    activeEscapeStack: getActiveEscapeStack(state),
  };
}

export function shellViewportReducer(
  state: ShellViewportState,
  action: ShellViewportAction,
): ShellViewportState {
  switch (action.type) {
    case "SET_MODE": {
      if (action.mode === "split") {
        return enforceViewportInvariants({
          ...state,
          mode: "split",
          leftRailMode: "spine",
          leftDrawerOpen: false,
          inSingleDocumentStage: true,
          lastEscapeClosedLayer: null,
        });
      }
      const isMobile = state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
      const shouldKeepSpine =
        isMobile ||
        (state.rightCompanionOpen &&
          state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX);
      return enforceViewportInvariants({
        ...state,
        mode: action.mode,
        leftRailMode: shouldKeepSpine ? "spine" : "expanded",
        leftDrawerOpen: false,
        immersive: false,
        inSingleDocumentStage: false,
        lastEscapeClosedLayer: null,
      });
    }

    case "SET_VIEWPORT": {
      const nextWidth = Math.max(0, Math.round(action.viewportWidth));
      const nextGutter =
        action.scrollbarGutterPx !== undefined
          ? Math.max(0, Math.round(action.scrollbarGutterPx))
          : state.scrollbarGutterPx;
      const isMobile = nextWidth < VELLUM_MOBILE_BREAKPOINT_PX;
      const nextLeftRailMode: LeftRailMode =
        isMobile || state.mode === "split"
          ? "spine"
          : state.leftRailMode;
      return enforceViewportInvariants({
        ...state,
        viewportWidth: nextWidth,
        scrollbarGutterPx: nextGutter,
        leftRailMode: nextLeftRailMode,
        lastEscapeClosedLayer: null,
      });
    }

    case "TOGGLE_LEFT_RAIL": {
      const isMobile = state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
      if (isMobile || state.mode === "split") {
        const opening = !state.leftDrawerOpen;
        return enforceViewportInvariants({
          ...state,
          leftRailMode: "spine",
          leftDrawerOpen: opening,
          rightCompanionOpen:
            opening && state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
              ? false
              : state.rightCompanionOpen,
          lastEscapeClosedLayer: null,
        });
      }
      const expanding = state.leftRailMode === "spine";
      return enforceViewportInvariants({
        ...state,
        leftRailMode: expanding ? "expanded" : "spine",
        leftDrawerOpen: false,
        rightCompanionOpen:
          expanding && state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
            ? false
            : state.rightCompanionOpen,
        lastEscapeClosedLayer: null,
      });
    }

    case "SELECT_LEFT_TAB": {
      const isMobile = state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
      if (isMobile || state.leftRailMode === "spine" || state.mode === "split") {
        const closingSameTab =
          state.leftDrawerOpen && state.activeLeftTab === action.tab;
        const opening = !closingSameTab;
        return enforceViewportInvariants({
          ...state,
          activeLeftTab: action.tab,
          leftRailMode: "spine",
          leftDrawerOpen: opening,
          rightCompanionOpen:
            opening && state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
              ? false
              : state.rightCompanionOpen,
          lastEscapeClosedLayer: null,
        });
      }
      return enforceViewportInvariants({
        ...state,
        activeLeftTab: action.tab,
        leftRailMode: "expanded",
        rightCompanionOpen:
          state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
            ? false
            : state.rightCompanionOpen,
        lastEscapeClosedLayer: null,
      });
    }

    case "OPEN_LEFT_DRAWER": {
      const nextTab = action.tab ?? state.activeLeftTab;
      const isMobile = state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
      const useOverlay =
        isMobile || state.mode === "split" || state.leftRailMode === "spine";
      return enforceViewportInvariants({
        ...state,
        activeLeftTab: nextTab,
        leftRailMode: useOverlay ? "spine" : "expanded",
        leftDrawerOpen: useOverlay,
        rightCompanionOpen:
          state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
            ? false
            : state.rightCompanionOpen,
        lastEscapeClosedLayer: null,
      });
    }

    case "CLOSE_LEFT_DRAWER":
      return {
        ...state,
        leftDrawerOpen: false,
        lastEscapeClosedLayer: null,
      };

    case "OPEN_RIGHT_COMPANION":
      return enforceViewportInvariants({
        ...state,
        rightCompanionOpen: true,
        leftDrawerOpen:
          state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
            ? false
            : state.leftDrawerOpen,
        leftRailMode:
          state.viewportWidth < VELLUM_DUAL_DRAWER_BREAKPOINT_PX
            ? "spine"
            : state.leftRailMode,
        lastEscapeClosedLayer: null,
      });

    case "CLOSE_RIGHT_COMPANION":
      return {
        ...state,
        rightCompanionOpen: false,
        lastEscapeClosedLayer: null,
      };

    case "TOGGLE_RIGHT_COMPANION":
      return shellViewportReducer(state, {
        type: state.rightCompanionOpen
          ? "CLOSE_RIGHT_COMPANION"
          : "OPEN_RIGHT_COMPANION",
      });

    case "SET_IMMERSIVE":
      return {
        ...state,
        immersive: action.active,
        leftDrawerOpen: action.active ? false : state.leftDrawerOpen,
        rightCompanionOpen: action.active ? false : state.rightCompanionOpen,
        inSingleDocumentStage: action.active ? true : state.mode === "split",
        lastEscapeClosedLayer: null,
      };

    case "TOGGLE_IMMERSIVE":
      return shellViewportReducer(state, {
        type: "SET_IMMERSIVE",
        active: !state.immersive,
      });

    case "SET_SPOTLIGHT":
      return {
        ...state,
        spotlightEnabled: action.active,
        lastEscapeClosedLayer: null,
      };

    case "TOGGLE_SPOTLIGHT":
      return {
        ...state,
        spotlightEnabled: !state.spotlightEnabled,
        lastEscapeClosedLayer: null,
      };

    case "TOGGLE_POMODORO":
      return {
        ...state,
        pomodoroVisible:
          action.visible !== undefined ? action.visible : !state.pomodoroVisible,
        lastEscapeClosedLayer: null,
      };

    case "STEP_PARAGRAPH": {
      if (action.totalParagraphs <= 0) {
        return { ...state, focusedParagraphIndex: 0 };
      }
      const clamped = Math.min(
        action.totalParagraphs - 1,
        Math.max(0, state.focusedParagraphIndex + action.delta),
      );
      return {
        ...state,
        focusedParagraphIndex: clamped,
        lastEscapeClosedLayer: null,
      };
    }

    case "SET_FOCUSED_PARAGRAPH": {
      const maxIndex =
        action.totalParagraphs !== undefined && action.totalParagraphs > 0
          ? action.totalParagraphs - 1
          : Math.max(0, action.index);
      return {
        ...state,
        focusedParagraphIndex: Math.min(maxIndex, Math.max(0, action.index)),
        lastEscapeClosedLayer: null,
      };
    }

    case "OPEN_PORTAL":
      return {
        ...state,
        portalOpen: true,
        activePortalId: action.portalId ?? "default",
        lastEscapeClosedLayer: null,
      };

    case "CLOSE_PORTAL":
      return {
        ...state,
        portalOpen: false,
        activePortalId: null,
        lastEscapeClosedLayer: null,
      };

    case "OPEN_SEAL_DRAWER":
      return {
        ...state,
        sealDrawerOpen: true,
        // Sealed recall physically pauses the companion drawer.
        rightCompanionOpen: false,
        lastEscapeClosedLayer: null,
      };

    case "CLOSE_SEAL_DRAWER":
      return {
        ...state,
        sealDrawerOpen: false,
        lastEscapeClosedLayer: null,
      };

    case "TOGGLE_SEAL_DRAWER":
      return shellViewportReducer(state, {
        type: state.sealDrawerOpen ? "CLOSE_SEAL_DRAWER" : "OPEN_SEAL_DRAWER",
      });

    case "SET_SINGLE_DOCUMENT_STAGE":
      return {
        ...state,
        inSingleDocumentStage: action.active,
        lastEscapeClosedLayer: null,
      };

    case "SET_SOFT_KEYBOARD":
      return {
        ...state,
        softKeyboardOpen: action.open,
        lastEscapeClosedLayer: null,
      };

    case "PRESS_ESCAPE": {
      // Strictly closes ONE innermost active layer per Escape press:
      // portal -> seal_drawer -> side_drawer -> immersive -> assistant_hub
      if (state.portalOpen) {
        return {
          ...state,
          portalOpen: false,
          activePortalId: null,
          lastEscapeClosedLayer: "portal",
        };
      }
      if (state.sealDrawerOpen) {
        return {
          ...state,
          sealDrawerOpen: false,
          lastEscapeClosedLayer: "seal_drawer",
        };
      }
      if (hasActiveSideDrawer(state)) {
        return {
          ...state,
          leftDrawerOpen: false,
          rightCompanionOpen: false,
          lastEscapeClosedLayer: "side_drawer",
        };
      }
      if (state.immersive) {
        return {
          ...state,
          immersive: false,
          inSingleDocumentStage: state.mode === "split",
          lastEscapeClosedLayer: "immersive",
        };
      }
      if (state.mode !== "assistant") {
        const isMobile = state.viewportWidth < VELLUM_MOBILE_BREAKPOINT_PX;
        return {
          ...state,
          mode: "assistant",
          leftRailMode: isMobile ? "spine" : "expanded",
          leftDrawerOpen: false,
          inSingleDocumentStage: false,
          lastEscapeClosedLayer: "assistant_hub",
        };
      }
      return {
        ...state,
        lastEscapeClosedLayer: null,
      };
    }

    default:
      return state;
  }
}
