"use client";

import { recordTryVisit } from "../../public-try/handoff-client";
import { requestedRetest } from "../workbench-identity";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { handoutHeaders, handoutStorageKey } from "./handout-client";
import { ArrowRight, BookOpen, FileText, ArrowUpRight, PanelLeft, PencilLine } from "lucide-react";
import type { CompiledExamPack, MaterialAdaptationDecision } from "@aistudy/domain";
import type { Math1CurriculumPayload } from "../math1-exam-types";

import { TransitionLink } from "../../v3/motion/view-transition";
import { HandoutImage, HandoutSource, type HandoutOriginal } from "./handout-source";
import { MathProse } from "./math1-formula-text";
import { buildAuthLocaleHref } from "../../../auth/auth-copy";
import { StudioNavigation } from "../../shell/studio-navigation";
import { ThemeToggleButton } from "../../shell/theme-toggle-button";
import { useOpeningAccount } from "../../shell/opening-account-context";
import { buildOpeningNavHref, useWorkspaceLayout } from "../../shell/workspace-layout-context";
import { useActiveStudy } from "../../assistant/current-study-context";
import { Math1CompiledPackPanel, Math1ImportedRetests } from "./math1-compiled-pack-panel";

const ACTIVE_PACK_STORAGE_KEY = "aistudy.math1.active_pack.v1";
const draftKey = () => handoutStorageKey("aistudy.handout.pending.v1");
const pastedDraft = z.object({
  title: z.string(), rawText: z.string().max(20_000), asProof: z.boolean(), daysUntilExam: z.string(),
});

type ActivePack = { pack: CompiledExamPack; vaultToken: string; originalLabel?: string; savedImage?: string; instructions?: string };

function loadActiveCompiledPack(key: string): ActivePack | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActivePack>;
    if (parsed?.pack?.packId && typeof parsed.vaultToken === "string" && Array.isArray(parsed.pack.items)) {
      return { pack: parsed.pack, vaultToken: parsed.vaultToken,
        instructions: typeof parsed.instructions === "string" ? parsed.instructions : undefined,
        originalLabel: typeof parsed.originalLabel === "string" ? parsed.originalLabel : undefined,
        savedImage: typeof parsed.savedImage === "string" && /^data:image\/(?:jpeg|png|webp);base64,/.test(parsed.savedImage) ? parsed.savedImage : undefined };
    }
    return null;
  } catch {
    return null;
  }
}

