"use client";

import { recordTryVisit } from "../../public-try/handoff-client";
import { requestedRetest } from "../workbench-identity";

import { useEffect, useState } from "react";
import { z } from "zod";
import { handoutHeaders, handoutStorageKey } from "./handout-client";
import { ArrowRight, FileText, Sparkles, ArrowUpRight } from "lucide-react";
import type { CompiledExamPack, MaterialAdaptationDecision } from "@aistudy/domain";
import type { Math1CurriculumPayload } from "../math1-exam-types";

import { TransitionLink } from "../../v3/motion/view-transition";
import { HandoutSource } from "./handout-source";
import { AgentGreeting } from "../../assistant/exploration-empty-state";
import { Math1CompiledPackPanel, Math1ImportedRetests } from "./math1-compiled-pack-panel";

const ACTIVE_PACK_STORAGE_KEY = "aistudy.math1.active_pack.v1";
const draftKey = () => handoutStorageKey("aistudy.handout.pending.v1");
const pastedDraft = z.object({
  title: z.string(), rawText: z.string().max(20_000), asProof: z.boolean(), daysUntilExam: z.string(),
});

function loadActiveCompiledPack(key: string): { pack: CompiledExamPack; vaultToken: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { pack?: CompiledExamPack; vaultToken?: string };
    if (parsed?.pack?.packId && typeof parsed.vaultToken === "string" && Array.isArray(parsed.pack.items)) {
      return { pack: parsed.pack, vaultToken: parsed.vaultToken };
    }
    return null;
  } catch {
    return null;
  }
}

