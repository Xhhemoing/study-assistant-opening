"use client";

import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeftRight, ArrowRight, BookmarkPlus, Check, PanelRightOpen, Plus, Sigma, X } from "lucide-react";
import {
  FREE_EXPLORE_CONCEPTS,
  FREE_EXPLORE_MODULES,
} from "../free-explore-curriculum";
import {
  projectLensForFocal,
  type KnowledgeAtomGraph,
} from "../knowledge-atom-graph";
import type { StudioC408ProgramId } from "../studio-c408-programs";
import type { StudioGroundedSourceChunk } from "../studio-agent-service";
import type { CourseScope } from "../studio-course-scope";
import { getPrimarySourcesForAtom } from "../studio-primary-sources";
import type { WorkbenchSubject } from "../workbench-contract";
import { getAtomDepthProfile } from "./atom-depth-content";
import { FrostedMicroShutter } from "./frosted-micro-shutter";
import { weaveInlineTerms } from "./inline-term-weaver";
import { ParametricProbeRegistry } from "./parametric-probe-registry";
import { SelectionInkPopover } from "./selection-ink-popover";
import type { CompanionToolTab, MarginTraceItem, ProbePresetOverride, StudyDepth } from "./stage-types";
import { StudyDepthToggle } from "./study-depth-toggle";

export type LivingBookLensProps = {
  graph: KnowledgeAtomGraph;
  courseScope: CourseScope;
  focalNodeId: string;
  zoom: number;
  studyDepth: StudyDepth;
  microVeilActive: boolean;
  activeSessionToken?: string;
  excludeDrillProblemIds: readonly string[];
  lastErrorSignature?: string;
  marginTraces: readonly MarginTraceItem[];
  groundedSources: readonly StudioGroundedSourceChunk[];
  probeOverride?: ProbePresetOverride | null;
  onChangeStudyDepth: (next: StudyDepth) => void;
  onToggleMicroVeil: (next: boolean) => void;
  onToggleTraceExpanded: (traceId: string) => void;
  onSelectFocal: (nodeId: string, nextZoom?: number) => void;
  onOpenCommandPalette: () => void;
  onOpenCompanion: (tab: CompanionToolTab) => void;
  onOpenVmScratch?: (programId: StudioC408ProgramId) => void;
  onSendSelectionToScratch: (selectedText: string) => void;
  onAddMarginStamp: (summary: string) => void;
  onSaveNote: (cue: string, body: string, sourceLabel: string) => void;
  onParkDoubt: (text: string) => void;
  onExposeExample?: (problemId: string) => void;
  onEnterClosedBook: (subject: WorkbenchSubject, problemId?: string, extraExcludeIds?: readonly string[]) => void;
};

/**
 * V22 Pure Serene Z2 精学 Living Interactive Lesson (Zero Z3 Duplication + Unified 活工作舱):
 * - Centered 64ch editorial column (deletes the redundant right aside in favor of the dockable 活工作舱).
 * - Owns intuitive woven concepts, interactive dynamic figure, predict-next-step worked proofs,
 *   in-place SelectionInkPopover (4-angle real `explain_passage` right at the selection!), and FrostedMicroShutter.
 * - Distinct from Z3 原书 (which owns archival primary-source verbatim passages & uploaded handout folios).
 */