function saveActiveCompiledPack(key: string, value: ActivePack | null): boolean {
  if (typeof window === "undefined" || key !== handoutStorageKey(ACTIVE_PACK_STORAGE_KEY)) return false;
  try {
    if (!value) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

const SAMPLE_FINALS = `1. Classify q(x,y) = 4x² + 12xy + 9y² over the reals. A. Positive definite B. Negative definite C. Positive semidefinite but not positive definite D. Indefinite
2. v(t) = (6t² - 12t) m/s, 0 ≤ t ≤ 4 s. Find distance traveled, average velocity and average speed.`;
const SAMPLE_MOCK2_TEXT = `Mathematics I — Mock Exam Model 2 (Time allowed: 1h 30m)
Justify every step. Check hypotheses before applying any theorem.
Problem 1. Compute the gradient and directional derivative of f(x,y) = x^2*y + 3*y^2 at (1,1) along (1,-2). [2 p]
Problem 2. Use Lagrange multipliers to find extrema of f(x,y) = 2x + y subject to x^2 + 2y^2 = 6. [2 p]
Problem 3. Apply Stokes' theorem to evaluate the surface flux of curl F on a paraboloid cap. [2 p]`;

export function HandoutPractice({ locale = "zh", curriculum, guest, entry = "/login", warmup = true }: {
  locale?: "zh" | "en";
  entry?: "/login" | "/register";
  curriculum: Math1CurriculumPayload;
  guest: boolean;
  warmup?: boolean;
}) {
  const [key] = useState(() => handoutStorageKey(ACTIVE_PACK_STORAGE_KEY));
  const [active, setActive] = useState<ReturnType<typeof loadActiveCompiledPack>>(null);
  const [image, setImage] = useState<HandoutOriginal>();
  const [saveError, setSaveError] = useState(false);
  const [inRetest, setInRetest] = useState(false);
  const saveImage = useRef<FileReader | null>(null);
  useEffect(() => () => saveImage.current?.abort(), []);
  const [startAt, setStartAt] = useState<number>();
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!requestedRetest()) setActive(loadActiveCompiledPack(key)); }, [key]);
  const en = locale === "en";
  const reference = image?.file ?? active?.savedImage;
  function keepImage() {
    if (!active || !image || saveImage.current?.readyState === FileReader.LOADING) return;
    const reader = new FileReader();
    saveImage.current = reader;
    reader.onerror = () => setSaveError(true);
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const updated = { ...active, savedImage: reader.result };
      const saved = saveActiveCompiledPack(key, updated);
      setSaveError(!saved);
      if (saved) setActive(updated);
    };
    reader.readAsDataURL(image.file);
  }
  const practice = guest ? "/try?" : "/opening/practice?";
  const lang = en ? "&lang=en" : "";
  const math = practice + (guest ? "mode=math1" : "discipline=math") + lang;
  const account = useOpeningAccount();
  const { activeContext = {}, focusMode } = useWorkspaceLayout();
  const study = useActiveStudy("/opening/practice");
  const auth = { locale, returnTo: "/opening/practice?import=1" + lang };
  const links = [
    [practice + "view=warmup" + lang, en ? "Try three questions" : "做三道热身题"],
    [math, en ? "Calculus" : "高数专项"],
    [practice + (guest ? "mode=cs408" : "discipline=cs408") + lang, en ? "CS 408" : "计算机 408"],
  ] as const;
  const destinations =
    <StudioNavigation rail pathname={guest ? "/try" : "/opening/practice"} locale={locale} guest={guest}
      label={en ? "Study desk" : "书桌导航"} activeContext={activeContext}
      pendingCount={account?.pendingCount ?? null} dueCount={account?.dueCount ?? null}
      linkedAgentHref={study?.href ?? buildOpeningNavHref("/opening/agent", activeContext)} />;
  const subjects =
    <nav aria-label={en ? "Practice" : "分科练习"} className="mt-4 grid gap-1 border-t border-line pt-4 text-sm">
      <span aria-current="page" className="flex min-h-11 items-center gap-3 rounded-ctl bg-studio-pine-soft px-3 font-medium text-studio-pine">
        <PencilLine size={16} aria-hidden />{en ? "Handouts" : "讲义练习"}
      </span>
      {(warmup ? links : links.slice(1)).map(([href,label]) =>
        <TransitionLink key={href} href={href} className="flex min-h-11 items-center rounded-ctl pl-10 text-text-2 hover:bg-studio-well">{label}</TransitionLink>)}
    </nav>;
  return (
    <div data-testid="handout-desk" className="flex min-h-full flex-1 bg-studio-paper text-text">
      {!focusMode && <aside className="hidden w-48 shrink-0 border-r border-line bg-studio-well px-3 py-5 md:block">
        <div className="sticky top-5 max-h-[calc(100dvh-8rem)] overflow-y-auto">
          {guest && <div className="mb-5 flex items-center gap-2 px-3 font-serif text-xl font-semibold text-studio-pine">
            <BookOpen size={21} aria-hidden />{en ? "AIstudy" : "学页"}
          </div>}
          {destinations}
          {subjects}
        </div>
      </aside>}
      <div ref={main} data-testid="handout-practice" className="@container mx-auto w-full min-w-0 max-w-4xl px-4 py-4 sm:px-7 lg:px-12 lg:py-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-serif text-2xl font-semibold tracking-tight md:text-3xl">{en ? "My desk" : "我的书桌"}</h1>
          {guest && <div className="flex items-center gap-3 text-sm">
            <ThemeToggleButton locale={locale} />
            {entry === "/register" && <TransitionLink href={buildAuthLocaleHref("/login", auth)}
              className="inline-flex min-h-11 items-center">{en ? "Sign in" : "登录"}</TransitionLink>}
            <TransitionLink data-testid="try-studio-auth-link" href={buildAuthLocaleHref(entry, auth)}
              className="inline-flex min-h-11 items-center text-studio-pine underline underline-offset-4">
              {entry === "/register" ? (en ? "Register" : "注册") : (en ? "Sign in" : "登录")}
            </TransitionLink>
          </div>}
        </div>
        {!focusMode && <details className="mb-2 border-y border-line md:hidden">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-studio-pine">
            <PanelLeft size={16} aria-hidden />{en ? "Desk menu" : "书桌目录"}
          </summary>
          {guest && destinations}
          {subjects}
        </details>}
      {active && (
        <Math1CompiledPackPanel key={active.pack.packId} locale={locale} {...active}
          startAt={startAt}
          original={active.originalLabel && (reference ? <>
            <HandoutImage file={reference} label={active.originalLabel} en={en} />
            {active.savedImage ? <p className="py-2 text-text-2">
              {en ? "Kept in this tab until you leave the paper." : "已在本标签页保留原图，返回导题后清除缓存。"}
            </p> : <button type="button" onClick={keepImage} className="min-h-11 text-studio-pine underline underline-offset-4">
              {en ? "Keep this image on refresh in this tab" : "刷新后保留这张图（仅本标签页）"}
            </button>}
          </> : <p className="break-all text-text-2">{active.originalLabel} · {en
            ? "The image wasn't kept. Go back to import and choose the original file to see it again."
            : "未保留图片。可返回导题重选原文件，已写的答案仍在。"}</p>)}
          backLabel={en ? "Back to import" : "返回导题"}
          onClose={() => {
            saveImage.current?.abort();
            saveActiveCompiledPack(key, null); setActive(null); setSaveError(false);
            requestAnimationFrame(() => main.current?.querySelector("textarea")?.focus());
          }} />
      )}
      {active && saveError && <p role="alert" className="mt-2 text-sm text-vermilion">
        {en ? "Could not save in this tab. Keep the page open." : "浏览器没能保留这份内容，请先别刷新或关闭页面。"}
      </p>}
      {!active && <Math1ImportedRetests locale={locale} onPracticeChange={setInRetest} backLabel={en ? "Back to my questions" : "返回讲义练习"} />}
      <div hidden={!!active || inRetest} inert={!!active || inRetest}>
          <HandoutImport guest={guest} locale={locale} curriculum={curriculum} mathHref={math}
            studioHref={practice + "view=studio" + lang}
            onImage={setImage} hasImage={!!image}
            onStart={(value, position) => {
              const next = { ...value, originalLabel: image?.label };
              setStartAt(position); setSaveError(!saveActiveCompiledPack(key, next)); setActive(next);
              requestAnimationFrame(() => main.current?.scrollIntoView?.({ block: "start" }));
            }} />
      </div>
      </div>
    </div>
  );
}

