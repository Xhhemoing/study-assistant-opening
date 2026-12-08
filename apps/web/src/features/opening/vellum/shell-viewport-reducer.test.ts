import { describe, expect, it } from "vitest";
import {
  computeShellViewportMetrics,
  createInitialShellViewportState,
  ESCAPE_STACK_ORDER,
  getActiveEscapeStack,
  isSoftKeyboardLikelyOpen,
  shellViewportReducer,
  VELLUM_LEFT_RAIL_EXPANDED_PX,
  VELLUM_LEFT_RAIL_SPINE_PX,
  VELLUM_MIN_MAIN_PAPER_WIDTH_PX,
  VELLUM_RIGHT_COMPANION_PX,
  type EscapeLayer,
} from "./shell-viewport-reducer";

describe("shellViewportReducer", () => {
  it("supports the three workspace modes and auto-collapses left rail to 48px spine in split mode", () => {
    let state = createInitialShellViewportState({
      viewportWidth: 1280,
      mode: "assistant",
    });
    expect(state.leftRailMode).toBe("expanded");
    expect(computeShellViewportMetrics(state).leftFlowWidthPx).toBe(
      VELLUM_LEFT_RAIL_EXPANDED_PX,
    );

    state = shellViewportReducer(state, { type: "SET_MODE", mode: "split" });
    expect(state.mode).toBe("split");
    expect(state.leftRailMode).toBe("spine");
    expect(state.leftDrawerOpen).toBe(false);

    const splitMetrics = computeShellViewportMetrics(state);
    expect(splitMetrics.leftFlowWidthPx).toBe(VELLUM_LEFT_RAIL_SPINE_PX);
    expect(splitMetrics.mainPaperNetWidthPx).toBeGreaterThanOrEqual(
      VELLUM_MIN_MAIN_PAPER_WIDTH_PX,
    );

    state = shellViewportReducer(state, { type: "SET_MODE", mode: "library" });
    expect(state.mode).toBe("library");
    expect(state.leftRailMode).toBe("expanded");
  });

  it("enforces physical mutual exclusion between 268px left drawer and 340px right companion below 1440px", () => {
    let state = createInitialShellViewportState({
      viewportWidth: 1280,
      mode: "split",
    });

    // Open right companion
    state = shellViewportReducer(state, { type: "OPEN_RIGHT_COMPANION" });
    expect(state.rightCompanionOpen).toBe(true);
    expect(state.leftDrawerOpen).toBe(false);

    // Clicking a left spine icon opens 268px overlay and MUST close right companion below 1440px
    state = shellViewportReducer(state, {
      type: "SELECT_LEFT_TAB",
      tab: "files",
    });
    expect(state.leftDrawerOpen).toBe(true);
    expect(state.activeLeftTab).toBe("files");
    expect(state.rightCompanionOpen).toBe(false);

    // Re-opening right companion MUST close left overlay below 1440px
    state = shellViewportReducer(state, { type: "OPEN_RIGHT_COMPANION" });
    expect(state.rightCompanionOpen).toBe(true);
    expect(state.leftDrawerOpen).toBe(false);
    expect(state.leftRailMode).toBe("spine");
  });

  it("allows dual drawers at >=1440px and re-enforces exclusion when shrinking below 1440px", () => {
    let state = createInitialShellViewportState({
      viewportWidth: 1440,
      mode: "split",
    });

    state = shellViewportReducer(state, { type: "OPEN_RIGHT_COMPANION" });
    state = shellViewportReducer(state, {
      type: "SELECT_LEFT_TAB",
      tab: "plan",
    });
    expect(state.rightCompanionOpen).toBe(true);
    expect(state.leftDrawerOpen).toBe(true);
    expect(computeShellViewportMetrics(state).isDualDrawerAllowed).toBe(true);

    // Resize below 1440px -> automatically closes left drawer to honor exclusion
    state = shellViewportReducer(state, {
      type: "SET_VIEWPORT",
      viewportWidth: 1280,
    });
    expect(state.rightCompanionOpen).toBe(true);
    expect(state.leftDrawerOpen).toBe(false);
    expect(state.leftRailMode).toBe("spine");
  });

  it("deterministically keeps main paper net width >= 892px at 1280px accounting for scrollbar-gutter: stable", () => {
    // Case 1: overlay scrollbars (gutter = 0) -> 1280 - 48 - 340 = 892px exact docked width
    const zeroGutter = shellViewportReducer(
      createInitialShellViewportState({
        viewportWidth: 1280,
        scrollbarGutterPx: 0,
        mode: "split",
      }),
      { type: "OPEN_RIGHT_COMPANION" },
    );
    const zeroMetrics = computeShellViewportMetrics(zeroGutter);
    expect(zeroMetrics.leftFlowWidthPx).toBe(48);
    expect(zeroMetrics.rightFlowWidthPx).toBe(VELLUM_RIGHT_COMPANION_PX);
    expect(zeroMetrics.rightCompanionPresentation).toBe("docked");
    expect(zeroMetrics.mainPaperNetWidthPx).toBe(892);

    // Case 2: classic scrollbar-gutter: stable (gutter = 16) -> right companion promotes to overlay so paper stays >= 892px
    const classicGutter = shellViewportReducer(
      createInitialShellViewportState({
        viewportWidth: 1280,
        scrollbarGutterPx: 16,
        mode: "split",
      }),
      { type: "OPEN_RIGHT_COMPANION" },
    );
    const classicMetrics = computeShellViewportMetrics(classicGutter);
    expect(classicMetrics.leftFlowWidthPx).toBe(48);
    expect(classicMetrics.rightCompanionPresentation).toBe("overlay");
    expect(classicMetrics.mainPaperNetWidthPx).toBe(1280 - 48 - 16);
    expect(classicMetrics.mainPaperNetWidthPx).toBeGreaterThanOrEqual(892);

    // Case 3: split mode with left overlay open (gutter = 16)
    const leftOverlay = shellViewportReducer(classicGutter, {
      type: "SELECT_LEFT_TAB",
      tab: "collab",
    });
    const leftMetrics = computeShellViewportMetrics(leftOverlay);
    expect(leftMetrics.leftDrawerPresentation).toBe("overlay");
    expect(leftMetrics.mainPaperNetWidthPx).toBeGreaterThanOrEqual(892);
  });

  it("walks the explicit 5-layer Esc stack strictly one innermost layer per press without jumping", () => {
    let state = createInitialShellViewportState({
      viewportWidth: 1280,
      mode: "split",
      immersive: true,
      rightCompanionOpen: true,
      sealDrawerOpen: true,
      portalOpen: true,
    });

    expect(getActiveEscapeStack(state)).toEqual([...ESCAPE_STACK_ORDER]);

    const closedOrder: (EscapeLayer | null)[] = [];
    for (let i = 0; i < 6; i += 1) {
      state = shellViewportReducer(state, { type: "PRESS_ESCAPE" });
      closedOrder.push(state.lastEscapeClosedLayer);
    }

    expect(closedOrder).toEqual([
      "portal",
      "seal_drawer",
      "side_drawer",
      "immersive",
      "assistant_hub",
      null,
    ]);
    expect(state.portalOpen).toBe(false);
    expect(state.sealDrawerOpen).toBe(false);
    expect(state.rightCompanionOpen).toBe(false);
    expect(state.leftDrawerOpen).toBe(false);
    expect(state.immersive).toBe(false);
    expect(state.mode).toBe("assistant");
    expect(getActiveEscapeStack(state)).toEqual([]);
  });

  it("enforces 390px mobile rules: hides MobileTabBar in single-document stage and hides 48px capsule on soft keyboard", () => {
    // Hub view on 390px shows global MobileTabBar, hides thumb capsule
    let state = createInitialShellViewportState({
      viewportWidth: 390,
      mode: "assistant",
    });
    let metrics = computeShellViewportMetrics(state);
    expect(metrics.isMobile).toBe(true);
    expect(metrics.showGlobalMobileTabBar).toBe(true);
    expect(metrics.showMobileThumbCapsule).toBe(false);

    // Entering single-document/split stage hides MobileTabBar and shows sole 48px thumb capsule
    state = shellViewportReducer(state, { type: "SET_MODE", mode: "split" });
    metrics = computeShellViewportMetrics(state);
    expect(metrics.showGlobalMobileTabBar).toBe(false);
    expect(metrics.showMobileThumbCapsule).toBe(true);

    // Soft keyboard shrink via visualViewport hides the thumb capsule completely
    expect(isSoftKeyboardLikelyOpen(844, 520)).toBe(true);
    expect(isSoftKeyboardLikelyOpen(844, 800)).toBe(false);

    state = shellViewportReducer(state, {
      type: "SET_SOFT_KEYBOARD",
      open: true,
    });
    metrics = computeShellViewportMetrics(state);
    expect(metrics.showGlobalMobileTabBar).toBe(false);
    expect(metrics.showMobileThumbCapsule).toBe(false);

    // Closing soft keyboard restores sole thumb capsule
    state = shellViewportReducer(state, {
      type: "SET_SOFT_KEYBOARD",
      open: false,
    });
    expect(computeShellViewportMetrics(state).showMobileThumbCapsule).toBe(true);
  });

  it("clamps J/K paragraph stepping and keeps Pomodoro hidden by default", () => {
    let state = createInitialShellViewportState();
    expect(state.pomodoroVisible).toBe(false);

    state = shellViewportReducer(state, {
      type: "STEP_PARAGRAPH",
      delta: -1,
      totalParagraphs: 3,
    });
    expect(state.focusedParagraphIndex).toBe(0);

    state = shellViewportReducer(state, {
      type: "STEP_PARAGRAPH",
      delta: 1,
      totalParagraphs: 3,
    });
    expect(state.focusedParagraphIndex).toBe(1);

    state = shellViewportReducer(state, {
      type: "STEP_PARAGRAPH",
      delta: 1,
      totalParagraphs: 3,
    });
    state = shellViewportReducer(state, {
      type: "STEP_PARAGRAPH",
      delta: 1,
      totalParagraphs: 3,
    });
    expect(state.focusedParagraphIndex).toBe(2);

    state = shellViewportReducer(state, { type: "TOGGLE_POMODORO" });
    expect(state.pomodoroVisible).toBe(true);
  });
});