export function LivingBookLens({
  graph,
  courseScope,
  focalNodeId,
  zoom,
  studyDepth,
  microVeilActive,
  activeSessionToken,
  excludeDrillProblemIds,
  lastErrorSignature,
  marginTraces,
  groundedSources,
  probeOverride,
  onChangeStudyDepth,
  onToggleMicroVeil,
  onToggleTraceExpanded,
  onSelectFocal,
  onOpenCommandPalette,
  onOpenCompanion,
  onOpenVmScratch,
  onSendSelectionToScratch,
  onAddMarginStamp,
  onSaveNote,
  onParkDoubt,
  onExposeExample,
  onEnterClosedBook,
}: LivingBookLensProps) {
  const [openTermId, setOpenTermId] = useState<string | null>(null);
  const [revealedExamples, setRevealedExamples] = useState<Record<string, boolean>>({});
  const [noteSaved, setNoteSaved] = useState(false);
  const [doubtFormOpen, setDoubtFormOpen] = useState(false);
  const [doubtDraft, setDoubtDraft] = useState("");

  const projected = useMemo(
    () => projectLensForFocal(graph, focalNodeId, zoom, courseScope),
    [graph, focalNodeId, zoom, courseScope],
  );
  const { focal, upstreamOneHop, downstreamOneHop } = projected;

  const matchedModule = useMemo(
    () => FREE_EXPLORE_MODULES.find(m => m.id === focal.moduleId) ?? FREE_EXPLORE_MODULES[0]!,
    [focal.moduleId],
  );
  const atomProfile = useMemo(() => getAtomDepthProfile(focal.id), [focal.id]);
  const atomSources = useMemo(() => getPrimarySourcesForAtom(focal.id), [focal.id]);

  // Unified depth truth: `shallow` => skeleton要点, `standard` => full推导, `deep` => full推导 + 严谨边界反例与原典
  const isFullDetail = studyDepth !== "shallow" && zoom >= 0.68;
  const isDeepRigorous = studyDepth === "deep";
  const nodeTraces = useMemo(
    () => marginTraces.filter(t => t.nodeId === focal.id || t.kind === "director_note"),
    [marginTraces, focal.id],
  );

  const allSectionConcepts = useMemo(() => {
    const ids = new Set<string>(focal.conceptIds);
    if (atomProfile?.ownsModuleSections !== false) {
      for (const sec of matchedModule.sections) {
        for (const cid of sec.conceptIds) ids.add(cid);
      }
    }
    return [...ids]
      .map(id => FREE_EXPLORE_CONCEPTS[id])
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [focal.conceptIds, matchedModule.sections, atomProfile]);

  const activeTerm = openTermId ? FREE_EXPLORE_CONCEPTS[openTermId] ?? null : null;
  // Only render shared module sections when THIS atom is the primary owner of that module;
  // secondary atoms render their own dedicated per-atom derivation so topics NEVER cross-contaminate!
  const sections = atomProfile?.ownsModuleSections === false ? [] : matchedModule.sections.slice(0, 3);
  const shortTitle = focal.title.split("·")[0]?.trim() || focal.title;

  const toggleTerm = (id: string) => setOpenTermId(prev => (prev === id ? null : id));

  function handleSubmitDoubt(e: FormEvent) {
    e.preventDefault();
    const clean = doubtDraft.trim();
    if (!clean) return;
    onParkDoubt(clean);
    setDoubtDraft("");
    setDoubtFormOpen(false);
  }

  const wovenSkeleton = useMemo(
    () => weaveInlineTerms(focal.skeleton, allSectionConcepts, openTermId, toggleTerm),
    [focal.skeleton, allSectionConcepts, openTermId],
  );
  const unmatchedConcepts = useMemo(
    () => allSectionConcepts.filter(c => !wovenSkeleton.matchedIds.has(c.id)),
    [allSectionConcepts, wovenSkeleton.matchedIds],
  );

  return (
    <article
      aria-label="精学互动阅读页"
      data-testid="lens-z2-living-book"
      data-study-depth={studyDepth}
      data-book-density={isFullDetail ? "full" : "skeleton"}
      className="mx-auto w-full max-w-[740px] px-4 pb-32 pt-6 sm:px-8"
    >
      {/* Slim 1-Line Context & Companion Handoff Bar */}
      <nav aria-label="本节快捷切换" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-cap text-text-2">
        {upstreamOneHop.slice(0, 1).map(({ node }) => (
          <button
            key={node.id}
            type="button"
            onClick={() => onSelectFocal(node.id, zoom)}
            className="transition-colors hover:text-studio-pine"
          >
            ← {node.title.split("·")[0]?.trim()}
          </button>
        ))}
        {downstreamOneHop.slice(0, 1).map(({ node }) => (
          <button
            key={node.id}
            type="button"
            onClick={() => onSelectFocal(node.id, zoom)}
            className="transition-colors hover:text-studio-pine"
          >
            {node.title.split("·")[0]?.trim()} →
          </button>
        ))}

        <div className="ml-auto flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="z2-open-scratch-btn"
            onClick={() => onOpenCompanion("scratch")}
            className="inline-flex items-center gap-1 font-medium text-studio-pine hover:underline"
          >
            <Sigma size={12} aria-hidden="true" />
            <span>边读边验算</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenCompanion("source")}
            className="inline-flex items-center gap-1 text-text-2 hover:text-studio-pine"
          >
            <PanelRightOpen size={12} aria-hidden="true" />
            <span>侧栏对照原典</span>
          </button>
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="inline-flex items-center gap-1 text-text-2 hover:text-studio-pine"
          >
            <ArrowLeftRight size={12} aria-hidden="true" />
            <span>对比</span>
          </button>
          <button
            type="button"
            data-testid="z2-density-toggle-btn"
            onClick={() => {
              if (isFullDetail) {
                onChangeStudyDepth("shallow");
                onSelectFocal(focal.id, 0.62);
              } else {
                onChangeStudyDepth("standard");
                onSelectFocal(focal.id, 0.76);
              }
            }}
            className="font-medium text-studio-pine hover:underline"
          >
            {isFullDetail ? "只看要点" : "展开完整推导"}
          </button>
        </div>
      </nav>

      <div className="space-y-6">
        <header className="studio-v16-chapter-rule">
          <div className="flex flex-wrap items-center justify-between gap-2 text-cap">
            <span className="font-medium text-studio-pine">
              精学推演 · 划选任意句子原地讲透或送进活草稿
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  onSaveNote(
                    shortTitle.slice(0, 16),
                    `${focal.skeleton}${focal.pitfall ? ` 易错：${focal.pitfall}` : ""}`,
                    "精学摘录",
                  );
                  setNoteSaved(true);
                }}
                className="inline-flex items-center gap-1 text-micro font-medium text-text-2 hover:text-studio-pine"
              >
                {noteSaved ? <Check size={12} aria-hidden="true" className="text-verified" /> : <BookmarkPlus size={12} aria-hidden="true" />}
                <span>{noteSaved ? "已同步到活工作舱手记" : "摘录要点"}</span>
              </button>
              <button
                type="button"
                data-testid="toggle-doubt-form-btn"
                onClick={() => setDoubtFormOpen(v => !v)}
                className="inline-flex items-center gap-1 text-micro font-medium text-text-2 hover:text-studio-pine"
              >
                {doubtFormOpen ? <X size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                <span>{doubtFormOpen ? "收起" : "记疑问"}</span>
              </button>
            </div>
          </div>
          {doubtFormOpen ? (
            <form onSubmit={handleSubmitDoubt} className="mt-2.5 flex gap-1.5 animate-enter">
              <input
                data-testid="living-book-doubt-input"
                type="text"
                value={doubtDraft}
                onChange={e => setDoubtDraft(e.target.value)}
                placeholder="记下卡住的点，不打断阅读…"
                aria-label="记下本节疑问"
                className="min-h-8 min-w-0 flex-1 rounded-ctl bg-studio-well px-2.5 text-cap text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
              />
              <button
                type="submit"
                data-testid="living-book-doubt-save"
                disabled={!doubtDraft.trim()}
                className="min-h-8 shrink-0 rounded-pill bg-studio-pine px-3 text-micro font-semibold text-studio-on-pine disabled:opacity-40"
              >
                暂存
              </button>
            </form>
          ) : null}
          <h1
            data-testid="stage-focal-heading"
            className="mt-1.5 font-serif text-[25px] font-semibold leading-[1.35] text-text sm:text-[28px]"
          >
            {focal.title}
          </h1>
          <div className="mt-3">
            <StudyDepthToggle
              depth={studyDepth}
              topicLabel={shortTitle}
              onChange={next => {
                onChangeStudyDepth(next);
                onSelectFocal(focal.id, next === "shallow" ? 0.62 : 0.76);
              }}
            />
          </div>
        </header>

        <SelectionInkPopover
          disabled={microVeilActive}
          sourceView="explore"
          activeSessionToken={activeSessionToken}
          groundedSources={groundedSources}
          onSaveNote={sel => onSaveNote(shortTitle.slice(0, 16), sel, "精学划词")}
          onParkDoubt={sel => onParkDoubt(`[${shortTitle}] ${sel}`)}
          onSendToScratch={onSendSelectionToScratch}
        >
          <div className="relative">
            <div
              data-testid="living-book-derivation-body"
              aria-hidden={microVeilActive || undefined}
              inert={microVeilActive || undefined}
              className="space-y-6 transition-opacity duration-200"
            >
              {/* Beat 1: Depth-Aware Lead — Shallow leads with everyday intuition; Deep promotes strict theorems & counterexamples above the fold! */}
              {studyDepth === "shallow" && atomProfile ? (
                <div
                  data-testid="living-book-shallow-intuition"
                  className="v19-well border-l-2 border-l-studio-pine px-4 py-3 text-ui leading-relaxed"
                >
                  <p className="text-micro font-semibold text-studio-pine">
                    浅 · 先用一句话看懂本质
                  </p>
                  <p className="mt-1 font-serif text-[16.5px] leading-[1.78] text-text">
                    {atomProfile.shallowIntuition}
                  </p>
                  <p className="mt-2 text-cap text-text-2">
                    <strong className="text-studio-pine">一步自查：</strong>
                    {atomProfile.shallowChecklist}
                  </p>
                </div>
              ) : null}

              <p className="font-serif text-[17.5px] font-medium leading-[1.82] text-text">
                {wovenSkeleton.nodes}
              </p>

              {focal.generalFormula ? (
                <div
                  data-epistemic="rule_verified"
                  className="v19-well overflow-x-auto px-5 py-3.5 font-[family-name:var(--font-math)] text-[16.5px] leading-relaxed text-text"
                >
                  {focal.generalFormula}
                </div>
              ) : null}

              {isDeepRigorous && atomProfile ? (
                <section
                  data-testid="living-book-deep-rigorous"
                  data-epistemic="rule_verified"
                  className="space-y-3 rounded-md border border-studio-pine-border bg-studio-well/60 p-4 animate-enter"
                >
                  <p className="text-micro font-semibold text-studio-pine">深 · 严谨条件、边界反例与原典对照</p>
                  <h2 className="font-serif text-[19px] font-semibold text-text">
                    {atomProfile.deepRigorous.heading}
                  </h2>
                  <ul className="space-y-2 text-ui leading-relaxed text-text">
                    {atomProfile.deepRigorous.strictConditions.map((cond, idx) => (
                      <li key={idx} className="border-l-2 border-l-studio-pine pl-3.5 font-serif">
                        {cond}
                      </li>
                    ))}
                  </ul>
                  <p className="border-l-2 border-l-vermilion bg-studio-panel px-3.5 py-2.5 text-ui leading-relaxed text-text">
                    {atomProfile.deepRigorous.counterexample}
                  </p>
                  <p className="text-cap font-medium text-text-2">
                    {atomProfile.deepRigorous.extensionPrompt}
                  </p>
                  {atomSources[0] ? (
                    <div className="rounded-md border border-line bg-studio-panel space-y-1.5 p-3.5 text-cap" data-epistemic="source_quoted">
                      <p className="font-semibold text-studio-pine">
                        对应原典 · {atomSources[0].sourceTitle}（{atomSources[0].locator}）
                      </p>
                      <p className="font-serif leading-relaxed text-text-2">
                        {atomSources[0].archivalPassage}
                      </p>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {focal.pitfall ? (
                <p className="border-l-2 border-l-warn pl-3.5 text-ui leading-relaxed text-text-2">
                  <strong className="text-warn">考场易错红线：</strong>
                  {focal.pitfall}
                </p>
              ) : null}

              {unmatchedConcepts.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-cap text-text-2">
                  <span>术语白话展开：</span>
                  {unmatchedConcepts.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      data-testid={`fractal-term-${c.id}`}
                      aria-expanded={openTermId === c.id}
                      onClick={() => toggleTerm(c.id)}
                      className="v19-term-link text-ui font-medium"
                    >
                      {c.term}
                    </button>
                  ))}
                </div>
              ) : null}

              {activeTerm ? (
                <div
                  data-testid="fractal-concept-foldout"
                  data-epistemic="source_quoted"
                  className="v19-well space-y-2 p-4 text-ui leading-relaxed animate-enter"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="font-serif text-read text-studio-pine">{activeTerm.term}</strong>
                    <button
                      type="button"
                      onClick={() => setOpenTermId(null)}
                      className="text-cap text-text-3 hover:text-text"
                    >
                      收起
                    </button>
                  </div>
                  <p className="font-serif text-text">{activeTerm.perspectives.plain}</p>
                  <p className="border-l-2 border-l-warn pl-3 text-cap text-text-2">
                    <strong className="text-text">反例：</strong>
                    {activeTerm.perspectives.counter}
                  </p>
                </div>
              ) : null}

              {/* Beat 2: Interactive Dynamic Figure (ONLY rendered in Z2, zero Z0/Z3 duplication!) */}
              <div className="v19-hair-t v19-hair-b py-4">
                <ParametricProbeRegistry node={focal} presetOverride={probeOverride} />
              </div>

              {/* Smooth Continuous Grid Expansion: Shallow (要点直觉) <-> Standard (完整推导) <-> Deep (严谨拔高) */}
              <div
                data-testid="living-book-full-sections"
                data-open={isFullDetail ? "true" : "false"}
                aria-hidden={!isFullDetail || undefined}
                inert={!isFullDetail || undefined}
                className="v19-z2-expand"
              >
                <div className="v19-z2-expand-inner space-y-7 pt-1">
                  <p className="font-serif text-[16.5px] leading-[1.82] text-text-2">{focal.body}</p>

                  {atomProfile ? (
                    <section
                      data-testid="living-book-atom-example"
                      className="v19-hair-t space-y-3 pt-6"
                    >
                      <p className="text-micro font-semibold text-studio-pine">中 · 本节专属推导与例题</p>
                      <h2 className="font-serif text-[19px] font-semibold text-text">
                        {atomProfile.standardExample.heading}
                      </h2>
                      <p className="font-serif text-[16px] leading-relaxed text-text">
                        {atomProfile.standardExample.problem}
                      </p>
                      {!revealedExamples[`atom-${focal.id}`] ? (
                        <button
                          type="button"
                          data-testid="atom-example-reveal-btn"
                          onClick={() => {
                            setRevealedExamples(prev => ({ ...prev, [`atom-${focal.id}`]: true }));
                            onExposeExample?.(focal.linkedProblemId);
                          }}
                          className="studio-v16-cloze"
                        >
                          先自己想一步 · 展开本节分步推导
                        </button>
                      ) : (
                        <div className="v19-well space-y-2 p-4 text-ui leading-relaxed animate-enter">
                          {atomProfile.standardExample.steps.map((st, idx) => (
                            <p key={idx} className="font-serif text-ui leading-relaxed text-text">
                              {st}
                            </p>
                          ))}
                          <p className="pt-1 text-cap font-medium text-studio-pine">
                            核心要点：{atomProfile.standardExample.takeaway}
                          </p>
                        </div>
                      )}
                    </section>
                  ) : null}

                  {sections.map(sec => {
                    const exKey = `${matchedModule.id}-${sec.id}`;
                    const exOpen = Boolean(revealedExamples[exKey]);
                    return (
                      <section key={sec.id} id={`sec-${sec.id}`} className="v19-hair-t space-y-3.5 pt-6">
                        <h2 className="font-serif text-[19px] font-semibold text-text">{sec.heading}</h2>
                        {sec.paragraphs.map((para, i) => (
                          <p key={i} className="font-serif text-[16.5px] leading-[1.82] text-text-2">
                            {para}
                          </p>
                        ))}
                        {sec.theoremBox ? (
                          <div data-epistemic="rule_verified" className="py-0.5 pl-4">
                            <p className="text-cap font-semibold text-studio-pine">{sec.theoremBox.label}</p>
                            <p className="mt-1 font-serif text-[16px] leading-relaxed text-text">
                              {sec.theoremBox.statement}
                            </p>
                            {sec.theoremBox.conditions ? (
                              <p className="mt-1 text-cap text-text-3">前提：{sec.theoremBox.conditions}</p>
                            ) : null}
                          </div>
                        ) : null}
                        {sec.codeBlock ? (
                          <pre className="v19-well overflow-x-auto p-4 font-mono text-cap leading-relaxed text-text">
                            <code>{sec.codeBlock.code}</code>
                          </pre>
                        ) : null}
                        {sec.workedExample ? (
                          <div className="space-y-2.5 pt-1">
                            <p className="text-cap font-semibold text-text-3">{sec.workedExample.label}</p>
                            <p className="font-serif text-[16px] leading-relaxed text-text">{sec.workedExample.problem}</p>
                            {!exOpen ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevealedExamples(prev => ({ ...prev, [exKey]: true }));
                                  onExposeExample?.(focal.linkedProblemId);
                                }}
                                className="studio-v16-cloze"
                              >
                                先自己想一步 · 展开完整推导
                              </button>
                            ) : (
                              <div className="v19-well space-y-2 p-4 text-ui leading-relaxed animate-enter">
                                {sec.workedExample.steps.map((st, idx) => (
                                  <p key={idx} className="font-serif text-ui leading-relaxed text-text">
                                    {st}
                                  </p>
                                ))}
                                <p className="pt-1 text-cap font-medium text-studio-pine">
                                  要点：{sec.workedExample.takeaway}
                                </p>
                              </div>
                            )}
                          </div>
                        ) : null}
                      </section>
                    );
                  })}
                </div>
              </div>

              {!isFullDetail ? (
                <div className="pt-1">
                  <button
                    type="button"
                    data-testid="living-book-expand-detail-btn"
                    onClick={() => {
                      onChangeStudyDepth("standard");
                      onSelectFocal(focal.id, 0.76);
                    }}
                    className="inline-flex min-h-10 items-center gap-1 text-ui font-medium text-studio-pine hover:underline"
                  >
                    <span>切到「中 · 标准推导」看完整例题</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              ) : studyDepth === "standard" && atomProfile ? (
                <div className="pt-1">
                  <button
                    type="button"
                    data-testid="living-book-expand-deep-btn"
                    onClick={() => onChangeStudyDepth("deep")}
                    className="inline-flex min-h-10 items-center gap-1 text-ui font-medium text-studio-pine hover:underline"
                  >
                    <span>切到「深 · 严谨拔高」看严格前提与边界反例</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>

            {/* Full-Section Frosted Anti-Spoiler Veil */}
            <div
              data-testid="micro-check-frosted-veil"
              aria-hidden={!microVeilActive}
              className={`v19-frosted-veil absolute inset-0 z-10 flex items-center justify-center rounded-[12px] transition-opacity duration-300 ${
                microVeilActive ? "opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              {microVeilActive ? (
                <span className="v19-elevated rounded-pill px-4 py-2 text-cap font-semibold text-studio-pine">
                  已遮住上方推导 · 做对下方随堂自测就自动揭开
                </span>
              ) : null}
            </div>
          </div>
        </SelectionInkPopover>

        {/* Quiet Inline Learning Traces (e.g. Micro-Check Pass Stamps & Director Notes) */}
        {nodeTraces.length > 0 ? (
          <div data-testid="tufte-margin-traces" className="v19-hair-t space-y-2 pt-4 text-cap">
            <p className="font-semibold text-text-3">本节已留痕 ({nodeTraces.length})</p>
            {nodeTraces.map(trace => {
              const traceEpistemic = trace.verifiedByRules
                ? "rule_verified"
                : trace.citations && trace.citations.length > 0
                  ? "source_quoted"
                  : "unverified_note";
              return trace.expanded ? (
                <div
                  key={trace.id}
                  data-testid={`margin-trace-expanded-${trace.id}`}
                  data-epistemic={traceEpistemic}
                  className="v19-well space-y-1.5 p-3 animate-enter"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-studio-pine">{trace.title}</span>
                    <button
                      type="button"
                      onClick={() => onToggleTraceExpanded(trace.id)}
                      className="text-micro text-text-3 hover:text-text"
                    >
                      收起
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed text-text-2">{trace.body}</p>
                  {trace.citations && trace.citations.length > 0 ? (
                    <p className="font-mono text-micro text-studio-pine">
                      引自《{trace.citations[0]!.sourceTitle} · {trace.citations[0]!.heading}》
                    </p>
                  ) : null}
                </div>
              ) : (
                <button
                  key={trace.id}
                  type="button"
                  data-testid={`margin-stamp-${trace.id}`}
                  data-epistemic={traceEpistemic}
                  onClick={() => onToggleTraceExpanded(trace.id)}
                  className="flex min-h-[28px] w-full items-center justify-between gap-2 pl-2.5 text-left text-text-2 transition-colors hover:text-studio-pine"
                >
                  <span className="truncate">
                    {trace.verifiedByRules ? "✓" : "·"} {trace.title}
                  </span>
                  <span className="shrink-0 text-micro text-studio-pine">展开</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Beat 3: Quiet Bottom Micro-Check Ribbon */}
        <FrostedMicroShutter
          node={focal}
          active={microVeilActive}
          activeSessionToken={activeSessionToken}
          excludeProblemIds={excludeDrillProblemIds}
          preferredErrorSignature={lastErrorSignature}
          onToggleActive={onToggleMicroVeil}
          onPassedStamp={onAddMarginStamp}
          onOpenVmScratch={onOpenVmScratch}
          onEnterClosedBook={onEnterClosedBook}
        />
      </div>
    </article>
  );
}
