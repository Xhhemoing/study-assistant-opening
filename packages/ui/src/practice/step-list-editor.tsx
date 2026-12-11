"use client";

import { useRef, useState } from "react";

export type StepVerdictItem = Readonly<{
  stepNumber: number;
  expression: string;
  state: "valid" | "first-error" | "dependent" | "unknown";
  label: string;
}>;

export type StepListPresetKind = "sign-slip" | "skip-valid" | "lhopital" | "hole-err" | "unknown-barrier";

export type StepListEditorProps = {
  problemDisplay?: string;
  steps: readonly string[];
  limitValue: string;
  verdicts?: readonly StepVerdictItem[];
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onChangeStep: (index: number, value: string) => void;
  onInsertStepAfter: (index: number) => void;
  onRemoveStep?: (index: number) => void;
  onAddStep: () => void;
  onChangeLimitValue: (value: string) => void;
  onSubmitShortcut: () => void;
  onApplyPreset?: (preset: StepListPresetKind) => void;
};

const QUICK_MATH_KEYS: readonly { label: string; insert: string; cursorBack?: number; aria: string }[] = [
  { label: "( )", insert: "()", cursorBack: 1, aria: "插入括号" },
  { label: "x²", insert: "x^2", aria: "插入 x 平方" },
  { label: "√", insert: "√()", cursorBack: 1, aria: "插入根号" },
  { label: "/", insert: "/", aria: "插入分数线" },
  { label: "−", insert: " - ", aria: "插入减号" },
  { label: "+", insert: " + ", aria: "插入加号" },
];

function unwrapBalancedParens(raw: string): string {
  let s = raw.trim();
  while (s.startsWith("(") && s.endsWith(")")) {
    let d = 0;
    let wraps = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "(") d++;
      else if (s[i] === ")") d--;
      if (d === 0 && i < s.length - 1) {
        wraps = false;
        break;
      }
    }
    if (!wraps || d !== 0) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function formatMathAtom(expr: string): string {
  return unwrapBalancedParens(expr)
    .replace(/\bsqrt\s*\(/gi, "√(")
    .replace(/\^2\b/g, "²")
    .replace(/\^3\b/g, "³")
    .replace(/\*/g, "·")
    .replace(/-/g, "−");
}

function splitPreviewFraction(expr: string): { num: string; den: string } | null {
  const s = unwrapBalancedParens(expr);
  let depth = 0;
  let slashIdx = -1;
  let slashCount = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0) {
      if (c === "+" || (c === "-" && i > 0)) return null;
      if (c === "*" && slashCount > 0) return null;
      if (c === "/") {
        slashIdx = i;
        slashCount++;
      }
    }
    if (depth < 0) return null;
  }
  if (depth !== 0 || slashCount !== 1 || slashIdx <= 0 || slashIdx >= s.length - 1) return null;
  return {
    num: unwrapBalancedParens(s.slice(0, slashIdx)),
    den: unwrapBalancedParens(s.slice(slashIdx + 1)),
  };
}

/**
 * Numbered algebra step-by-step editor with Step-1 anchor, real stacked-fraction live preview,
 * Safari 100ms + keyCode 229 IME guard, iOS-safe quick math keys & 44px touch targets (Wave 7).
 */
