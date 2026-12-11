"use client";

import { useCallback, useRef, useState } from "react";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { StudioAgentReply, StudioGroundedSourceChunk } from "../studio-agent-service";
import type { PersistedMarginTrace } from "../studio-local-store";
import type { WorkbenchSubject } from "../workbench-contract";
import {
  clampStageZoom,
  type ProbePresetOverride,
  type StageShutter,
  type StageSplit,
  type ZoomLens,
} from "./stage-types";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";

export type UseStudioDirectorInput = {
  shutter: StageShutter;
  activeLens: ZoomLens;
  focalNode: KnowledgeAtomNode;
  activeSessionToken?: string;
  groundedSources: readonly StudioGroundedSourceChunk[];
  stageRevRef: React.MutableRefObject<number>;
  getClosedBookClaimedExpr: () => string | undefined;
  askClosedBookCompanion: (q: string, claimedExpr?: string) => Promise<{ subtitle: string } | null>;
  stageMutators: {
    setSplit: (s: StageSplit) => void;
    setFocalNodeId: (id: string) => void;
    setZoom: (z: number) => void;
    setHighlightedRefId: (id: string | null) => void;
    setProbeOverride: (p: ProbePresetOverride | null) => void;
    setMicroVeilActive: (v: boolean) => void;
    enterClosedBook: (subject: WorkbenchSubject, problemId?: string) => void;
    appendMarginTrace: (trace: PersistedMarginTrace) => void;
  };
};

/**
 * V20 Stage-Fenced Ambient Director Hook (<=140 LOC):
 * - Enforces FETCH_TIMEOUT_MS so weak networks never freeze the director input.
 * - Strictly fences BOTH `directorSubtitle` (<=36 chars) AND all 8 director ops behind `expectedRev === stageRevRef.current`!
 * - Handles `enter_closed_book`, `split_compare`, `mount_probe`, `highlight_evidence` (auto-Z3),
 *   `spawn_micro_check` (syncing focalNodeId), `triage_overview`, and persisted `weave_margin_note`.
 */
export function useStudioDirector({
  shutter,
  activeLens,
  focalNode,
  activeSessionToken,
  groundedSources,
  stageRevRef,
  getClosedBookClaimedExpr,
  askClosedBookCompanion,
  stageMutators,
}: UseStudioDirectorInput) {
  const [directorSubtitle, setDirectorSubtitle] = useState(
    "学习助手：点上方由浅入深切换，或直接说想对比、查原书、出题",
  );
  const [directorBusy, setDirectorBusy] = useState(false);
  const directorReqSeqRef = useRef(0);

  const handleDirectorSubmit = useCallback(
    async (promptText: string) => {
      const clean = promptText.trim();
      if (!clean || directorBusy) return;
      setDirectorBusy(true);
      const reqSeq = ++directorReqSeqRef.current;
      const expectedRev = stageRevRef.current;

      try {
        if (shutter.mode === "CLOSED_BOOK") {
          const comp = await askClosedBookCompanion(clean, getClosedBookClaimedExpr());
          if (reqSeq !== directorReqSeqRef.current) return;
          if (comp) setDirectorSubtitle(comp.subtitle.slice(0, 36));
          return;
        }

        const res = await fetchJsonWithTimeout<StudioAgentReply>("/api/opening/practice/workbench/studio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "agent_ask",
            prompt: clean,
            activeSessionToken,
            closedBookMode: false,
            peerView: activeLens === "Z2_LIVING_BOOK" ? "explore" : "agent",
            activeContext: {
              view: activeLens,
              courseId: focalNode.courseId,
              moduleId: focalNode.moduleId,
              moduleTitle: focalNode.title,
            },
            groundedSources,
          }),
        });

        if (reqSeq !== directorReqSeqRef.current) return;
        if (!res.ok) {
          setDirectorSubtitle("助手暂未连通，可直接点上方切换或闭卷自测");
          return;
        }

        // Strict stageRev fence: if user interacted while director was in flight, drop BOTH subtitle & viewport ops!
        if (expectedRev !== stageRevRef.current) return;

        const reply = res.data;
        if (reply.directorSubtitle) {
          setDirectorSubtitle(reply.directorSubtitle.slice(0, 36));
        }
        if (!reply.directorOps) return;

        let enteredCompare = false;
        let focusedNodeFromOp: string | null = null;
        for (const op of reply.directorOps) {
          if (op.op === "enter_closed_book") {
            stageMutators.enterClosedBook(op.subject, op.problemId);
            return;
          }
          if (op.op === "triage_overview") {
            stageMutators.setSplit({ kind: "NONE" });
            stageMutators.setFocalNodeId(op.focusNodeId);
            stageMutators.setZoom(0.15);
          } else if (op.op === "split_compare") {
            enteredCompare = true;
            stageMutators.setSplit({
              kind: "COMPARE_NODES",
              leftNodeId: op.leftNodeId,
              rightNodeId: op.rightNodeId,
              compareAxis: op.compareAxis,
            });
            stageMutators.setFocalNodeId(op.leftNodeId);
          } else if (op.op === "focus_node" && !enteredCompare) {
            focusedNodeFromOp = op.nodeId;
            stageMutators.setFocalNodeId(op.nodeId);
            stageMutators.setZoom(clampStageZoom(op.zoom));
          } else if (op.op === "highlight_evidence") {
            stageMutators.setHighlightedRefId(op.refId);
            if (!enteredCompare && !reply.directorOps.some(o => o.op === "spawn_micro_check")) {
              stageMutators.setZoom(0.95);
            }
          } else if (op.op === "mount_probe") {
            stageMutators.setProbeOverride({
              nodeId: op.nodeId,
              beladyFrames: op.beladyFrames,
              tcpEvent: op.tcpEvent,
              radicalK: op.radicalK,
              lhopitalCase: op.lhopitalCase,
              limitDeltaPow: op.limitDeltaPow,
            });
          } else if (op.op === "spawn_micro_check" && !enteredCompare) {
            if (focusedNodeFromOp) stageMutators.setFocalNodeId(focusedNodeFromOp);
            stageMutators.setZoom(0.74);
            stageMutators.setMicroVeilActive(true);
          } else if (op.op === "weave_margin_note") {
            stageMutators.appendMarginTrace({
              id: op.actionId,
              nodeId: op.nodeId,
              courseId: op.nodeId.startsWith("408.") ? "cs408" : "math",
              kind: "director_note",
              title: op.title,
              body: op.body,
              citations: op.citations,
              verifiedByRules: op.verifiedByRules,
              expanded: true,
              createdAt: Date.now(),
            });
          }
        }
      } finally {
        if (reqSeq === directorReqSeqRef.current) setDirectorBusy(false);
      }
    },
    [
      directorBusy,
      stageRevRef,
      shutter.mode,
      askClosedBookCompanion,
      getClosedBookClaimedExpr,
      activeSessionToken,
      activeLens,
      focalNode.courseId,
      focalNode.moduleId,
      focalNode.title,
      groundedSources,
      stageMutators,
    ],
  );

  return {
    directorSubtitle,
    setDirectorSubtitle,
    directorBusy,
    handleDirectorSubmit,
  };
}
