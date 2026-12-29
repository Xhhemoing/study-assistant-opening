"use client";

import { SlidersHorizontal } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import type { StudyDepth } from "../practice/v19/stage-types";

export type StudyDepthLevel = 1 | 2 | 3 | 4 | 5;

export interface StudyDepthSpec {
  level: StudyDepthLevel;
  label: string;
  enLabel: string;
  summary: string;
  enSummary: string;
  promptHint: string;
}

export const STUDY_DEPTH_LEVELS: readonly StudyDepthSpec[] = [
  {
    level: 1,
    label: "速览",
    enLabel: "Brief",
    summary: "一句话核心直觉，先看清结论与用途",
    enSummary: "One-sentence core intuition first",
    promptHint: "请按 L1 速览程度回答：先用一句话讲清核心直觉和结论，尽量精炼。",
  },
  {
    level: 2,
    label: "脉络",
    enLabel: "Outline",
    summary: "概念关系、适用前提与关键公式",
    enSummary: "Concept links, assumptions, and key formula",
    promptHint: "请按 L2 脉络程度回答：给出概念关系、前置条件和核心公式。",
  },
  {
    level: 3,
    label: "例题",
    enLabel: "Worked",
    summary: "结合具体例题与可手算的小步骤",
    enSummary: "Concrete worked example with hand steps",
    promptHint: "请按 L3 例题程度回答：配一道直观例题并拆出关键步骤。",
  },
  {
    level: 4,
    label: "推导",
    enLabel: "Proof",
    summary: "逐步推导、关键变形与常见易错点",
    enSummary: "Step-by-step derivation and pitfalls",
    promptHint: "请按 L4 推导程度回答：完整写出分步推导，并标出最容易错的一步。",
  },
  {
    level: 5,
    label: "原文",
    enLabel: "Full",
    summary: "完整推导并尽量对照讲义或定理原文",
    enSummary: "Full derivation aligned with source text",
    promptHint: "请按 L5 原文程度回答：完整推导，并对照讲义或定理严格条件逐项说明。",
  },
] as const;

const STORAGE_KEY = "aistudy:study-depth:v1";
const listeners = new Set<() => void>();
let cachedDepth: StudyDepthLevel = 2;

const levels = { shallow: 1, standard: 3, deep: 4 } as const;
export function practiceDepth(level: StudyDepthLevel): StudyDepth {
  return level === 1 ? "shallow" : level >= 4 ? "deep" : "standard";
}
export function selectPracticeDepth(depth: StudyDepth) {
  if (practiceDepth(readDepth()) !== depth) setStudyDepthLevel(levels[depth]);
}

function parseDepth(raw: string | null): StudyDepthLevel {
  const num = Number(raw);
  if (num === 1 || num === 2 || num === 3 || num === 4 || num === 5) return num;
  return 2;
}

function readDepth(): StudyDepthLevel {
  if (typeof window !== "undefined") {
    try {
      const current = window.localStorage.getItem(STORAGE_KEY);
      if (current !== null) return parseDepth(current);
      const old = window.localStorage.getItem("aistudy.study_depth.v1");
      return old === "shallow" || old === "standard" || old === "deep" ? levels[old] : 2;
    } catch {
      return cachedDepth;
    }
  }
  return cachedDepth;
}

export function setStudyDepthLevel(next: StudyDepthLevel): void {
  if (typeof window === "undefined") return;
  cachedDepth = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Ignore storage write failures in private browsing.
  }
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const sync = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener("storage", sync);
    listeners.delete(listener);
  };
}

export function useStudyDepthLevel(): [StudyDepthLevel, (next: StudyDepthLevel) => void] {
  const level = useSyncExternalStore(subscribe, readDepth, () => 2 as StudyDepthLevel);
  return [level, setStudyDepthLevel];
}

export function getStudyDepthSpec(level: StudyDepthLevel): StudyDepthSpec {
  return STUDY_DEPTH_LEVELS[level - 1] ?? STUDY_DEPTH_LEVELS[1]!;
}

