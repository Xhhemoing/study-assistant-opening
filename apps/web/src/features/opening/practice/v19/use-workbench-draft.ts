"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildPaperSheetDataUri, type StepListPresetKind } from "@aistudy/ui";
import { courseForSubject } from "../studio-course-scope";
import type {
  Cs408PageOutcome,
  Cs408TcpClaim,
  ProblemEnvelope,
  WorkbenchDraftMode,
} from "../workbench-contract";
import { hasActiveAssistLock, type PersistedDraftSnapshot, type WorkbenchLoopState } from "../workbench-local-store";

export type CustomPhotoDraft = Readonly<{
  url: string;
  width: number;
  height: number;
  sha256?: string;
  stepBoxes?: readonly { x0: number; y0: number; x1: number; y1: number }[];
  firstRead?: { image: string; token: string; originalToken: string; steps: readonly string[]; finalAnswer: string };
}>;

export type UseWorkbenchDraftInput = {
  problem: ProblemEnvelope | null;
  isDarkTheme: boolean;
  loopHydratedRef: React.MutableRefObject<boolean>;
  commitLoopUpdate: (updater: (prev: WorkbenchLoopState) => WorkbenchLoopState) => void;
  onClearFinding: () => void;
};

/**
 * V20 Per-Course Isolated Draft & Blind Transcription Hook (<=210 LOC):
 * - Owns paper/typed/fallback/ipad_ink draft state, 25-step undo/redo, 408 tables, and custom photo reference.
 * - Persists AND genuinely restores per-course `courseDraftSnapshots[math|cs408]` across reloads & course switches!
 */
