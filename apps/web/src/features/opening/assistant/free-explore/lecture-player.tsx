"use client";

import { ChevronLeft, ChevronRight, Pause, Play, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ui } from "../../v3/ui/controls";
import { LearningProse } from "../learning-prose";
import type { LectureStep } from "./exploration-parser";

type Props = {
  steps: readonly LectureStep[];
  activeStep: number;
  playing: boolean;
  disabled?: boolean;
  onStepChange: (index: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onExit: () => void;
  onInterruptToAsk?: (step: LectureStep) => void;
};

/**
 * OpenMAIC-inspired synchronized step-by-step lecture director.
 * Focuses one teaching beat at a time with spotlight dimming, progress dots,
 * teacher/peer pacing captions, and instant hand-raise interruption.
 */
export function LecturePlayer({
  steps,
  activeStep,
  playing,
  disabled = false,
  onStepChange,
  onPlayingChange,
  onExit,
  onInterruptToAsk,
}: Props) {
  const safeIndex = Math.max(0, Math.min(activeStep, Math.max(0, steps.length - 1)));
  const current = steps[safeIndex];
  const [pulseKey, setPulseKey] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const onStepChangeRef = useRef(onStepChange);
  const onPlayingChangeRef = useRef(onPlayingChange);
  onStepChangeRef.current = onStepChange;
  onPlayingChangeRef.current = onPlayingChange;

  useEffect(() => {
    sectionRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    setPulseKey(value => value + 1);
  }, [safeIndex]);

  useEffect(() => {
    if (!playing || steps.length <= 1) return;
    const timer = window.setInterval(() => {
      if (safeIndex < steps.length - 1) {
        onStepChangeRef.current(safeIndex + 1);
      } else {
        onPlayingChangeRef.current(false);
      }
    }, 5500);
    return () => window.clearInterval(timer);
  }, [playing, safeIndex, steps.length]);

  if (!current) return null;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label="互动分步讲解"
      data-lecture-player="true"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onExit();
        }
      }}
      className="space-y-3 rounded-panel border border-accent/30 bg-surface p-4 shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-safe:animate-enter"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-cap font-medium ${
              current.speaker === "peer"
                ? "bg-warn-soft text-warn"
                : "bg-accent-soft text-accent"
            }`}
          >
            <Sparkles size={11} aria-hidden="true" />
            {current.speaker === "peer" ? "同伴追问视角" : "互动主讲"}
          </span>
          <span className="text-cap tabular-nums text-text-3">
            第 {safeIndex + 1} / {steps.length} 步 · {current.heading}
          </span>
        </div>
        <button
          type="button"
          className={ui.iconSm}
          aria-label="退出互动讲解"
          onClick={onExit}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {/* Spotlight stack: active step stays illuminated, surrounding beats softly dim */}
      <ol className="space-y-2" aria-label="讲解步骤板书">
        {steps.map((step, index) => {
          const isCurrent = index === safeIndex;
          const selectStep = () => {
            onPlayingChange(false);
            onStepChange(index);
          };
          return (
            <li
              key={step.id}
              onClick={selectStep}
              className={`rounded-ctl px-3 py-2.5 transition-[opacity,background-color,box-shadow] duration-200 ${
                isCurrent
                  ? "bg-accent-soft/60 text-text ring-1 ring-accent/40"
                  : "cursor-pointer bg-transparent text-text-2 opacity-45 hover:bg-surface-2/60 hover:opacity-80"
              }`}
            >
              <button
                type="button"
                onClick={event => {
                  event.stopPropagation();
                  selectStep();
                }}
                aria-current={isCurrent ? "step" : undefined}
                className="flex w-full items-center gap-2 text-left text-cap font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span
                  key={isCurrent ? `dot-${pulseKey}` : step.id}
                  aria-hidden="true"
                  className={`size-2 shrink-0 rounded-full ${
                    isCurrent
                      ? "bg-accent motion-safe:animate-pulse"
                      : index < safeIndex
                        ? "bg-accent/50"
                        : "bg-line-strong"
                  }`}
                />
                <span>{step.heading}</span>
              </button>
              <div className="mt-1 text-ui leading-6">
                <LearningProse text={step.rawBody ?? step.body} />
              </div>
            </li>
          );
        })}
      </ol>

      {/* Quiet pacing & hand-raise bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2.5">
        <div className="flex items-center gap-1.5" role="group" aria-label="讲解进度">
          {steps.map((step, index) => (
            <button
              key={step.id}
              type="button"
              aria-label={`跳到第 ${index + 1} 步`}
              onClick={() => {
                onPlayingChange(false);
                onStepChange(index);
              }}
              className={`h-1.5 rounded-pill transition-colors duration-200 ${
                index === safeIndex
                  ? "w-6 bg-accent"
                  : index < safeIndex
                    ? "w-3.5 bg-accent/45"
                    : "w-3.5 bg-line-strong"
              }`}
            />
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onInterruptToAsk ? (
            <button
              type="button"
              disabled={disabled}
              className={ui.toolbarButton}
              onClick={() => {
                onPlayingChange(false);
                onInterruptToAsk(current);
              }}
            >
              举手插话
            </button>
          ) : null}
          <button
            type="button"
            className={ui.iconSm}
            aria-label="上一步"
            disabled={safeIndex === 0}
            onClick={() => {
              onPlayingChange(false);
              onStepChange(safeIndex - 1);
            }}
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={ui.primary}
            onClick={() => {
              if (!playing && safeIndex >= steps.length - 1) {
                onStepChange(0);
                onPlayingChange(true);
                return;
              }
              onPlayingChange(!playing);
            }}
          >
            {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            {playing ? "暂停" : safeIndex === steps.length - 1 ? "重播" : "继续"}
          </button>
          <button
            type="button"
            className={ui.iconSm}
            aria-label="下一步"
            disabled={safeIndex >= steps.length - 1}
            onClick={() => {
              onPlayingChange(false);
              onStepChange(safeIndex + 1);
            }}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