function HandoutImport({ guest, locale, curriculum, mathHref, studioHref, onStart, onImage, hasImage }: {
  guest: boolean;
  locale: "zh" | "en";
  curriculum: Math1CurriculumPayload;
  mathHref: string;
  studioHref: string;
  onStart: (value: NonNullable<ReturnType<typeof loadActiveCompiledPack>>, position?: number) => void;
  onImage: (image?: HandoutOriginal) => void;
  hasImage: boolean;
}) {
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [rawText, setRawText] = useState("");
  const [asProof, setAsProof] = useState(false);
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [reading, setReading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [daysUntilExam, setDaysUntilExam] = useState<string>("7");
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState<MaterialAdaptationDecision | null>(null);
  const [compiledPack, setCompiledPack] = useState<{ pack: CompiledExamPack; vaultToken: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftOwner] = useState(draftKey);
  const [restored, setRestored] = useState(false);
  const preview = useRef<HTMLElement>(null);
  useEffect(() => {
    if (decision) {
      preview.current?.focus({ preventScroll: true });
      preview.current?.scrollIntoView?.({ block: "start" });
    }
  }, [decision]);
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
  const empty = !file && !hasImage && !picking && !rawText.trim();
  const isEn = locale === "en";
  function practicePack(pack: ActivePack, position?: number) {
    onStart({ ...pack, instructions: instructions.trim() }, position);
  }

  function invalidatePreview() {
    setDecision(null);
    setCompiledPack(null);
    setError(null);
  }

  async function handleAnalyze(text = file?.text ?? rawText) {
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
    <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-lg font-semibold">{isEn ? "Practice from a handout" : "讲义练习"}</h2>
          <span className="text-sm text-text-2">{guest
            ? (isEn ? "Guest · this browser only" : "访客练习仅保存在本浏览器")
            : (isEn ? "Find scheduled questions in Review" : "预约的复测可在「复习」中继续")}</span>
        </div>
        <fieldset disabled={loading || reading} onChange={invalidatePreview} className="min-w-0 space-y-3">
          <HandoutSource guest={guest} en={isEn} busy={loading || reading} value={file?.text ?? rawText}
            fileName={file?.name ?? ""} onReading={setReading} onImage={onImage} onPicking={setPicking}
            onError={message => { invalidatePreview(); setError(message); }}
            onEdit={text => {
              invalidatePreview();
              if (file) setFile({ ...file, text });
              else { setRawText(text); if (!text.trim()) setInstructions(""); }
            }}
            onFile={(name, text) => { invalidatePreview(); if (!name) setInstructions(""); setFile(name ? { name, text } : undefined); }} />
          <details className="text-sm text-text-2">
            <summary className="min-h-11 cursor-pointer py-3 [overflow-wrap:anywhere]">
              {isEn ? "Import options" : "导入设置"}{instructions.trim() ? " · " + instructions.trim() : ""}
            </summary>
          <p className="mb-3 text-sm leading-6">{isEn ? "For a TSV file, use columns for Question, Answer and optionally Explanation."
            : "也支持 TSV 表格。首行写「题面」「答案」，需要时再加一列「解析」。"}</p>
          <div className="grid gap-2.5 sm:grid-cols-[1fr_110px]">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isEn ? "Title (optional)" : "资料标题（选填）"}
              aria-label={isEn ? "Title (optional)" : "资料标题（选填）"}
              maxLength={160}
              className="min-h-11 min-w-0 rounded-md border border-line bg-studio-panel px-3 py-2 text-base text-text focus:border-studio-pine focus:outline-none"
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
              className="min-h-11 min-w-0 flex-1 rounded-md border border-line bg-studio-panel px-2 py-2 text-base tabular-nums text-text focus:border-studio-pine focus:outline-none"
              />{isEn ? "days" : "天后考"}
            </label>
          </div>

          <label className="mt-3 block text-sm text-text-2">
            {isEn ? "Exam instructions for this paper (optional)" : "这份卷子的考场要求（选填）"}
            <input type="text" value={instructions} maxLength={160}
              onChange={event => { event.stopPropagation(); setInstructions(event.target.value); }}
              placeholder={isEn ? "For example, no calculator, show units" : "如禁用计算器、用英文写步骤、标明单位"}
              className="mt-1 min-h-11 w-full rounded-ctl border border-line bg-studio-panel px-3 text-base text-text focus:border-studio-pine" />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-text-2">
            <input type="checkbox" checked={asProof} onChange={event => {
              invalidatePreview();
              setAsProof(event.target.checked);
            }} />
            {isEn ? "Treat all non-choice questions as proofs or derivations" : "把所有非选择题当作证明或推导题练习"}
          </label>
          {empty && <button type="button" className="min-h-11 text-studio-pine underline underline-offset-2"
            onClick={() => { setAsProof(false); setRawText(SAMPLE_MOCK2_TEXT); }}>
            {isEn ? "Use a sample calculus paper" : "填入高数示例试卷"}
          </button>}
          </details>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm tabular-nums text-text-2">
              {empty ? (isEn ? "One question per line" : "多道题请分行粘贴")
                : picking ? (isEn ? "Choose a page first" : "请先读入一页") : (file?.text ?? rawText).length.toLocaleString() + (isEn ? " characters" : " 字")}
            </span>

            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={loading || picking}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl bg-studio-pine px-5 py-2 text-sm font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-40"
            >
              {isEn ? (loading ? "Preparing…" : "Preview questions") : (loading ? "正在拆题…" : "预览题目")}
              <ArrowRight size={16} aria-hidden />
            </button>
          </div>
          {error && <p role="alert" className="text-sm text-vermilion">{error}</p>}
          {empty && !asProof && <section className="mt-6 border-t border-line pt-5">
            <h2 className="mb-3 font-serif text-lg font-semibold">{isEn ? "Sample handout" : "示例讲义"}</h2>
            <button type="button" className="flex w-full flex-wrap items-center gap-3 rounded-card bg-studio-well px-4 py-3 text-left hover:bg-studio-pine-soft"
              onClick={() => { setRawText(SAMPLE_FINALS); void handleAnalyze(SAMPLE_FINALS); }}>
              <FileText size={21} className="text-studio-pine" aria-hidden />
              <span className="min-w-0 flex-1 text-sm font-medium">{isEn ? "Linear algebra and mechanics" : "线性代数与大学物理"}
                <span className="mt-1 block font-serif text-sm font-normal text-text-2">{isEn ? "Quadratic forms · Distance traveled" : "二次型判别 · 变速运动的路程"}</span>
              </span>
              <span className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-studio-pine">
                {isEn ? "Try two examples" : "试练两题"}<ArrowRight size={16} aria-hidden />
              </span>
            </button>
          </section>}
        </fieldset>

        {decision && (
          <section ref={preview} tabIndex={-1} aria-label={isEn ? "Question preview" : "题目预览"}
            data-testid="math1-adaptation-result"
            className="min-w-0 scroll-mt-20 space-y-3 border-t border-studio-pine-border pt-4 focus:outline-none"
          >
            {decision.coverageManifest && <p className="text-sm leading-6 text-text-2 tabular-nums">
              {isEn ? "Step checks" : "可分步核对"} {decision.coverageManifest.stepVerifiableCount} · {isEn ? "Final answer only" : "只核对结果"} {decision.coverageManifest.finalOnlyCount} · {isEn ? "Self-check" : "对照自查"} {decision.coverageManifest.refusedCount}
            </p>}
            {compiledPack && (
              <button
                type="button"
                onClick={() => practicePack(compiledPack)}
                className="inline-flex min-h-11 items-center gap-2 rounded-ctl bg-studio-pine px-5 py-2 text-sm font-semibold text-studio-on-pine hover:opacity-90"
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
                ? `${ready} question${ready === 1 ? "" : "s"} with variants. Practice now and retest 48 hours later. Check the conditions again.`
                : `${ready} 道题有变式。做完原题后可练一道，48 小时后再测一道。复测时留意条件有没有变。`)
                : (isEn ? "No matching variants for this set. Try a single calculation per question, such as 3x + 5 = 17."
                  : "这组题暂时没有合适的变式。可以试试每题只放一个算式，例如 3x + 5 = 17。")}
            </p>}
            {decision.coverageManifest && <details data-testid="math1-coverage-manifest" className="text-sm text-text-2">
              <summary className="min-h-11 cursor-pointer py-3">{isEn ? "What gets checked?" : "哪些内容能自动核对？"}</summary>
              <p className="leading-6">{isEn ? "Only the requested fields or final answer are checked. Review your reasoning separately."
                : "有分栏的题逐项检查，其余只核对最终答案。推理过程需要自己对照。标为自查的题不会自动判对错。"}</p>
            </details>}
            {decision.extractedProblemSnippets.length > 0 && <div className="divide-y divide-line">
              <h3 className="pb-3 font-serif text-lg font-semibold">{isEn ? "Question preview" : "题目预览"}</h3>
              {decision.extractedProblemSnippets.map((snip, index) => {
                const item = compiledPack?.pack.items[index];
                const selfCheck = item?.capability === "unverified_refused";
                return <section key={snip.id} className="min-w-0 space-y-2 py-4 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-x-3 text-sm">
                    <span className="font-semibold tabular-nums">{isEn ? "Question " + (index + 1) : "第 " + (index + 1) + " 题"}</span>
                    <span className="text-text-2">
                      {item?.freeProof ? (isEn ? "Proof review" : "检查证明") : selfCheck ? (isEn ? "Self-check" : "自行核对")
                        : item?.fields || item?.practiceFocus === "motion" ? (isEn ? "Check each part" : "分项核对") : (isEn ? "Final answer" : "只核对答案")}
                    </span>
                    {compiledPack && item && <button type="button" className="ml-auto inline-flex min-h-11 items-center gap-1 font-medium text-studio-pine"
                      aria-label={isEn ? "Start at question " + (index + 1) : "从第 " + (index + 1) + " 题开始"}
                      onClick={() => practicePack(compiledPack, index)}>
                      {isEn ? "Start here" : "从这题开始"} <ArrowRight size={15} aria-hidden />
                    </button>}
                  </div>
                  <p className="whitespace-pre-wrap text-base leading-7"><MathProse text={snip.prompt} /></p>
                  {item?.changedCondition ? <p className="text-sm text-studio-pine">
                    {isEn ? "Correct it, then try a different condition in 48 hours" : "订正后，48 小时换条件再测"}
                  </p> : item?.variantStatus === "conflict" ? <p className="text-sm text-vermilion">
                    {isEn ? "Check the answer key and numbering." : "题目和答案可能不匹配，请回原文核对题号。"}
                  </p> : null}
                  {snip.matchedAtomIds.map(aid => {
                    const atom = curriculum.atoms.find(a => a.id === aid);
                    return <TransitionLink key={aid} href={mathHref + "&atom=" + encodeURIComponent(aid)}
                      className="mr-3 inline-flex min-h-11 items-center gap-1 text-sm text-studio-pine hover:underline">
                      {isEn ? aid : atom?.titleZh ?? aid} <ArrowUpRight size={14} aria-hidden />
                    </TransitionLink>;
                  })}
                </section>;
              })}
            </div>}

            {decision.recommendedTemplate === "deep_atelier" && (
              <div className="flex justify-end border-t border-line-hair pt-2">
                <TransitionLink href={studioHref}
                  className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-studio-pine hover:underline"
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