export function useWorkbenchDraft({
  problem,
  isDarkTheme,
  loopHydratedRef,
  commitLoopUpdate,
  onClearFinding,
}: UseWorkbenchDraftInput) {
  const [draftMode, setDraftMode] = useState<WorkbenchDraftMode>("typed");
  const [ipadInkMode, setIpadInkMode] = useState(false);
  const [leftHand, setLeftHand] = useState(false);
  const [ocrSign, setOcrSign] = useState<"-" | "+">("-");
  const [ocrStripOpen, setOcrStripOpen] = useState(false);
  const [showComparePhoto, setShowComparePhoto] = useState(false);
  const [customPhoto, setCustomPhoto] = useState<CustomPhotoDraft | null>(null);
  const [typedSteps, setTypedSteps] = useState<string[]>([""]);
  const [limitValue, setLimitValue] = useState("");
  const [typedHistory, setTypedHistory] = useState<{
    undo: Array<{ steps: string[]; limitValue: string }>;
    redo: Array<{ steps: string[]; limitValue: string }>;
  }>({ undo: [], redo: [] });
  const [cs408Claims, setCs408Claims] = useState<Cs408PageOutcome[]>(["mapped", "hit", "hit"]);
  const [cs408TcpClaims, setCs408TcpClaims] = useState<Cs408TcpClaim[]>([]);
  const [cs408TcpInvalid, setCs408TcpInvalid] = useState(false);
  const [restoredDraftNotice, setRestoredDraftNotice] = useState(false);
  const draftDirtyRef = useRef(false);
  const continuingDraft = useRef(false);

  const syncTypedPresetForProblem = useCallback((env: ProblemEnvelope, preset: StepListPresetKind = "sign-slip") => {
    const mp = env.mathPrompt;
    if (!mp) return;
    if (preset === "unknown-barrier") {
      setTypedSteps(["约分一下", "x - 2"]);
      setLimitValue("1");
      return;
    }
    const line2 = mp.samplePaperDraft.lines[1]?.replace(/^=\s*/, "").replace(/−/g, "-") ?? "x - 2";
    const line3 = mp.samplePaperDraft.lines[2]?.replace(/^=\s*/, "").replace(/−/g, "-") ?? "";
    const lastLine = mp.samplePaperDraft.lines[mp.samplePaperDraft.lines.length - 1] ?? "";
    const valMatch = /=\s*(-?\d+(?:\/\d+)?)\s*$/.exec(lastLine);
    setTypedSteps(env.subject === "math_lf1" && line3 ? [line2, line3] : [line2]);
    setLimitValue(valMatch?.[1] ?? "1");
  }, []);

  const hydrateForProblem = useCallback(
    (env: ProblemEnvelope, restoreSnapshot?: PersistedDraftSnapshot | null) => {
      setOcrSign("-");
      setOcrStripOpen(false);
      setCustomPhoto(null);
      setTypedHistory({ undo: [], redo: [] });
      setCs408TcpInvalid(false);
      setIpadInkMode(false);
      continuingDraft.current = restoreSnapshot?.problemId === env.problemId;
      if (restoreSnapshot && restoreSnapshot.problemId === env.problemId) {
        setDraftMode(restoreSnapshot.photoTranscription ? "typed" : restoreSnapshot.draftMode);
        setIpadInkMode(restoreSnapshot.draftMode === "ipad_ink");
        setTypedSteps([...restoreSnapshot.typedSteps]);
        setLimitValue(restoreSnapshot.limitValue);
        if (restoreSnapshot.cs408Claims.length > 0) setCs408Claims([...restoreSnapshot.cs408Claims]);
        if (restoreSnapshot.cs408TcpClaims?.length) setCs408TcpClaims([...restoreSnapshot.cs408TcpClaims]);
        draftDirtyRef.current = true;
        setRestoredDraftNotice(true);
      } else if (env.capturedPromptText) {
        setDraftMode("typed");
        setTypedSteps([""]);
        setLimitValue("");
        draftDirtyRef.current = false;
        setRestoredDraftNotice(false);
      } else if (env.cs408TcpPrompt) {
        setCs408TcpClaims(env.cs408TcpPrompt.rows.map(r => ({ ...r.defaultClaim })));
        draftDirtyRef.current = false;
        setRestoredDraftNotice(false);
      } else if (env.cs408Prompt) {
        setCs408Claims(env.cs408Prompt.rows.map(r => r.defaultSelection));
        draftDirtyRef.current = false;
        setRestoredDraftNotice(false);
      } else {
        // V21: Fresh math problem opens straight into clean blank typed steps so the learner's VERY FIRST try can genuinely earn ●!
        setDraftMode("typed");
        setTypedSteps([""]);
        setLimitValue("");
        draftDirtyRef.current = false;
        setRestoredDraftNotice(false);
      }
    },
    [syncTypedPresetForProblem],
  );

  // Auto-persist edited drafts isolated per course (`math` vs `cs408`) across reloads
  useEffect(() => {
    if (!loopHydratedRef.current || !draftDirtyRef.current || !problem) return;
    const snap: PersistedDraftSnapshot = {
      problemId: problem.problemId,
      subject: problem.subject,
      draftMode: ipadInkMode ? "ipad_ink" : draftMode,
      photoTranscription: customPhoto ? true : undefined,
      typedSteps: [...typedSteps],
      limitValue,
      cs408Claims: [...cs408Claims],
      cs408TcpClaims: cs408TcpClaims.length > 0 ? [...cs408TcpClaims] : undefined,
      updatedAt: Date.now(),
    };
    const cid = courseForSubject(problem.subject);
    const continuing = continuingDraft.current;
    continuingDraft.current = true;
    commitLoopUpdate(prev => {
      const old = prev.courseDraftSnapshots?.[cid] ?? prev.draftSnapshot;
      const reviewed = continuing && old?.problemId === snap.problemId && old.practiceOnly;
      const next = reviewed || hasActiveAssistLock(prev, snap.problemId) ? { ...snap, practiceOnly: true as const } : snap;
      return {
        ...prev,
        draftSnapshot: next,
        courseDraftSnapshots: { ...prev.courseDraftSnapshots, [cid]: next },
      };
    });
  }, [problem, draftMode, ipadInkMode, typedSteps, limitValue, cs408Claims, cs408TcpClaims, commitLoopUpdate, loopHydratedRef, customPhoto]);

  const samplePaperLines = useMemo(() => {
    const mp = problem?.mathPrompt;
    if (!mp) return [];
    const base = [...mp.samplePaperDraft.lines];
    if (problem.subject === "math_lf1" && ocrSign === "+" && base.length >= 4) {
      base[1] = base[1]!.replace(/(\(x\s*[−+]\s*\d+\))\s*\(x\s*−\s*(\d+)\)/, "$1(x + $2)");
      base[2] = base[2]!.replace(/x\s*−\s*(\d+)/, "x + $1");
      const bMatch = /x\s*\+\s*(\d+)/.exec(base[2]!);
      const bVal = bMatch ? Number(bMatch[1]) : 2;
      base[3] = `代入 x = ${mp.approachPoint} 得 极限 = ${mp.approachPoint + bVal}`;
    }
    return base;
  }, [problem, ocrSign]);

  const paperImageUrl = useMemo(
    () => customPhoto?.url ?? buildPaperSheetDataUri(samplePaperLines, 500, 264, isDarkTheme),
    [customPhoto, samplePaperLines, isDarkTheme],
  );

  const changeDraftMode = useCallback((mode: WorkbenchDraftMode, ipad?: boolean) => {
    setIpadInkMode(Boolean(ipad));
    setDraftMode(mode);
  }, []);

  const undo = useCallback(() => {
    setTypedHistory(h => {
      if (h.undo.length === 0) return h;
      const prev = h.undo[h.undo.length - 1]!;
      setTypedSteps(prev.steps);
      setLimitValue(prev.limitValue);
      return { undo: h.undo.slice(0, -1), redo: [...h.redo, { steps: [...typedSteps], limitValue }] };
    });
  }, [typedSteps, limitValue]);

  const redo = useCallback(() => {
    setTypedHistory(h => {
      if (h.redo.length === 0) return h;
      const next = h.redo[h.redo.length - 1]!;
      setTypedSteps(next.steps);
      setLimitValue(next.limitValue);
      return { undo: [...h.undo, { steps: [...typedSteps], limitValue }], redo: h.redo.slice(0, -1) };
    });
  }, [typedSteps, limitValue]);

  const changeStep = useCallback(
    (idx: number, val: string) => {
      setTypedHistory(h => ({ undo: [...h.undo.slice(-24), { steps: [...typedSteps], limitValue }], redo: [] }));
      draftDirtyRef.current = true;
      onClearFinding();
      setTypedSteps(prev => prev.map((s, i) => (i === idx ? val : s)));
    },
    [typedSteps, limitValue, onClearFinding],
  );

  const insertStepAfter = useCallback((idx: number) => {
    draftDirtyRef.current = true;
    setTypedSteps(prev => [...prev.slice(0, idx + 1), "", ...prev.slice(idx + 1)]);
  }, []);

  const removeStep = useCallback((idx: number) => {
    draftDirtyRef.current = true;
    setTypedSteps(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  }, []);

  const addStep = useCallback(() => {
    draftDirtyRef.current = true;
    setTypedSteps(prev => [...prev, ""]);
  }, []);

  const changeLimitValue = useCallback(
    (val: string) => {
      draftDirtyRef.current = true;
      onClearFinding();
      setLimitValue(val);
    },
    [onClearFinding],
  );

  const changeCs408Claim = useCallback(
    (idx: number, val: Cs408PageOutcome) => {
      draftDirtyRef.current = true;
      onClearFinding();
      setCs408Claims(prev => prev.map((v, i) => (i === idx ? val : v)));
    },
    [onClearFinding],
  );

  const changeCs408TcpClaim = useCallback(
    (idx: number, val: Cs408TcpClaim) => {
      draftDirtyRef.current = true;
      onClearFinding();
      setCs408TcpClaims(prev => prev.map((v, i) => (i === idx ? val : v)));
    },
    [onClearFinding],
  );

  return {
    draftMode,
    setDraftMode,
    ipadInkMode,
    setIpadInkMode,
    leftHand,
    toggleLeftHand: () => setLeftHand(v => !v),
    ocrSign,
    setOcrSign,
    ocrStripOpen,
    toggleOcrStrip: () => setOcrStripOpen(v => !v),
    showComparePhoto,
    toggleComparePhoto: () => setShowComparePhoto(v => !v),
    customPhoto,
    setCustomPhoto,
    typedSteps,
    setTypedSteps,
    limitValue,
    setLimitValue,
    canUndo: typedHistory.undo.length > 0,
    canRedo: typedHistory.redo.length > 0,
    cs408Claims,
    cs408TcpClaims,
    cs408TcpInvalid,
    setCs408TcpInvalid,
    restoredDraftNotice,
    setRestoredDraftNotice,
    draftDirtyRef,
    samplePaperLines,
    paperImageUrl,
    syncTypedPresetForProblem,
    hydrateForProblem,
    changeDraftMode,
    undo,
    redo,
    changeStep,
    insertStepAfter,
    removeStep,
    addStep,
    changeLimitValue,
    changeCs408Claim,
    changeCs408TcpClaim,
  };
}
