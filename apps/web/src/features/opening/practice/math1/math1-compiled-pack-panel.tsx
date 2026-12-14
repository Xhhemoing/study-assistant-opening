"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Lock, RotateCcw, ShieldAlert, X } from "lucide-react";
import type { CompiledExamPack, PublicCompiledExamItem } from "@aistudy/domain";

export type Math1CompiledPackPanelProps = Readonly<{
  pack: CompiledExamPack;
  vaultToken: string;
  onClose: () => void;
}>;

type ItemGradeState = Readonly<{
  verified: boolean;
  correct: boolean | null;
  masteryOutcome: "hollow" | "retry" | "self_check";
  revealedSpoiler: string | null;
  feedbackZh: string;
}>;

type PersistedPackProgress = Readonly<{
  answers: Record<string, string>;
  assistedMap: Record<string, boolean>;
  grades: Record<string, ItemGradeState>;
  updatedAt: number;
}>;

const PACK_PROGRESS_KEY = "aistudy.exam_pack.progress.v1";
const MAX_PERSISTED_PACKS = 20;

function readAllPackProgress(): Record<string, PersistedPackProgress> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PACK_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, PersistedPackProgress>) : {};
  } catch {
    return {};
  }
}

function loadPackProgress(packId: string): PersistedPackProgress | null {
  const entry = readAllPackProgress()[packId];
  if (!entry || typeof entry !== "object") return null;
  return {
    answers: entry.answers && typeof entry.answers === "object" ? entry.answers : {},
    assistedMap: entry.assistedMap && typeof entry.assistedMap === "object" ? entry.assistedMap : {},
    grades: entry.grades && typeof entry.grades === "object" ? entry.grades : {},
    updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
  };
}

