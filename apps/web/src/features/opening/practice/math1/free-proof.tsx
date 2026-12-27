"use client";

import { useRef, useState } from "react";
import { readFileAsBoundedImage } from "../../study-session/study-blackbox-shutter";
import { MathProse } from "./math1-formula-text";
import { handoutHeaders } from "./handout-client";
import type { ProofFeedback } from "../proof-review-service";
import type { WorkbenchBlindPhotoApiReply } from "../workbench-blind-photo-service";

const notes = {
  missing_bound: ["这个界对题目允许的所有情况都成立吗？请补上理由。", "Why does this bound hold in every allowed case?"],
  missing_example: ["你说明了它确实能达到吗？请检查构造是否满足条件。", "Can it be attained? Does your construction meet the conditions?"],
  missing_direction: ["你说明了其中一个方向。反过来也成立吗？", "You proved one direction. What about the converse?"],
  missing_case: ["你讨论的情况覆盖了题目的整个范围吗？", "Do your cases cover the full range?"],
  missing_base: ["归纳从哪里开始？请先核对起点。", "Where does the induction start? Check the base case."],
  missing_step: ["如何从归纳假设推到下一步？", "How does the induction hypothesis imply the next step?"],
  missing_unique: ["你排除了其他可能的解吗？", "Have you ruled out other solutions?"],
  missing_claim: ["对照待证结论，你现在得到的结果还差哪一步？", "How does your result establish the requested conclusion?"],
  condition: ["这一步多用了什么条件，或改变了哪个量的取值范围？", "Did you add a condition or change the allowed range here?"],
  calculation: ["请从上一步重新算这一行，检查等式两边的值。", "Recalculate this line from the preceding step. Do the two sides agree?"],
  circular: ["这里用到了你要证明的结论。能从已知条件推出这一步吗？", "This uses the conclusion as a premise. Can you justify it from the givens?"],
  inference: ["从前面的条件到这一行，还缺什么依据？", "What justifies the transition to this line?"],
  unclear: ["存疑。请核对这行的符号和条件，再提交。", "Uncertain. Check the symbols and assumptions here before resubmitting."],
  incomplete: ["存疑。没能核实整段推理，请把关键步骤分行写清楚。", "Uncertain. I couldn't verify the reasoning. Put each step on a separate line."],
  unavailable: ["存疑。批改服务暂时不可用，原稿还在，稍后可重试。", "Uncertain. Review is unavailable. Your draft is still here."],
  budget: ["存疑。已达使用限额，稍后再试。", "Uncertain. Usage limit reached. Try again later."],
  question: ["存疑。请核对题面，补全已知条件和待证结论。", "Uncertain. Check the assumptions and the claim in the question."],
  complete: ["这次检查没有发现证明或推导中的缺口。", "No gaps found in this proof or derivation."],
};