function saveActiveCompiledPack(key: string, value: { pack: CompiledExamPack; vaultToken: string } | null): void {
  if (typeof window === "undefined" || key !== handoutStorageKey(ACTIVE_PACK_STORAGE_KEY)) return;
  try {
    if (!value) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

const SAMPLE_MOCK2_TEXT = `Mathematics I — Mock Exam Model 2 (Time allowed: 1h 30m)
Justify every step. Check hypotheses before applying any theorem.
Problem 1. Compute the gradient and directional derivative of f(x,y) = x^2*y + 3*y^2 at (1,1) along (1,-2). [2 p]
Problem 2. Use Lagrange multipliers to find extrema of f(x,y) = 2x + y subject to x^2 + 2y^2 = 6. [2 p]
Problem 3. Apply Stokes' theorem to evaluate the surface flux of curl F on a paraboloid cap. [2 p]`;

export function HandoutPractice({ locale = "zh", curriculum, guest, warmup = true }: {
  locale?: "zh" | "en";
  curriculum: Math1CurriculumPayload;
  guest: boolean;
  warmup?: boolean;
}) {
  const [key] = useState(() => handoutStorageKey(ACTIVE_PACK_STORAGE_KEY));
  const [active, setActive] = useState<ReturnType<typeof loadActiveCompiledPack>>(null);
  useEffect(() => { if (!requestedRetest()) setActive(loadActiveCompiledPack(key)); }, [key]);
  const en = locale === "en";
  const practice = guest ? "/try?" : "/opening/practice?";
  const lang = en ? "&lang=en" : "";
  const math = practice + (guest ? "mode=math1" : "discipline=math") + lang;
  const links = [
    [practice + "view=warmup" + lang, en ? "Try three questions" : "做三道热身题"],
    [math, en ? "Calculus" : "高数专项"],
    [practice + (guest ? "mode=cs408" : "discipline=cs408") + lang, en ? "CS 408" : "计算机 408"],
    ["/opening/agent" + (en ? "?lang=en" : ""), en ? "Ask the assistant" : "找 AI 助手讲题"],
  ] as const;
  return (
    <div data-testid="handout-practice" className="@container mx-auto w-full max-w-3xl px-4 py-6 text-text sm:px-7 sm:py-12">
      {active ? (
        <Math1CompiledPackPanel key={active.pack.packId} locale={locale} {...active}
          backLabel={en ? "Back to import" : "返回导题"}
          onClose={() => { saveActiveCompiledPack(key, null); setActive(null); }} />
      ) : (
        <>
          <Math1ImportedRetests locale={locale} backLabel={en ? "Back to my questions" : "返回讲义练习"} />
          <AgentGreeting locale={locale} heading={en ? "What would you like to practice?" : "今天想练什么？"}
            subtitle={en ? "Paste a question or add a handout. Check the preview before you start." : "贴一道题，或导入一份讲义。核对题目后就能开练。"} />
          <p className="mt-2 text-sm leading-6 text-text-2">
            {en ? "Preview shows which answers can be checked by rules. Compare other steps with your solution."
              : "预览会标出哪些题能按规则验算，其余题可对照解析自查步骤。"}
            {guest && (en ? " Sign in before adding a photo for automatic recognition." : "照片自动识别需要先登录，访客可对照照片手动录入。")}
          </p>
          <HandoutImport guest={guest} locale={locale} curriculum={curriculum} mathHref={math}
            studioHref={practice + "view=studio" + lang}
            onStart={value => { saveActiveCompiledPack(key, value); setActive(value); }} />
        </>
      )}
      <nav aria-label={en ? "Other ways to study" : "其他学习方式"} className="mt-6 grid grid-cols-2 gap-x-5 border-t border-line text-sm">
        {(warmup ? links : links.slice(1)).map(([href, label]) => (
          <TransitionLink key={href} href={href} className="flex min-h-12 items-center justify-between gap-1 border-b border-line text-text-2 hover:text-studio-pine focus-visible:outline-focus-ring">
            {label}<ArrowUpRight size={15} aria-hidden="true" />
          </TransitionLink>
        ))}
      </nav>
    </div>
  );
}

function HandoutImport({ guest, locale, curriculum, mathHref, studioHref, onStart }: {
  guest: boolean;
  locale: "zh" | "en";
  curriculum: Math1CurriculumPayload;
  mathHref: string;
  studioHref: string;
  onStart: (value: NonNullable<ReturnType<typeof loadActiveCompiledPack>>) => void;
}) {
  const [title, setTitle] = useState("");
  const [rawText, setRawText] = useState("");
  const [asProof, setAsProof] = useState(false);
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [inputKey, setInputKey] = useState(0);
  const [reading, setReading] = useState(false);
  const [daysUntilExam, setDaysUntilExam] = useState<string>("7");
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState<MaterialAdaptationDecision | null>(null);
  const [compiledPack, setCompiledPack] = useState<{ pack: CompiledExamPack; vaultToken: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftOwner] = useState(draftKey);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(draftOwner);
      const draft = raw && pastedDraft.safeParse(JSON.parse(raw));
      if (draft && draft.success) {
        setRawText(draft.data.rawText);
        setTitle(draft.data.title);
        setDaysUntilExam(draft.data.daysUntilExam);
        setAsProof(draft.data.asProof);
      }
    } catch { /* A missing tab store must not prevent pasting. */ }
    setRestored(true);
  }, [draftOwner]);
  useEffect(() => {
    if (!restored || draftOwner !== draftKey()) return;
    try {
      if (!rawText.trim() || rawText.length > 20_000) sessionStorage.removeItem(draftOwner);
      else sessionStorage.setItem(draftOwner, JSON.stringify({ title, rawText, asProof, daysUntilExam }));
    } catch { /* The visible editor remains usable without storage. */ }
  }, [restored, draftOwner, title, rawText, asProof, daysUntilExam]);

  const ready = compiledPack?.pack.items.filter(item => item.variantStatus === "ready").length ?? 0;
  const proofs = compiledPack?.pack.items.filter(item => item.freeProof).length ?? 0;
  const isEn = locale === "en";

  function invalidatePreview() {
    setDecision(null);
    setCompiledPack(null);
    setError(null);
  }

  async function handleAnalyze() {
    const text = file?.text ?? rawText;
    if (text.trim().length < (asProof ? 1 : 10)) {
      setError(asProof ? (isEn ? "Paste a claim to prove." : "请粘贴要证明的命题。")
        : (isEn ? "Paste at least 10 characters or select proof practice." : "请粘贴至少 10 个字符的题目，短命题可勾选证明练习。"));
      return;
    }
    if (text.length > 20_000) {
      setError(isEn ? "Split the text into sections of up to 20,000 characters." : "一次最多导入 2 万个字符，请分段粘贴。");
      return;
    }
    setLoading(true);
    invalidatePreview();
    const failure = isEn ? "Couldn't preview the questions. Your text is still here. Try again." : "没能生成预览，原文已保留，请重试。";
    try {
      const days = Number(daysUntilExam);
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: handoutHeaders(),
        body: JSON.stringify({
          action: "adapt_material",
          ...(asProof && { asProof }),
          title: title.trim() || (isEn ? "My practice questions" : undefined),
          rawText: text,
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
        setError(json.error ?? failure);
        return;
      }
      setDecision(json.adaptation);
      if (guest && json.publicPack && json.vaultToken) recordTryVisit("imported");
      setCompiledPack(
        json.publicPack && json.vaultToken ? { pack: json.publicPack, vaultToken: json.vaultToken } : null,
      );
    } catch {
      setError(failure);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-5 space-y-4">
        <fieldset disabled={loading || reading} onChange={invalidatePreview} className="min-w-0 space-y-3">
          <HandoutSource key={inputKey} guest={guest} en={isEn} busy={loading || reading} value={file?.text ?? rawText}
            fileName={file?.name ?? ""} onReading={setReading}
            onError={message => { invalidatePreview(); setError(message); }}
            onEdit={text => { invalidatePreview(); if (file) setFile({ ...file, text }); else setRawText(text); }}
            onFile={(name, text) => { invalidatePreview(); setFile(name ? { name, text } : undefined); }} />
          <details className="text-sm text-text-2">
            <summary className="min-h-11 cursor-pointer py-3">{isEn ? "Import options" : "导入设置"}</summary>
          <p className="mb-3 text-sm leading-6">{isEn ? "For a TSV file, use columns for Question, Answer and optionally Explanation."
            : "也支持 TSV 表格。首行写「题面」「答案」，需要时再加一列「解析」。"}</p>
          <div className="grid gap-2.5 sm:grid-cols-[1fr_110px]">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isEn ? "Title (optional)" : "资料标题（选填）"}
              className="rounded-md border border-line bg-studio-panel px-3 py-2 text-xs text-text focus:border-studio-pine focus:outline-none"
            />
            <label className="flex items-center gap-1 text-xs">
              <input
              type="number"
              min={0}
              max={365}
              value={daysUntilExam}
              onChange={(e) => setDaysUntilExam(e.target.value)}
              placeholder={isEn ? "Days to exam" : "距考天数"}
              aria-label={isEn ? "Days until exam" : "距考试天数"}
              className="min-w-0 flex-1 rounded-md border border-line bg-studio-panel px-2 py-2 tabular-nums text-text focus:border-studio-pine focus:outline-none"
              />{isEn ? "days" : "天后考"}
            </label>
          </div>

          <label className="flex min-h-10 items-center gap-2 text-xs text-text-2">
            <input type="checkbox" checked={asProof} onChange={event => {
              invalidatePreview();
              setAsProof(event.target.checked);
            }} />
            {isEn ? "Treat all non-choice questions as proofs or derivations" : "把所有非选择题当作证明或推导题练习"}
          </label>
          </details>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                invalidatePreview();
                setFile(undefined);
                setInputKey(key => key + 1);
                setTitle("Mock Exam Model 2");
                setAsProof(false);
                setRawText(SAMPLE_MOCK2_TEXT);
                setDaysUntilExam("5");
              }}
              className="inline-flex items-center min-h-11 gap-1 text-sm text-text-2 underline underline-offset-2 hover:text-text"
            >
              <FileText className="h-3 w-3" />
              {isEn ? "Use a sample paper" : "填入示例试卷"}
            </button>

            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={loading}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl bg-studio-pine px-5 py-2 text-sm font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {isEn ? (loading ? "Preparing…" : "Preview questions") : (loading ? "正在拆题…" : "预览题目")}
            </button>
          </div>
          {error && <p role="alert" className="text-sm text-vermilion">{error}</p>}
        </fieldset>

        {decision && (
          <section
            data-testid="math1-adaptation-result"
            className="space-y-3 rounded-card border border-studio-pine-border bg-studio-panel p-4 shadow-studio-card"
          >
            {decision.coverageManifest && <p className="text-sm leading-6 text-text-2 tabular-nums">
              {isEn ? "Step checks" : "可分步核对"} {decision.coverageManifest.stepVerifiableCount} · {isEn ? "Final answer only" : "只核对结果"} {decision.coverageManifest.finalOnlyCount} · {isEn ? "Self-check" : "对照自查"} {decision.coverageManifest.refusedCount}
            </p>}
            {compiledPack && (
              <button
                type="button"
                onClick={() => onStart(compiledPack)}
                className="inline-flex min-h-10 items-center gap-1 rounded-md bg-studio-pine px-3 py-1.5 text-xs font-semibold text-studio-on-pine hover:opacity-90"
              >
                {isEn ? "Start practice" : "开始练习"} · {compiledPack.pack.items.length} {isEn ? "Q" : "题"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {proofs > 0 && <p className="text-xs leading-relaxed text-text-2">
              {isEn ? `Proof review is available for ${proofs} questions. Sign in to write or photograph your work.`
                : `有 ${proofs} 题可以检查证明或推导。登录后可输入文字、LaTeX 或拍照，每次只看第一处缺口。`}
            </p>}
            {(ready > 0 || !proofs) && <p className="text-xs leading-relaxed text-text-2">
              {ready ? (isEn
                ? `${ready} question${ready === 1 ? "" : "s"} with variants. Try one after submitting and another 48 hours later. Each uses the same method and a similar amount of calculation.`
                : `${ready} 道题有变式。提交原题后可练一道，48 小时后再测一道。解法相同，计算量相近，实际难度因人而异。`)
                : (isEn ? "No matching variants for this set. Try a single calculation per question, such as 3x + 5 = 17."
                  : "这组题暂时没有合适的变式。可以试试每题只放一个算式，例如 3x + 5 = 17。")}
            </p>}
            <details>
              <summary className="cursor-pointer text-xs text-text-2">{isEn ? "Grading details (Chinese)" : "哪些题能自动核对？"}</summary>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 text-xs font-semibold text-studio-pine">
                  推荐练习方式 · {decision.templateTitleZh}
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
                  <span className="font-semibold text-text">自动核对范围</span>
                  <p className="text-[11px] leading-relaxed text-text-2">
                    {decision.coverageManifest.honestSummaryZh}
                  </p>
                </div>
              )}

              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-sm bg-studio-well px-3 py-2">
                  <span className="text-[11px] text-text-3">核对方式</span>
                  <p className="mt-0.5 font-medium text-text">{decision.verifierSlotLabelZh}</p>
                </div>
                <div className="rounded-sm bg-studio-well px-3 py-2">
                  <span className="text-[11px] text-text-3">是否要求写出定理的适用条件</span>
                  <p className="mt-0.5 font-medium text-text">
                    {decision.enableJustifyGate ? "需要" : "不要求"}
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
            </details>
            {decision.extractedProblemSnippets.length > 0 && (
              <div className="space-y-2 border-t border-line-hair pt-3">
                <p className="text-[11px] font-semibold text-indigo">
                  {isEn ? "Question preview" : "题目预览"}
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
                            {isEn ? "Answer hidden" : "已封存答案"}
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
                            {isEn ? (compiledItem?.freeProof ? "Proof review" : cov.capability === "unverified_refused" ? "Self-check" : "Auto-check") : cov.engineLabelZh}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="line-clamp-2 text-[11px] text-text-2">{snip.prompt}</p>
                    {compiledItem && <p className="text-[11px] text-text-2">
                      {compiledItem.freeProof ? (isEn ? "Sign in for feedback on your proof or derivation." : compiledItem.reasonZh)
                        : compiledItem.variantStatus === "ready" ? (isEn ? "Two variants ready" : "已备好两道变式")
                        : compiledItem.variantStatus === "conflict" ? (isEn ? "Check the answer key and numbering." : compiledItem.reasonZh)
                          : compiledItem.variantStatus === "limited" ? (isEn ? "Too few distinct variants." : "符合条件的新题不足两道，保留原题。")
                            : (isEn ? "Original only. No supported pattern found." : "暂未识别出可验算的变式题型，只练原题。")}
                    </p>}
                    <div className="flex flex-wrap gap-1.5">
                      {snip.matchedAtomIds.length > 0 ? (
                        snip.matchedAtomIds.map((aid) => {
                          const atom = curriculum.atoms.find((a) => a.id === aid);
                          return (
                            <TransitionLink key={aid} href={mathHref + "&atom=" + encodeURIComponent(aid)}
                              className="inline-flex items-center gap-1 rounded-pill border border-studio-pine-border bg-studio-pine-soft px-2 py-0.5 text-[11px] font-medium text-studio-pine hover:opacity-85"
                            >
                              {aid} {atom?.titleZh ?? ""}
                              <ArrowRight className="h-3 w-3" />
                            </TransitionLink>
                          );
                        })
                      ) : (
                        <span className="text-[11px] text-text-3">
                          {isEn ? null : cov?.reasonZh}
                        </span>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {decision.recommendedTemplate === "deep_atelier" && (
              <div className="flex justify-end border-t border-line-hair pt-2">
                <TransitionLink href={studioHref}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo px-3 py-1.5 text-xs font-semibold text-on-ink hover:opacity-90"
                >
                  {isEn ? "Open study workspace" : "进入学习工作台"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </TransitionLink>
              </div>
            )}
          </section>
        )}
    </div>
  );
}
