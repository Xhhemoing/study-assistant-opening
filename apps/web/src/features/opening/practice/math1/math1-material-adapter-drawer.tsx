"use client";

import { useState } from "react";
import { ArrowRight, FileText, Sparkles, Wand2, X } from "lucide-react";
import type { CompiledExamPack, MaterialAdaptationDecision } from "@aistudy/domain";
import type { Math1CurriculumPayload } from "../math1-exam-types";

export type Math1MaterialAdapterDrawerProps = {
  open: boolean;
  curriculum: Math1CurriculumPayload;
  onClose: () => void;
  onJumpToAtom: (atomId: string) => void;
  onSwitchToV22Studio?: () => void;
  onLoadCompiledPack?: (pack: CompiledExamPack, vaultToken: string) => void;
};

const SAMPLE_MOCK2_TEXT = `Mathematics I — Mock Exam Model 2 (Time allowed: 1h 30m)
Justify every step. Check hypotheses before applying any theorem.
Problem 1. Compute the gradient and directional derivative of f(x,y) = x^2*y + 3*y^2 at (1,1) along (1,-2). [2 p]
Problem 2. Use Lagrange multipliers to find extrema of f(x,y) = 2x + y subject to x^2 + 2y^2 = 6. [2 p]
Problem 3. Apply Stokes' theorem to evaluate the surface flux of curl F on a paraboloid cap. [2 p]`;