export function StepListEditor({
  problemDisplay,
  steps,
  limitValue,
  verdicts,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onChangeStep,
  onInsertStepAfter,
  onRemoveStep,
  onAddStep,
  onChangeLimitValue,
  onSubmitShortcut,
  onApplyPreset,
}: StepListEditorProps) {
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [activeField, setActiveField] = useState<{ kind: "step"; index: number } | { kind: "limit" }>({
    kind: "step",
    index: 0,
  });
  const imeGuardUntil = useRef(0);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const limitInputRef = useRef<HTMLInputElement | null>(null);

  const clampedStepIdx = Math.min(
    activeField.kind === "step" ? activeField.index : 0,
    Math.max(0, steps.length - 1),
  );

  function insertSymbolAtCursor(snippet: string, cursorBack = 0) {
    if (activeField.kind === "limit") {
      const el = limitInputRef.current;
      const start = el?.selectionStart ?? limitValue.length;
      const end = el?.selectionEnd ?? limitValue.length;
      const next = limitValue.slice(0, start) + snippet + limitValue.slice(end);
      onChangeLimitValue(next);
      const pos = start + snippet.length - cursorBack;
      // Synchronous focus inside pointer/click gesture stack preserves iOS Safari keyboard
      el?.focus();
      window.setTimeout(() => el?.setSelectionRange(pos, pos), 0);
      return;
    }
    const idx = clampedStepIdx;
    const current = steps[idx] ?? "";
    const el = inputRefs.current[idx];
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + snippet + current.slice(end);
    onChangeStep(idx, next);
    const pos = start + snippet.length - cursorBack;
    el?.focus();
    window.setTimeout(() => el?.setSelectionRange(pos, pos), 0);
  }

  function handleUndoRedoShortcut(e: React.KeyboardEvent<HTMLInputElement>): boolean {
    if (!(e.ctrlKey || e.metaKey)) return false;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey && onUndo) {
      e.preventDefault();
      if (canUndo) onUndo();
      return true;
    }
    if (((key === "z" && e.shiftKey) || key === "y") && onRedo) {
      e.preventDefault();
      if (canRedo) onRedo();
      return true;
    }
    return false;
  }

  const activeRawExpr =
    activeField.kind === "step" ? (steps[clampedStepIdx] ?? "") : limitValue;
  const previewFraction = splitPreviewFraction(activeRawExpr);
  const previewFlat = formatMathAtom(activeRawExpr);

  return (
    <div className="space-y-3" data-testid="step-list-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ui-lg text-text-2">
          逐行写化简或洛必达步骤
          <span className="hidden sm:inline">（回车加一步，Ctrl+Enter 核对）</span>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {onUndo ? (
            <div className="inline-flex items-center gap-1.5" role="group" aria-label="草稿撤销与重做">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="撤销上一步修改"
                className="studio-v11-keycap min-h-10 min-w-11 rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                撤销
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="重做修改"
                className="studio-v11-keycap min-h-10 min-w-11 rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                重做
              </button>
            </div>
          ) : null}
          {onApplyPreset ? (
            <details
              open={presetsOpen}
              onToggle={e => setPresetsOpen(e.currentTarget.open)}
              className="text-ui-lg text-text-2"
            >
              <summary className="cursor-pointer select-none list-none rounded-pill px-2.5 py-1.5 hover:bg-studio-well hover:text-text [&::-webkit-details-marker]:hidden">
                填入示例步骤 ▾
              </summary>
              {presetsOpen ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => onApplyPreset("sign-slip")} className="studio-v11-keycap min-h-9 rounded-pill px-3 text-ui text-text hover:text-studio-pine">
                    正负号错
                  </button>
                  <button type="button" onClick={() => onApplyPreset("lhopital")} className="studio-v11-keycap min-h-9 rounded-pill px-3 text-ui text-text hover:text-studio-pine">
                    洛必达求导
                  </button>
                  <button type="button" onClick={() => onApplyPreset("skip-valid")} className="studio-v11-keycap min-h-9 rounded-pill px-3 text-ui text-text hover:text-studio-pine">
                    跳过因式分解
                  </button>
                  <button type="button" onClick={() => onApplyPreset("hole-err")} className="studio-v11-keycap min-h-9 rounded-pill px-3 text-ui text-text hover:text-studio-pine">
                    多出分母零点
                  </button>
                  <button type="button" onClick={() => onApplyPreset("unknown-barrier")} className="studio-v11-keycap min-h-9 rounded-pill px-3 text-ui text-text hover:text-studio-pine">
                    非标准写法
                  </button>
                </div>
              ) : null}
            </details>
          ) : null}
        </div>
      </div>

      {/* Tactile 44px math quick-insert keys + real stacked-fraction live math preview */}
      <div className="studio-v16-fold space-y-2 p-3">
        <div role="group" aria-label="常用数学符号快捷输入" className="flex flex-wrap items-center gap-1.5">
          {QUICK_MATH_KEYS.map(k => (
            <button
              key={k.label}
              type="button"
              aria-label={k.aria}
              onPointerDown={e => e.preventDefault()}
              onClick={() => insertSymbolAtCursor(k.insert, k.cursorBack ?? 0)}
              className="studio-v11-keycap min-h-11 min-w-11 rounded-pill px-3 font-mono text-read font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {k.label}
            </button>
          ))}
        </div>
        {previewFlat ? (
          <div
            aria-label="当前步骤实时排版预览"
            className="flex items-center gap-2 overflow-x-auto border-t border-line pt-2 font-[family-name:var(--font-math)] text-[17px] text-text"
          >
            <span className="shrink-0 font-sans text-ui text-text-2">
              {activeField.kind === "limit" ? "终值预览：" : `第 ${clampedStepIdx + 2} 步预览：`}
            </span>
            {previewFraction ? (
              <span className="inline-flex flex-col items-center leading-tight whitespace-nowrap">
                <span className="border-b-[1.5px] border-ink px-1.5 pb-0.5">{formatMathAtom(previewFraction.num)}</span>
                <span className="px-1.5 pt-0.5">{formatMathAtom(previewFraction.den)}</span>
              </span>
            ) : (
              <span className="whitespace-nowrap">{previewFlat}</span>
            )}
          </div>
        ) : null}
      </div>

      <ol className="grid gap-2">
        {/* Step 1 read-only anchor so learner sees continuous 1 -> 2 -> 3 step numbering */}
        {problemDisplay ? (
          <li className="studio-v16-fold grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-text-2">
            <span className="text-center font-mono text-ui-lg font-semibold tabular-nums">1</span>
            <span className="truncate font-[family-name:var(--font-math)] text-read text-text">
              {problemDisplay}
            </span>
            <span className="whitespace-nowrap text-ui font-medium text-text-2">原题</span>
          </li>
        ) : null}

        {steps.map((expr, idx) => {
          const verdict = verdicts?.find(v => v.stepNumber === idx + 2);
          const rowClass =
            verdict?.state === "first-error"
              ? "border-l-[3px] border-l-vermilion bg-vermilion-soft/40"
              : verdict?.state === "unknown"
                ? "border-l-[3.5px] border-l-ocr-uncertain bg-ocr-uncertain-soft"
                : verdict?.state === "dependent"
                  ? "border-l-[3px] border-l-line-strong bg-studio-well/65 opacity-85"
                  : verdict?.state === "valid"
                    ? "border-l-[3px] border-l-verified bg-verified-soft/45"
                    : "bg-studio-well/55";
          const tagClass =
            verdict?.state === "first-error"
              ? "text-vermilion"
              : verdict?.state === "unknown"
                ? "text-ocr-uncertain"
                : verdict?.state === "valid"
                  ? "text-verified"
                  : "text-text-2";

          return (
            <li
              key={`step-${idx}`}
              data-step-state={verdict?.state ?? "idle"}
              className={`rounded-ctl px-2.5 py-2 sm:px-3 sm:py-2.5 ${rowClass}`}
            >
              <div className="flex items-center gap-2">
                <span className={`w-7 shrink-0 text-center font-mono text-ui-lg font-semibold tabular-nums ${verdict?.state === "first-error" ? "text-vermilion" : verdict?.state === "unknown" ? "text-ocr-uncertain" : "text-text-2"}`}>
                  {idx + 2}
                </span>
                <input
                  ref={el => { inputRefs.current[idx] = el; }}
                  type="text"
                  value={expr}
                  aria-label={`第 ${idx + 2} 步算式`}
                  onFocus={() => setActiveField({ kind: "step", index: idx })}
                  onCompositionEnd={() => { imeGuardUntil.current = Date.now() + 100; }}
                  onChange={e => onChangeStep(idx, e.target.value)}
                  onKeyDown={e => {
                    if (Date.now() < imeGuardUntil.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (handleUndoRedoShortcut(e)) return;
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      onSubmitShortcut();
                    } else if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      onInsertStepAfter(idx);
                      window.requestAnimationFrame(() => inputRefs.current[idx + 1]?.focus());
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      if (idx + 1 < steps.length) inputRefs.current[idx + 1]?.focus();
                      else limitInputRef.current?.focus();
                    } else if (e.key === "ArrowUp" && idx > 0) {
                      e.preventDefault();
                      inputRefs.current[idx - 1]?.focus();
                    } else if (e.key === "Backspace" && !expr && steps.length > 1 && onRemoveStep) {
                      e.preventDefault();
                      const nextIdx = Math.max(0, idx - 1);
                      setActiveField({ kind: "step", index: nextIdx });
                      onRemoveStep(idx);
                      window.requestAnimationFrame(() => inputRefs.current[nextIdx]?.focus());
                    }
                  }}
                  className="min-h-11 min-w-0 flex-1 rounded-[6px] border border-line bg-surface px-2.5 font-mono text-read-lg text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
                {verdict ? (
                  <span className={`hidden whitespace-nowrap text-ui-lg font-medium sm:inline ${tagClass}`}>
                    {verdict.label}
                  </span>
                ) : null}
                {steps.length > 1 && onRemoveStep ? (
                  <button
                    type="button"
                    aria-label={`删除第 ${idx + 2} 步`}
                    onClick={() => {
                      setActiveField(prev =>
                        prev.kind === "step"
                          ? { kind: "step", index: Math.max(0, Math.min(prev.index, steps.length - 2)) }
                          : prev,
                      );
                      onRemoveStep(idx);
                    }}
                    className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-[8px] text-[18px] text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  >
                    ×
                  </button>
                ) : null}
              </div>
              {/* On 390px mobile, verdict wraps cleanly below input so long fractions never get squished */}
              {verdict ? (
                <p className={`mt-1.5 pl-9 text-ui font-medium sm:hidden ${tagClass}`}>
                  {verdict.label}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={() => {
            const nextIdx = steps.length;
            onAddStep();
            setActiveField({ kind: "step", index: nextIdx });
            window.requestAnimationFrame(() => inputRefs.current[nextIdx]?.focus());
          }}
          className="studio-v11-keycap inline-flex min-h-11 items-center rounded-pill px-4 text-ui-lg font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          + 加一步
        </button>
        <label className="inline-flex items-center gap-2 text-read font-medium text-text">
          <span>最终极限值 =</span>
          <input
            ref={limitInputRef}
            type="text"
            value={limitValue}
            placeholder="如 5 或 1/2"
            aria-label="最终极限值"
            onFocus={() => setActiveField({ kind: "limit" })}
            onCompositionEnd={() => { imeGuardUntil.current = Date.now() + 100; }}
            onChange={e => onChangeLimitValue(e.target.value)}
            onKeyDown={e => {
              if (Date.now() < imeGuardUntil.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (handleUndoRedoShortcut(e)) return;
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                onSubmitShortcut();
              } else if (e.key === "ArrowUp" && steps.length > 0) {
                e.preventDefault();
                inputRefs.current[steps.length - 1]?.focus();
              }
            }}
            className="min-h-11 w-32 rounded-ctl border border-line bg-surface px-3 font-mono text-read-lg text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
        </label>
      </div>
    </div>
  );
}

export function StepFallbackList({
  rows,
  reasonNote,
  comparePhotoUrl,
  comparePhotoWidth = 500,
  comparePhotoHeight = 264,
  showComparePhoto,
  onToggleComparePhoto,
}: {
  rows: readonly StepVerdictItem[];
  reasonNote?: string;
  comparePhotoUrl?: string;
  comparePhotoWidth?: number;
  comparePhotoHeight?: number;
  showComparePhoto: boolean;
  onToggleComparePhoto: () => void;
}) {
  const cw = Math.max(100, Math.round(comparePhotoWidth));
  const ch = Math.max(100, Math.round(comparePhotoHeight));
  return (
    <div className="space-y-3" data-testid="step-fallback-list">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ui-lg text-text-2">
          {reasonNote ?? "这张图暂未精准对位，已在下方编号步骤中标出首个错步"}
        </span>
        {comparePhotoUrl ? (
          <button
            type="button"
            onClick={onToggleComparePhoto}
            className="inline-flex min-h-10 items-center rounded-[8px] border border-line-strong bg-surface px-3 text-ui-lg font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {showComparePhoto ? "收起我的原图 (O)" : "对照我的原图 (O)"}
          </button>
        ) : null}
      </div>

      {showComparePhoto && comparePhotoUrl ? (
        <div className="rounded-[8px] border border-line bg-surface-2 p-2.5">
          <p className="mb-1.5 text-ui-lg text-text-2">原图无框对照（再按一次 O 收起）</p>
          <svg
            viewBox={`0 0 ${cw} ${ch}`}
            preserveAspectRatio="xMinYMid meet"
            role="img"
            aria-label="草稿原图对照"
            className="block max-h-[210px] h-auto w-full rounded-[6px] bg-surface"
          >
            <image href={comparePhotoUrl} x="0" y="0" width={cw} height={ch} />
          </svg>
        </div>
      ) : null}

      <ol className="grid gap-2.5">
        {rows.map(row => {
          const rowClass =
            row.state === "first-error"
              ? "border-line border-l-[3px] border-l-vermilion bg-bg"
              : row.state === "unknown"
                ? "border-ocr-uncertain border-l-[3.5px] bg-ocr-uncertain-soft"
                : row.state === "dependent"
                  ? "border-dashed border-line-strong bg-surface-2"
                  : "border-line border-l-[3px] border-l-verified bg-surface";
          const tagClass =
            row.state === "first-error"
              ? "text-vermilion"
              : row.state === "unknown"
                ? "text-ocr-uncertain"
                : row.state === "valid"
                  ? "text-verified"
                  : "text-text-3";
          return (
            <li
              key={`fb-${row.stepNumber}`}
              data-step-state={row.state}
              className={`grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[8px] border px-3 py-2.5 ${rowClass}`}
            >
              <span className={`text-center font-mono text-ui-lg font-semibold tabular-nums ${tagClass}`}>
                {row.stepNumber}
              </span>
              <span className="overflow-x-auto font-mono text-read text-text tabular-nums">{row.expression}</span>
              <span className={`whitespace-nowrap text-ui-lg font-medium ${tagClass}`}>{row.label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