function savePackProgress(packId: string, progress: PersistedPackProgress): void {
  if (typeof window === "undefined") return;
  try {
    const all = readAllPackProgress();
    all[packId] = progress;
    const entries = Object.entries(all)
      .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
      .slice(0, MAX_PERSISTED_PACKS);
    window.localStorage.setItem(PACK_PROGRESS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

export function Math1CompiledPackPanel({
  pack,
  vaultToken,
  onClose,
}: Math1CompiledPackPanelProps) {
  const [loadedPackId, setLoadedPackId] = useState(pack.packId);
  const [answers, setAnswers] = useState<Record<string, string>>(() => loadPackProgress(pack.packId)?.answers ?? {});
  const [assistedMap, setAssistedMap] = useState<Record<string, boolean>>(() => loadPackProgress(pack.packId)?.assistedMap ?? {});
  const [grades, setGrades] = useState<Record<string, ItemGradeState>>(() => loadPackProgress(pack.packId)?.grades ?? {});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  useEffect(() => {
    if (loadedPackId === pack.packId) return;
    const saved = loadPackProgress(pack.packId);
    setAnswers(saved?.answers ?? {});
    setAssistedMap(saved?.assistedMap ?? {});
    setGrades(saved?.grades ?? {});
    setErrorById({});
    setLoadedPackId(pack.packId);
  }, [loadedPackId, pack.packId]);

  useEffect(() => {
    if (loadedPackId !== pack.packId) return;
    if (!Object.keys(answers).length && !Object.keys(assistedMap).length && !Object.keys(grades).length) return;
    savePackProgress(pack.packId, { answers, assistedMap, grades, updatedAt: Date.now() });
  }, [loadedPackId, pack.packId, answers, assistedMap, grades]);

  async function handleSubmit(item: PublicCompiledExamItem) {
    const raw = (answers[item.id] ?? "").trim();
    if (item.capability !== "unverified_refused" && !raw) {
      setErrorById((prev) => ({ ...prev, [item.id]: "请先填写或选择答案后再提交检查。" }));
      return;
    }
    setPendingId(item.id);
    setErrorById((prev) => ({ ...prev, [item.id]: "" }));
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "grade_compiled_item",
          packId: pack.packId,
          vaultToken,
          itemId: item.id,
          capability: item.capability,
          userAnswer: raw,
          assisted: Boolean(assistedMap[item.id]),
        }),
      });
      const json = (await res.json()) as { result?: ItemGradeState; error?: string };
      if (!res.ok || !json.result) {
        setErrorById((prev) => ({ ...prev, [item.id]: json.error ?? "检查失败，请稍后重试。" }));
        return;
      }
      setGrades((prev) => ({ ...prev, [item.id]: json.result! }));
    } catch {
      setErrorById((prev) => ({ ...prev, [item.id]: "网络异常，未能完成检查。" }));
    } finally {
      setPendingId(null);
    }
  }

  return (
    <section
      data-testid="math1-compiled-pack-panel"
      aria-label="导入试卷无剧透演练"
      className="mx-auto max-w-[68ch] space-y-5 border-b border-line pb-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-hair pb-3">
        <div>
          <p className="text-[11px] font-medium text-studio-pine">导入试卷无剧透演练 · 答案物理封存</p>
          <h2 className="mt-0.5 font-serif text-lg font-semibold text-text">{pack.title}</h2>
          {pack.adaptation.coverageManifest && (
            <p className="mt-1 text-xs text-text-2">{pack.adaptation.coverageManifest.honestSummaryZh}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-line bg-studio-float px-2.5 text-xs text-text-2 hover:text-text"
        >
          <X className="h-3.5 w-3.5" />
          返回冲刺卷
        </button>
      </div>

      <div className="divide-y divide-line-hair">
        {pack.items.map((item) => {
          const grade = grades[item.id];
          const err = errorById[item.id];
          const val = answers[item.id] ?? "";
          const isBusy = pendingId === item.id;
          return (
            <article key={item.id} data-testid={`compiled-item-${item.id}`} className="space-y-3 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-text">{item.label}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.hasSealedSpoiler && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-text-3">
                      <Lock className="h-3 w-3" />
                      {grade ? "已解封核对" : "已封存答案"}
                    </span>
                  )}
                  <span
                    className={
                      item.capability === "step_verifiable"
                        ? "text-[11px] font-medium text-studio-pine"
                        : item.capability === "final_only"
                          ? "text-[11px] text-text-2"
                          : "text-[11px] font-medium text-vermilion"
                    }
                  >
                    {item.engineLabelZh}
                  </span>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-text">{item.prompt}</p>

              {item.interactionKind === "mcq" && item.options ? (
                <div role="radiogroup" aria-label={`${item.label} 选项`} className="grid gap-1.5 sm:grid-cols-2">
                  {item.options.map((opt) => {
                    const selected = val === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setAnswers((prev) => ({ ...prev, [item.id]: opt.id }))}
                        className={`min-h-10 rounded-md border px-3 py-2 text-left text-xs transition-colors ${
                          selected
                            ? "border-studio-pine bg-studio-pine-soft font-medium text-text"
                            : "border-line bg-studio-float text-text-2 hover:text-text"
                        }`}
                      >
                        <span className="font-mono font-semibold">{opt.id}.</span> {opt.text}
                      </button>
                    );
                  })}
                </div>
              ) : item.capability === "unverified_refused" ? (
                <textarea
                  rows={3}
                  value={val}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder="先写出你的核心证明步骤与定理前提，再解封对照自核…"
                  className="w-full rounded-md border border-line bg-studio-float p-2.5 text-xs text-text focus:border-studio-pine focus:outline-none"
                />
              ) : (
                <input
                  type="text"
                  value={val}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder="输入你的最终表达式或数值（如 -2/5 或 0x00402）"
                  className="min-h-10 w-full rounded-md border border-line bg-studio-float px-3 font-mono text-xs text-text focus:border-studio-pine focus:outline-none"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                {item.capability !== "unverified_refused" ? (
                  <label className="inline-flex items-center gap-1.5 text-xs text-text-2">
                    <input
                      type="checkbox"
                      checked={Boolean(assistedMap[item.id])}
                      onChange={(e) => setAssistedMap((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                    />
                    本次查看了外部提示（记为受助零权）
                  </label>
                ) : (
                  <span className="text-[11px] text-text-3">{item.reasonZh}</span>
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSubmit(item)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-studio-pine px-3.5 text-xs font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-45"
                >
                  {isBusy
                    ? "检查中..."
                    : item.capability === "unverified_refused"
                      ? "提交思路并解封自核"
                      : "提交检查"}
                </button>
              </div>

              {err && <p role="alert" className="text-xs text-vermilion">{err}</p>}

              {grade && (
                <div
                  role="status"
                  data-testid={`compiled-grade-${item.id}`}
                  className="space-y-1.5 border-l-2 border-line-strong bg-studio-well px-3 py-2 text-xs"
                >
                  <p className="flex items-center gap-1.5 font-medium text-text">
                    {grade.masteryOutcome === "hollow" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-studio-pine" />
                    ) : grade.masteryOutcome === "retry" ? (
                      <RotateCcw className="h-3.5 w-3.5 text-vermilion" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 text-warn" />
                    )}
                    {grade.feedbackZh}
                  </p>
                  {grade.revealedSpoiler && (
                    <p className="whitespace-pre-wrap border-t border-line-hair pt-1.5 font-mono text-[11px] text-text-2">
                      已解封参考：{grade.revealedSpoiler}
                    </p>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
