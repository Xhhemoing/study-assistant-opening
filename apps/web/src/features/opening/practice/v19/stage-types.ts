import type { WorkbenchSubject } from "../workbench-contract";
import type { StudioCitationItem } from "../studio-agent-service";

/**
 * V19 Single-Anchor Magnetic Optical Zoom Lenses:
 * Single source of truth `zoom ∈ [0.05, 1.00]` deterministically maps to 4 in-place viewport lenses.
 * Moving `zoom` replaces 100% of the primary viewport in-place (ZERO below-the-fold card appending!).
 */
export type ZoomLens = "Z0_COMPASS" | "Z1_CONSTELLATION" | "Z2_LIVING_BOOK" | "Z3_SOURCE_PROOF";

/**
 * Shared 3-level study depth protocol across BOTH Deep Study Studio & Exam Sprint workspaces:
 * Decouples "how deep to learn the CURRENT topic" from "which functional view tab to open".
 * - shallow: intuition-first, core formula & pitfalls, basic/core checks
 * - standard: full step-by-step derivation, interactive probes & standard exam items
 * - deep: strict theorem hypotheses, counterexamples, primary-source proofs & challenge variants
 */
export type StudyDepth = "shallow" | "standard" | "deep";

export type StudyDepthMeta = Readonly<{
  id: StudyDepth;
  shortLabel: string;
  label: string;
  hint: string;
}>;

export const STUDY_DEPTH_OPTIONS: readonly StudyDepthMeta[] = [
  {
    id: "shallow",
    shortLabel: "浅",
    label: "浅 · 直觉要点",
    hint: "先看当前知识点的大白话直觉、核心公式、易错红线与高频基础题",
  },
  {
    id: "standard",
    shortLabel: "中",
    label: "中 · 标准推导",
    hint: "看当前知识点的完整分步推导、互动图示与全套标准例题",
  },
  {
    id: "deep",
    shortLabel: "深",
    label: "深 · 严谨拔高",
    hint: "看当前知识点的严格定理前提、边界反例、原典对照与冲刺拔高题",
  },
];

const STUDY_DEPTH_STORAGE_KEY = "aistudy.study_depth.v1";

export function loadStoredStudyDepth(): StudyDepth {
  if (typeof window === "undefined") return "standard";
  try {
    const raw = window.localStorage.getItem(STUDY_DEPTH_STORAGE_KEY);
    if (raw === "shallow" || raw === "standard" || raw === "deep") return raw;
  } catch {
    // ignore storage restrictions
  }
  return "standard";
}

export function saveStoredStudyDepth(depth: StudyDepth): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STUDY_DEPTH_STORAGE_KEY, depth);
  } catch {
    // ignore storage restrictions
  }
}

export type SprintTopbarTab = Readonly<{
  id: string;
  label: string;
  shortLabel: string;
}>;

export type SprintTopbarAction = Readonly<{
  id: string;
  label: string;
} & ({ onClick: () => void } | { href: string })>;

export type SprintTopbarBinding = Readonly<{
  disciplineLabel: string;
  focalLabel: string;
  tabs: readonly SprintTopbarTab[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  progressLabel?: string;
  progressTitle?: string;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
  extraActions?: readonly SprintTopbarAction[];
}>;

export type ZoomStopMeta = Readonly<{
  id: ZoomLens;
  label: string;
  shortLabel: string;
  hint: string;
  snapZoom: number;
  range: readonly [number, number];
}>;

export const V19_ZOOM_STOPS: readonly ZoomStopMeta[] = [
  { id: "Z0_COMPASS", label: "概览", shortLabel: "概览", hint: "查看本课练习与复测", snapZoom: 0.15, range: [0.05, 0.27] },
  { id: "Z1_CONSTELLATION", label: "关联", shortLabel: "关联", hint: "看前置基础与后续常考方向", snapZoom: 0.4, range: [0.28, 0.55] },
  { id: "Z2_LIVING_BOOK", label: "精学", shortLabel: "精学", hint: "看讲解、动手调图表、随堂自测", snapZoom: 0.72, range: [0.56, 0.83] },
  { id: "Z3_SOURCE_PROOF", label: "原书", shortLabel: "原书", hint: "对照原版教材与自己的笔记", snapZoom: 0.95, range: [0.84, 1.0] },
];

export function deriveZoomLens(zoom: number): ZoomLens {
  const z = Math.max(0.05, Math.min(1, zoom));
  if (z < 0.28) return "Z0_COMPASS";
  if (z < 0.56) return "Z1_CONSTELLATION";
  if (z < 0.84) return "Z2_LIVING_BOOK";
  return "Z3_SOURCE_PROOF";
}

export function clampStageZoom(zoom: number): number {
  return Math.round(Math.max(0.05, Math.min(1, zoom)) * 100) / 100;
}

export type StageShutter =
  | Readonly<{ mode: "OPEN" }>
  | Readonly<{
      mode: "CLOSED_BOOK";
      subject: WorkbenchSubject;
      problemId: string;
      originZoom: number;
    }>;

export type StageSplit =
  | Readonly<{ kind: "NONE" }>
  | Readonly<{ kind: "COMPARE_NODES"; leftNodeId: string; rightNodeId: string; compareAxis: string }>;

/** Option C Y-axis local traces anchored to paragraphs in Z2; auto-collapse to 26px margin stamps. */
export type MarginTraceItem = Readonly<{
  id: string;
  nodeId: string;
  kind: "director_note" | "micro_verified" | "doubt";
  title: string;
  body: string;
  citations?: readonly StudioCitationItem[];
  verifiedByRules?: boolean;
  expanded: boolean;
}>;

export type ProbePresetOverride = Readonly<{
  nodeId?: string;
  beladyFrames?: 3 | 4;
  tcpEvent?: "dupack" | "timeout";
  radicalK?: 1 | 2 | 3 | 4;
  lhopitalCase?: "trap" | "oscillate";
  limitDeltaPow?: number;
}>;

export type CompanionToolTab = "scratch" | "source" | "notes" | "deconstruct";

export type CompanionPaneState = Readonly<{
  open: boolean;
  tab: CompanionToolTab;
  pinnedNodeId: string | null;
}>;

export type LiveScratchSeed = Readonly<{
  mode: "math_chain" | "c408_vm";
  expressions?: readonly string[];
  approachPoint?: number;
  excludePoint?: boolean;
  operation?: "equivalence" | "derivative" | "limit";
  programId?: "pointer_alias" | "uaf_dangling" | "stack_push_pop";
  seedRev: number;
}>;
