"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CourseScope } from "../studio-course-scope";
import type { WorkbenchSubject } from "../workbench-contract";
import type { TrailItem } from "./compass-constellation-lens";
import {
  clampStageZoom,
  deriveZoomLens,
  type ProbePresetOverride,
  type StageShutter,
  type StageSplit,
} from "./stage-types";

export type UseStudioStageInput = {
  suspended?: boolean;
  initialFocalNodeId: string;
  initialZoom: number;
  initialShutter: StageShutter;
  initialCourseScope?: CourseScope;
  syncRouteKey?: string;
  onDismissOverlays?: () => { handled: boolean };
  onRequestExitClosedBook?: () => void;
  getNodeShortTitle: (nodeId: string) => string;
};

/**
 * V20 Single-Source Stage Coordinate & Navigation Hook (<=160 LOC):
 * Owns courseScope, focalNodeId, continuous zoom, derived lens, split, shutter, 4-step Trail,
 * Shift+H Gravity Anchor, `stageRev` user-priority fence, and the 5-level Escape stack.
 */
export function useStudioStage({
  suspended = false,
  initialFocalNodeId,
  initialZoom,
  initialShutter,
  initialCourseScope = "all",
  syncRouteKey,
  onDismissOverlays,
  onRequestExitClosedBook,
  getNodeShortTitle,
}: UseStudioStageInput) {
  const [courseScope, setCourseScope] = useState<CourseScope>(initialCourseScope);
  const [focalNodeId, setFocalNodeId] = useState<string>(initialFocalNodeId);
  const [zoom, setZoom] = useState<number>(initialZoom);
  const [shutter, setShutter] = useState<StageShutter>(initialShutter);
  const [split, setSplit] = useState<StageSplit>({ kind: "NONE" });
  const [microVeilActive, setMicroVeilActive] = useState(false);
  const [highlightedRefId, setHighlightedRefId] = useState<string | null>(null);
  const [probeOverride, setProbeOverride] = useState<ProbePresetOverride | null>(null);
  const [missionAnchorNodeId, setMissionAnchorNodeId] = useState<string | null>(null);
  const [trail, setTrail] = useState<readonly TrailItem[]>(() => [
    { nodeId: initialFocalNodeId, title: getNodeShortTitle(initialFocalNodeId), zoom: initialZoom },
  ]);
  const [stageRev, setStageRev] = useState(0);
  const stageRevRef = useRef(0);

  const lens = useMemo(() => deriveZoomLens(zoom), [zoom]);

  const bumpStageRev = useCallback(() => {
    const next = stageRevRef.current + 1;
    stageRevRef.current = next;
    setStageRev(next);
    return next;
  }, []);

  const initialShutterRef = useRef(initialShutter);
  initialShutterRef.current = initialShutter;
  const prevRouteKeyRef = useRef<string | undefined>(syncRouteKey);
  useEffect(() => {
    if (syncRouteKey === undefined || prevRouteKeyRef.current === syncRouteKey) return;
    prevRouteKeyRef.current = syncRouteKey;
    bumpStageRev();
    setSplit({ kind: "NONE" });
    setMicroVeilActive(false);
    setShutter(initialShutterRef.current);
    setZoom(clampStageZoom(initialZoom));
  }, [syncRouteKey, initialZoom, bumpStageRev]);

  const recordTrail = useCallback(
    (nodeId: string, z: number) => {
      const title = getNodeShortTitle(nodeId);
      setTrail(prev => {
        const last = prev[prev.length - 1];
        if (last?.nodeId === nodeId) return prev;
        return [...prev.slice(-3), { nodeId, title, zoom: z }];
      });
    },
    [getNodeShortTitle],
  );

  const userSetZoom = useCallback(
    (nextZoom: number) => {
      bumpStageRev();
      setSplit({ kind: "NONE" });
      setMicroVeilActive(false);
      setZoom(clampStageZoom(nextZoom));
    },
    [bumpStageRev],
  );

  const userSelectFocal = useCallback(
    (nodeId: string, nextZoom?: number) => {
      bumpStageRev();
      setSplit({ kind: "NONE" });
      setMicroVeilActive(false);
      setFocalNodeId(nodeId);
      const targetZoom = typeof nextZoom === "number" ? clampStageZoom(nextZoom) : zoom;
      if (typeof nextZoom === "number") setZoom(targetZoom);
      recordTrail(nodeId, targetZoom);
    },
    [bumpStageRev, zoom, recordTrail],
  );

  const enterClosedBook = useCallback(
    (subject: WorkbenchSubject, problemId?: string, anchorNodeId?: string) => {
      bumpStageRev();
      setSplit({ kind: "NONE" });
      setMicroVeilActive(false);
      if (anchorNodeId) {
        setFocalNodeId(anchorNodeId);
        setMissionAnchorNodeId(anchorNodeId);
      }
      setShutter({ mode: "CLOSED_BOOK", subject, problemId: problemId ?? "", originZoom: zoom });
    },
    [bumpStageRev, zoom],
  );

  const exitClosedBook = useCallback(() => {
    bumpStageRev();
    if (shutter.mode === "CLOSED_BOOK") {
      setZoom(shutter.originZoom);
    }
    setShutter({ mode: "OPEN" });
  }, [bumpStageRev, shutter]);

  // Escape Stack (ALWAYS bumps stageRev on split/closed-book exit!) + Shift+H Gravity Return
  useEffect(() => {
    if (suspended) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.shiftKey && (e.key === "H" || e.key === "h") && missionAnchorNodeId && shutter.mode === "OPEN") {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
        userSelectFocal(missionAnchorNodeId, 0.15);
        return;
      }
      if (e.key !== "Escape") return;
      if (onDismissOverlays?.().handled) {
        e.preventDefault();
        return;
      }
      if (microVeilActive) {
        e.preventDefault();
        setMicroVeilActive(false);
      } else if (split.kind !== "NONE") {
        e.preventDefault();
        bumpStageRev();
        setSplit({ kind: "NONE" });
      } else if (shutter.mode === "CLOSED_BOOK") {
        e.preventDefault();
        if (onRequestExitClosedBook) {
          onRequestExitClosedBook();
        } else {
          exitClosedBook();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    suspended,
    missionAnchorNodeId,
    shutter.mode,
    onDismissOverlays,
    onRequestExitClosedBook,
    microVeilActive,
    split.kind,
    bumpStageRev,
    exitClosedBook,
    userSelectFocal,
  ]);

  return {
    courseScope,
    setCourseScope,
    focalNodeId,
    setFocalNodeId,
    zoom,
    setZoom,
    lens,
    shutter,
    setShutter,
    split,
    setSplit,
    microVeilActive,
    setMicroVeilActive,
    highlightedRefId,
    setHighlightedRefId,
    probeOverride,
    setProbeOverride,
    missionAnchorNodeId,
    setMissionAnchorNodeId,
    trail,
    stageRev,
    stageRevRef,
    bumpStageRev,
    userSetZoom,
    userSelectFocal,
    enterClosedBook,
    exitClosedBook,
  };
}