export function Math1MaterialAdapterDrawer({
  open,
  curriculum,
  onClose,
  onJumpToAtom,
  onSwitchToV22Studio,
  onLoadCompiledPack,
}: Math1MaterialAdapterDrawerProps) {
  const [title, setTitle] = useState("");
  const [rawText, setRawText] = useState("");
  const [daysUntilExam, setDaysUntilExam] = useState<string>("7");
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState<MaterialAdaptationDecision | null>(null);
  const [compiledPack, setCompiledPack] = useState<{ pack: CompiledExamPack; vaultToken: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleAnalyze() {
    if (rawText.trim().length < 10) {
      setError("请至少粘贴 10 个字以上的题目、讲义或考纲文本。");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const days = Number(daysUntilExam);
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "adapt_material",
          title: title.trim() || undefined,
          rawText: rawText.trim(),
          daysUntilExam: Number.isFinite(days) && days >= 0 ? Math.min(365, Math.round(days)) : undefined,
        }),
      });
      const json = (await res.json()) as {
        adaptation?: MaterialAdaptationDecision;
        publicPack?: CompiledExamPack;
        vaultToken?: string;
        error?: string;
      };
      if (!res.ok || !json.adaptation) {
        setError(json.error ?? "解析失败，请稍后重试。");
        return;
      }
      setDecision(json.adaptation);
      setCompiledPack(
        json.publicPack && json.vaultToken ? { pack: json.publicPack, vaultToken: json.vaultToken } : null,
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      data-testid="math1-material-adapter-drawer"
      className="fixed inset-0 z-50 flex justify-end bg-ink/25 backdrop-blur-[2px]"
    >
      <div className="flex h-full w-full max-w-xl flex-col gap-4 overflow-y-auto border-l border-line bg-studio-paper p-5 shadow-overlay">
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-studio-pine uppercase">
              <Wand2 className="h-3.5 w-3.5" />
              投料即自适配引擎（StudyPackIR Router）
            </p>
            <h2 className="mt-0.5 font-serif text-base font-semibold text-text">
              丢入新模拟卷 / 讲义文本 → 自动匹配最优模板与验算插槽
            </h2>
          </div>
          <button
            type="button"
            aria-label="关闭投料面板"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-studio-panel text-text-2 hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-[1fr_110px]">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="资料标题（选填，如 Mock Exam Model 2 / Chapter 11 PPT）"
              className="rounded-md border border-line bg-studio-panel px-3 py-2 text-xs text-text focus:border-studio-pine focus:outline-none"
            />
            <input
              type="number"
              min={0}
              max={365}
              value={daysUntilExam}
              onChange={(e) => setDaysUntilExam(e.target.value)}
              placeholder="距考天数"
              aria-label="距考试天数"
              className="rounded-md border border-line bg-studio-panel px-3 py-2 font-mono text-xs tabular-nums text-text focus:border-studio-pine focus:outline-none"
            />
          </div>

          <textarea
            rows={6}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="直接粘贴模拟试卷文字、老师讲义片段或一道野生卡壳题..."
            className="w-full rounded-md border border-line bg-studio-panel p-3 text-xs leading-relaxed text-text focus:border-studio-pine focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setTitle("Mock Exam Model 2");
                setRawText(SAMPLE_MOCK2_TEXT);
                setDaysUntilExam("5");
              }}
              className="inline-flex items-center gap-1 text-xs text-text-3 underline underline-offset-2 hover:text-text"
            >
              <FileText className="h-3 w-3" />
              填入模拟卷 Model 2 示例试跑
            </button>

            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={loading}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-studio-pine px-4 py-1.5 text-xs font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {loading ? "识别适配中..." : "自动识别模板并关联星图"}
            </button>
          </div>
          {error && <p className="text-xs text-vermilion">{error}</p>}
        </div>

        {decision && (
          <section
            data-testid="math1-adaptation-result"
            className="space-y-3 rounded-card border border-studio-pine-border bg-studio-panel p-4 shadow-studio-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 text-xs font-semibold text-studio-pine">
                推荐母模板：{decision.templateTitleZh}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-text-3">
                置信度 {Math.round(decision.confidence * 100)}%
              </span>
            </div>

            <p className="text-xs leading-relaxed text-text-2">{decision.reasonZh}</p>

            {decision.coverageManifest && (
              <div
                data-testid="math1-coverage-manifest"
                className="space-y-1.5 rounded-sm border border-line bg-studio-paper px-3 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-text">诚实能力与拒答清单（实测探针）</span>
                  <span className="font-mono text-[11px] tabular-nums text-text-3">
                    逐步 {decision.coverageManifest.stepVerifiableCount} · 终值 {decision.coverageManifest.finalOnlyCount} · 拒答 {decision.coverageManifest.refusedCount}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-text-2">
                  {decision.coverageManifest.honestSummaryZh}
                </p>
              </div>
            )}

            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-sm bg-studio-well px-3 py-2">
                <span className="text-[11px] text-text-3">自动挂载验算插槽</span>
                <p className="mt-0.5 font-medium text-text">{decision.verifierSlotLabelZh}</p>
              </div>
              <div className="rounded-sm bg-studio-well px-3 py-2">
                <span className="text-[11px] text-text-3">考场前提门控（Justify Gate）</span>
                <p className="mt-0.5 font-medium text-text">
                  {decision.enableJustifyGate ? "自动开启（高证明分卷）" : "静默关闭（零摩擦模式）"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {decision.detectedSignals.map((sig) => (
                <span
                  key={sig}
                  className="rounded-pill border border-line bg-studio-paper px-2 py-0.5 text-[11px] text-text-2"
                >
                  ✓ {sig}
                </span>
              ))}
            </div>

            {decision.extractedProblemSnippets.length > 0 && (
              <div className="space-y-2 border-t border-line-hair pt-3">
                <p className="text-[11px] font-semibold text-indigo">
                  已拆解题目并自动关联到 Units 7–12 拓扑星图（点击考点芯片直达）：
                </p>
                {decision.extractedProblemSnippets.map((snip) => {
                  const cov = decision.coverageManifest?.items.find((item) => item.id === snip.id);
                  const compiledItem = compiledPack?.pack.items.find((item) => item.id === snip.id);
                  return (
                  <div
                    key={snip.id}
                    className="space-y-1.5 rounded-md border border-line bg-studio-paper p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <p className="font-semibold text-text">{snip.label}</p>
                      <div className="flex flex-wrap items-center gap-1">
                        {compiledItem?.hasSealedSpoiler && (
                          <span className="rounded-pill border border-line bg-studio-well px-2 py-0.5 text-[10px] font-medium text-text-2">
                            已封存答案
                          </span>
                        )}
                        {cov && (
                          <span
                            className={
                              cov.capability === "step_verifiable"
                                ? "rounded-pill bg-studio-pine-soft px-2 py-0.5 text-[10px] font-semibold text-studio-pine"
                                : cov.capability === "final_only"
                                  ? "rounded-pill border border-line bg-studio-well px-2 py-0.5 text-[10px] font-medium text-text-2"
                                  : "rounded-pill border border-vermilion/30 bg-vermilion/10 px-2 py-0.5 text-[10px] font-semibold text-vermilion"
                            }
                          >
                            {cov.engineLabelZh}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="line-clamp-2 text-[11px] text-text-2">{snip.prompt}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {snip.matchedAtomIds.length > 0 ? (
                        snip.matchedAtomIds.map((aid) => {
                          const atom = curriculum.atoms.find((a) => a.id === aid);
                          return (
                            <button
                              key={aid}
                              type="button"
                              onClick={() => {
                                onJumpToAtom(aid);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-pill border border-studio-pine-border bg-studio-pine-soft px-2 py-0.5 text-[11px] font-medium text-studio-pine hover:opacity-85"
                            >
                              {aid} {atom?.titleZh ?? ""}
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          );
                        })
                      ) : (
                        <span className="text-[11px] text-text-3">
                          {cov?.reasonZh ?? "未命中 Units 7–12 关键词（通用片段）"}
                        </span>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {compiledPack && onLoadCompiledPack && (
              <div className="flex justify-end border-t border-line-hair pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onLoadCompiledPack(compiledPack.pack, compiledPack.vaultToken);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-studio-pine px-3 py-1.5 text-xs font-semibold text-studio-on-pine hover:opacity-90"
                >
                  导入无剧透演练
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {decision.recommendedTemplate === "deep_atelier" && onSwitchToV22Studio && (
              <div className="flex justify-end border-t border-line-hair pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSwitchToV22Studio();
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo px-3 py-1.5 text-xs font-semibold text-on-ink hover:opacity-90"
                >
                  一键切入 V22 光学深学工坊
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