export function FreeProof({ source, itemId, value, onChange, en, onAssist, inputRef }: {
  source?: { packId: string; vaultToken: string };
  itemId: string; value: string; onChange: (text: string) => void; en: boolean;
  onAssist?: () => void; inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const [photo, setPhoto] = useState("");
  const [transcript, setTranscript] = useState("");
  const [doubts, setDoubts] = useState<string[]>([]);
  const [pending, setPending] = useState<"photo" | "proof">();
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<ProofFeedback>();
  const [submitted, setSubmitted] = useState(false);
  const [preview, setPreview] = useState(false);
  const localRef = useRef<HTMLTextAreaElement>(null);
  const photoRequest = useRef(0);
  const editor = inputRef ?? localRef;
  const line = feedback && "line" in feedback ? feedback.line : undefined;
  const text = feedback && notes[feedback.status === "revise" ? feedback.issue :
    feedback.status === "complete" ? "complete" : feedback.reason][en ? 1 : 0];
  const tooLong = (s: string) => s.length > 8000 || s.split("\n").filter(row => row.trim()).length > 100;
  const lengthError = en ? "Keep the proof within 8,000 characters and 100 nonempty lines." : "证明请控制在 8000 字、100 个非空行以内。";

  function update(next: string) {
    if (next.length > 8000) { setError(lengthError); return; }
    setFeedback(undefined);
    setError("");
    onChange(next);
  }

  function useManualDraft() {
    if (pending !== "photo") return;
    photoRequest.current++;
    setPending(undefined);
  }

  async function transcribe(file: File) {
    const request = ++photoRequest.current;
    setPending("photo");
    setError("");
    setFeedback(undefined);
    setTranscript("");
    setDoubts([]);
    setPhoto("");
    try {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
        setError(en ? "Choose a JPG, PNG or WebP up to 8 MB." : "请选择 8 MB 以内的 JPG、PNG 或 WebP。");
        return;
      }
      const { dataUrl } = await readFileAsBoundedImage(file);
      if (photoRequest.current !== request) return;
      setPhoto(dataUrl);
      const res = await fetch("/api/opening/practice/workbench/blind-photo", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageDataUrl: dataUrl, subjectHint: "math" }),
      });
      const data: WorkbenchBlindPhotoApiReply = await res.json();
      if (photoRequest.current !== request) return;
      if (!data.ok) { setError(data.message); return; }
      if (!res.ok || data.source !== "vision_gateway") throw new Error();
      const rows = [...data.steps];
      // The photo service can also return the last equality's RHS as a separate answer.
      const last = rows.at(-1)?.trim();
      if (data.finalAnswer && data.finalAnswer !== last && data.finalAnswer !== last?.split("=").at(-1)?.trim()) {
        rows.push(data.finalAnswer);
      }
      if (!rows.join("").trim()) throw new Error();
      setTranscript(rows.join("\n"));
      setDoubts([...data.uncertainties]);
    } catch {
      if (photoRequest.current === request) setError(en ? "No reliable transcript. Retake the photo or type your work." : "没能看清这张图，请重拍或对照原图手动填写。");
    } finally { if (photoRequest.current === request) setPending(undefined); }
  }

  async function submit() {
    onAssist?.();
    setPending("proof");
    setError("");
    setFeedback(undefined);
    setSubmitted(true);
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST", headers: handoutHeaders(),
        body: JSON.stringify({ action: source ? "review_proof" : "review_subpart_proof", ...source, itemId, proof: value }),
      });
      const data = await res.json() as { result?: ProofFeedback };
      if (res.ok && data.result) setFeedback(data.result);
      else if (res.status === 401) setError(en ? "Sign in to review your proof." : "请先登录，再检查证明。");
      else if (res.status === 429) setError(en ? "Too many requests. Try later." : "提交太频繁，请稍后再试。");
      else if (res.status === 400) setError(en ? "Reimport the question and try again." : "没能核对这道题，请重新导入。");
      else throw new Error();
    } catch { setFeedback({ status: "uncertain", reason: "unavailable" }); }
    finally { setPending(undefined); }
  }

  const box = "w-full rounded-md border border-line bg-studio-float p-3 text-sm leading-6 text-text";
  const action = "min-h-10 rounded-md bg-studio-pine px-4 text-sm text-studio-on-pine disabled:opacity-50";
  return <fieldset disabled={pending === "proof" || (pending === "photo" && !photo)} className="min-w-0 space-y-2 text-sm text-text">
    <legend className="font-semibold">{en ? "Write your proof or derivation" : "自由书写证明或推导"}</legend>
    <p className="text-xs text-text-2">{en ? "Use text or LaTeX. Only the first gap is shown. Practice only, no independent credit."
      : "文字和 LaTeX 可以混写。一次只看第一处需要改的地方，不计掌握或独立交卷。"}</p>
    <textarea ref={editor} className={box} rows={6} aria-label={en ? "Proof" : "完整证明"} value={value}
      id={inputRef ? "math1-answer-input" : undefined}
      placeholder={en ? "One step per line. Wrap formulas in $…$." : "建议每步一行。用 $…$ 括住公式就能预览。"}
      onChange={e => update(e.target.value)} readOnly={!!photo} />
    {value && !tooLong(value) && <details onToggle={event => setPreview(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-text-2">{en ? "Preview formulas" : "预览公式"}</summary>
      {preview && <MathProse text={value} className="block overflow-x-auto whitespace-pre-wrap break-words py-2" />}
    </details>}
    <p className="text-xs text-text-2">{en ? "Selecting a photo sends it for transcription. Review sends this question and your confirmed draft to the model. Use shareable material only."
      : "选图后会发送照片识别。检查时会将本题题面和确认的原稿发给模型，请只用可分享的内容。"}</p>
    <label className={photo ? "hidden" : "inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-3 font-medium text-studio-pine focus-within:ring-2 focus-within:ring-studio-pine"}>
      {en ? "Handwritten work" : "拍照或选择手写稿"}
      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={Boolean(photo)}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void transcribe(file); }} />
    </label>
    {photo && <div className="space-y-2">
      <img src={photo} alt={en ? "Your handwritten work" : "手写原稿"} className="max-h-80 w-full object-contain" />
      {doubts.length > 0 && <p className="break-words text-warn">{en ? "Uncertain" : "存疑"} · {doubts.join(" · ")}</p>}
      <label className="block">{en ? "Check every line against the photo and correct any omissions." : "请逐行对照原图，补全漏行并改正识别错误。"}
        <textarea className={box} rows={5} value={transcript} onChange={e => { useManualDraft(); setTranscript(e.target.value); }} />
      </label>
      {tooLong([value, transcript].join("\n")) && <p role="alert">{lengthError}</p>}
      <button type="button" className={action} disabled={!transcript.trim() || tooLong([value, transcript].join("\n"))} onClick={() => {
        update([value, transcript].filter(Boolean).join("\n")); setPhoto(""); editor.current?.focus();
      }}>{en ? "Confirm and append to draft" : "已核对，加入原稿"}</button>
      <button type="button" className="ml-3 min-h-10 underline" onClick={() => { useManualDraft(); setPhoto(""); setError(""); }}>
        {en ? "Discard photo" : "放弃这张照片"}</button>
    </div>}
    {!photo && <button type="button" className={action} disabled={!value.trim() || tooLong(value)} onClick={() => void submit()}>
      {submitted ? (en ? "Check again" : "重新检查") : (en ? "Review my proof" : "检查证明")}</button>}
    {tooLong(value) && <p role="alert">{lengthError}</p>}
    {error && <p role="alert">{error}</p>}
    <div aria-live="polite" className="space-y-1">
      {pending && (pending === "photo" ? (en ? "Reading… Type now to keep your own transcription." : "正在识别，也可以直接手填。开始输入后以你写的为准。") : (en ? "Reviewing…" : "正在逐行检查…"))}
      {line && <button type="button" className="block max-w-full break-words text-left text-studio-pine underline" onClick={() => {
        const lines = value.split("\n");
        const start = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0);
        editor.current?.focus();
        editor.current?.setSelectionRange(start, start + lines[line - 1]!.length);
      }}>{en ? "Line " + line : "第 " + line + " 行"} · {value.split("\n")[line - 1]}</button>}
      {text && <p>{text}</p>}
    </div>
  </fieldset>;
}