export function DepthScaleControl({
  level: controlledLevel,
  onChange,
  locale = "zh",
  className = "",
}: {
  level?: StudyDepthLevel;
  onChange?: (next: StudyDepthLevel) => void;
  locale?: "zh" | "en";
  className?: string;
}) {
  const [storedLevel, setStoredLevel] = useStudyDepthLevel();
  const level = controlledLevel ?? storedLevel;
  const spec = getStudyDepthSpec(level);

  function handleSelect(next: StudyDepthLevel) {
    setStoredLevel(next);
    onChange?.(next);
  }

  return (
    <div
      data-depth-scale={level}
      className={`rounded-[12px] bg-studio-well/80 px-2 py-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-text-2">{locale === "en" ? "Explanation depth" : "讲解详略"}</span>
        <strong className="text-[13px] font-semibold text-studio-pine">
          L{level} {locale === "en" ? spec.enLabel : spec.label}
        </strong>
      </div>
      <div role="group" aria-label={locale === "en" ? "Explanation depth" : "讲解详略"} className="mt-2 grid grid-cols-5">
        {STUDY_DEPTH_LEVELS.map(item => {
          const active = item.level === level;
          return (
            <button
              key={item.level}
              type="button"
              aria-pressed={active}
              onClick={() => handleSelect(item.level)}
              className={`min-h-11 rounded-ctl text-xs focus-visible:outline-2 focus-visible:outline-focus-ring ${
                active
                  ? "bg-studio-pine font-semibold text-studio-on-pine"
                  : "text-text-2 hover:bg-surface/70 hover:text-text"
              }`}
            >
              <span className="block font-medium tabular-nums">L{item.level}</span>
              {locale === "en" ? item.enLabel : item.label}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-xs leading-5 text-text-2">
        {locale === "en" ? spec.enSummary : spec.summary}
      </p>
    </div>
  );
}

export function DepthScalePopover({
  locale = "zh",
  onApplyPrompt,
  disabled = false,
}: {
  locale?: "zh" | "en";
  onApplyPrompt?: (hint: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState({ alignRight: false, above: false });
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  const [level] = useStudyDepthLevel();
  const spec = getStudyDepthSpec(level);

  return (
    <div className="relative" onKeyDown={event => {
      if (open && event.key === "Escape") { event.stopPropagation(); close(); }
    }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-label={locale === "en" ? `Explanation depth L${level}` : `调整讲解详略，当前 L${level} ${spec.label}`}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          setPosition({ alignRight: rect.left > window.innerWidth / 2, above: rect.top > window.innerHeight / 2 });
          setOpen(value => !value);
        }}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2.5 text-xs font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
      >
        <SlidersHorizontal size={14} aria-hidden="true" className="text-studio-pine" />
        <span>
          L{level} {locale === "en" ? spec.enLabel : spec.label}
        </span>
      </button>
      {open ? (
        <div
          role="region"
          aria-label={locale === "en" ? "Depth scale" : "讲解详略调节"}
          className={`fixed inset-x-3 bottom-4 z-30 mx-auto max-h-[62dvh] max-w-[304px] overflow-y-auto rounded-[14px] border border-line bg-surface p-2 shadow-overlay sm:absolute sm:w-[304px] ${position.above ? "sm:bottom-full sm:mb-2" : "sm:top-full sm:bottom-auto sm:mt-2"} ${position.alignRight ? "sm:right-0 sm:left-auto" : "sm:left-0 sm:right-auto"}`}
        >
          <DepthScaleControl locale={locale} />
          <div className="mt-2.5 flex items-center justify-between gap-2">
            {onApplyPrompt ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  onApplyPrompt(spec.promptHint);
                  close();
                }}
                className="inline-flex min-h-11 items-center rounded-pill bg-studio-pine px-3 text-xs font-medium text-studio-on-pine hover:opacity-90 disabled:opacity-50"
              >
                {locale === "en" ? "Use this depth" : "按此详略提问"}
              </button>
            ) : <span />}
            <button
              type="button"
              onClick={close}
              className="inline-flex min-h-11 items-center rounded-pill px-2.5 text-xs text-text-2 hover:bg-studio-well hover:text-text"
            >
              {locale === "en" ? "Done" : "收起"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
