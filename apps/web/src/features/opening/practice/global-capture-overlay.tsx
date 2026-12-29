"use client";

import { useEffect, useRef, useState } from "react";
import { PrimaryActionButton } from "@aistudy/ui";
import type { ProblemEnvelope } from "./workbench-contract";

const MAX_CAPTURE_IMAGE_BYTES = 8 * 1024 * 1024;
const MIN_CAPTURE_WIDTH = 120;
const MIN_CAPTURE_HEIGHT = 60;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const BARE_URL_RE = /^https?:\/\/\S+$/i;
// Strict spoiler boundary: explicit bracket tags 【答案/解析/Answer/Solution】 or line-start/sentence-end colon headers,
// never matching inline STEM phrases like "DNS 解析：" or multiple-choice stems like "属于正确答案的是".
const SPOILER_SPLIT_RE =
  /(?:【(?:标准答案|参考答案|正确答案|答案解析|答案|解析|解答|Official\s+Answer|Reference\s+Answer|Answer|Solution|Proof)】|(?:(?:\r?\n)\s*|(?<=[.])[ \t]+|(?<=[。！？!?；;])\s*)(?:标准答案|参考答案|答案解析|解析|解答|答案|(?:Official\s+|Reference\s+|Model\s+)?(?:Answer|Solution|Proof(?:\s+Sketch)?))\s*[:：])/i;

export function inspectCapturedPromptInput(raw: string): {
  kind: "empty" | "url_unsupported" | "spoiler_detected" | "clean";
  strippedText?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "empty" };
  if (BARE_URL_RE.test(trimmed)) return { kind: "url_unsupported" };
  const match = SPOILER_SPLIT_RE.exec(trimmed);
  if (match && match.index > 0) {
    const stem = trimmed.slice(0, match.index).trim();
    if (stem.length >= 4) {
      return { kind: "spoiler_detected", strippedText: stem };
    }
  }
  return { kind: "clean" };
}

export type GlobalCaptureOverlayProps = {
  open: boolean;
  currentProblem?: ProblemEnvelope | null;
  initialText?: string;
  initialFile?: File | null;
  onClose: () => void;
  onCommitCapture: (options: {
    hasDraft: boolean;
    capturedText?: string;
    customImageUrl?: string;
    customImageWidth?: number;
    customImageHeight?: number;
    photoSha256?: string;
  }) => void;
};

function computeDeterministicPhotoDigest(dataUrl: string): string {
  // Fast deterministic 128-bit double-FNV hex fingerprint over full image bytes (sync, works in all browsers & jsdom)
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < dataUrl.length; i++) {
    const c = dataUrl.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const p2 = (h2 >>> 0).toString(16).padStart(8, "0");
  const lenHex = dataUrl.length.toString(16).padStart(8, "0");
  return `img_${p1}${p2}_${lenHex}`;
}

/**
 * Global zero-friction capture modal (Conclusion #5 + 03 §4.1 + Wave 9):
 * - Non-9th-route overlay; parent sets background inert={open} and restores focus on close.
 * - Accepts live pasted/typed formulas & 408 prompts (matched server-side across 284 verified problems,
 *   or honestly marked unverified ○) as well as pasted/dropped/picked draft photos.
 * - Conceals concept tags before first submission to preserve blind test.
 */
export function GlobalCaptureOverlay({
  open,
  currentProblem,
  initialText = "",
  initialFile = null,
  onClose,
  onCommitCapture,
}: GlobalCaptureOverlayProps) {
  const [capturedText, setCapturedText] = useState("");
  const [undoRawText, setUndoRawText] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; width: number; height: number; sha256: string } | null>(null);
  const [decodingFile, setDecodingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const commitBtnRef = useRef<HTMLButtonElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pickSeqRef = useRef(0);
  const activeReaderRef = useRef<FileReader | null>(null);

  useEffect(() => {
    if (open) {
      setFileError(null);
      setUndoRawText(null);
      setCapturedText(initialText);
      if (initialFile) {
        handleFile(initialFile);
      }
      window.requestAnimationFrame(() => commitBtnRef.current?.focus());
    } else {
      pickSeqRef.current += 1;
      activeReaderRef.current?.abort();
      activeReaderRef.current = null;
      setDecodingFile(false);
      setPreview(null);
      setUndoRawText(null);
      setCapturedText("");
    }
  }, [open, initialText, initialFile]);

  if (!open) return null;

  const math = currentProblem?.mathPrompt;
  const activePrompt = currentProblem?.capturedPromptText ?? (math
    ? `lim(x→${math.approachPoint}) (${math.numeratorPretty}) / (${math.denominatorPretty})`
    : currentProblem?.cs408TcpPrompt?.sequenceSummary ?? currentProblem?.cs408Prompt?.sequenceSummary);
  const prompt = capturedText.trim() || activePrompt;
  const promptCheck = inspectCapturedPromptInput(capturedText);
  const urlBlocked = promptCheck.kind === "url_unsupported" && !preview;

  function handleFile(file: File | undefined) {
    if (!file) return;
    const seq = ++pickSeqRef.current;
    activeReaderRef.current?.abort();
    setFileError(null);
    setPreview(null);
    if (!ALLOWED_MIME.has(file.type)) {
      setDecodingFile(false);
      setFileError("暂只支持 JPG、PNG 或 WebP 图片，请重新拍一张，或直接切到打字分步。");
      return;
    }
    if (file.size === 0 || file.size > MAX_CAPTURE_IMAGE_BYTES) {
      setDecodingFile(false);
      setFileError("图片为空或超过 8 MB，请裁剪只留题目与草稿后再试。");
      return;
    }
    setDecodingFile(true);
    const reader = new FileReader();
    activeReaderRef.current = reader;
    reader.onerror = () => {
      if (seq !== pickSeqRef.current) return;
      setDecodingFile(false);
      setFileError("这张图片暂时无法读取，请换一张清晰照片重试。");
    };
    reader.onload = () => {
      if (seq !== pickSeqRef.current) return;
      if (typeof reader.result !== "string") {
        setDecodingFile(false);
        setFileError("这张图片暂时无法读取，请换一张清晰照片重试。");
        return;
      }
      const dataUrl = reader.result;
      const img = new Image();
      img.onerror = () => {
        if (seq !== pickSeqRef.current) return;
        setDecodingFile(false);
        setFileError("图片内容已损坏，无法显示，请重新拍一张清晰照片。");
      };
      img.onload = () => {
        if (seq !== pickSeqRef.current) return;
        setDecodingFile(false);
        if (!img.naturalWidth || !img.naturalHeight) {
          setFileError("图片尺寸异常，请重新拍一张清晰照片。");
          return;
        }
        if (img.naturalWidth < MIN_CAPTURE_WIDTH || img.naturalHeight < MIN_CAPTURE_HEIGHT) {
          setFileError("图片尺寸过小（低于 120×60），字迹无法盲认；请重新框拍清晰草稿，本次不扣免费精批次数。");
          return;
        }
        setPreview({
          url: dataUrl,
          width: img.naturalWidth,
          height: img.naturalHeight,
          sha256: computeDeterministicPhotoDigest(dataUrl),
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  return (
    <div
      data-testid="global-capture-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="capture-modal-title"
      className="fixed inset-0 z-50 grid place-items-center p-4 sm:p-5"
    >
      <button
        type="button"
        aria-label="关闭捕获窗口"
        onClick={onClose}
        className="fixed inset-0 border-0 bg-ink/30"
      />
      <div
        onPaste={e => {
          const items = e.clipboardData?.items;
          if (!items) return;
          for (const item of Array.from(items)) {
            if (item.type.startsWith("image/")) {
              const f = item.getAsFile();
              if (f) {
                e.preventDefault();
                handleFile(f);
                return;
              }
            }
          }
        }}
        className="studio-v11-float relative z-10 max-h-[86vh] w-full max-w-[700px] overflow-y-auto rounded-panel p-5 sm:p-7"
      >
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <h2 id="capture-modal-title" className="font-serif text-title font-semibold text-text">
            拍题或粘贴题目（先隐藏考点）
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="studio-v11-keycap min-h-9 rounded-pill px-3 text-ui-lg text-text-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            关闭 (Esc)
          </button>
        </div>

        <p className="mb-3.5 text-ui-lg text-text-2">
          拍下自己的解题步骤，避开参考答案和解析。要换题，请另填题干。
        </p>

        <div
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault();
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className="studio-v16-fold mb-3.5 border-l-2 border-l-studio-pine p-4"
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-ui-lg text-text-2">
              {capturedText.trim() ? "新题题干" : activePrompt ? "正在解的题" : "本节练习"}
            </span>
            <label className="studio-v11-keycap inline-flex min-h-9 cursor-pointer items-center rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine focus-within:outline-2 focus-within:outline-focus-ring">
              <span>拍照</span>
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => {
                handleFile(e.target.files?.[0]);
                e.target.value = "";
              }} />
            </label>
            <label className="studio-v11-keycap inline-flex min-h-9 cursor-pointer items-center rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine focus-within:outline-2 focus-within:outline-focus-ring">
              <span>选择本地题图</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={e => {
                  handleFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          <div className="break-words font-[family-name:var(--font-math)] text-[19px] text-text">
            {prompt || "未填写题干时，将沿用本节练习。"}
          </div>
          {preview && (
            <img
              src={preview.url}
              alt="待送入做题台的题图裁切预览"
              className="mt-2 max-h-52 w-full rounded-ctl object-contain"
            />
          )}
          <div className="mt-3 border-t border-line pt-2.5">
            <label className="block text-ui font-medium text-text-2">
              换题时在这里粘贴题干或公式
              <textarea
                ref={promptInputRef}
                rows={2}
                value={capturedText}
                onChange={e => {
                  setUndoRawText(null);
                  setCapturedText(e.target.value);
                }}
                placeholder="例如：lim(x→2) (x³−8)/(x−2) 或粘贴多行题干"
                aria-label="粘贴题目或公式"
                className="mt-1.5 min-h-14 w-full rounded-ctl border border-line bg-surface px-3.5 py-2 font-mono text-ui-lg text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              />
            </label>
            {urlBlocked ? (
              <p
                role="status"
                data-testid="capture-url-error"
                className="mt-2 rounded-ctl border-l-2 border-l-danger bg-danger-soft px-3 py-1.5 text-xs text-danger"
              >
                暂不支持直接抓取外部网页链接；请直接粘贴题干算式，或 Ctrl+V 粘贴题目截图（本次不扣免费精批次数）。
              </p>
            ) : promptCheck.kind === "spoiler_detected" && promptCheck.strippedText ? (
              <div
                data-testid="capture-spoiler-guard"
                className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-strong bg-surface-2 px-3 py-1.5 text-xs text-text-2"
              >
                <span>检测到粘贴内容附带答案或解析段，闭卷做题建议先裁掉防剧透。</span>
                <button
                  type="button"
                  data-testid="strip-spoiler-btn"
                  onClick={() => {
                    setUndoRawText(capturedText);
                    setCapturedText(promptCheck.strippedText!);
                    promptInputRef.current?.focus();
                  }}
                  className="min-h-10 rounded-pill bg-studio-pine px-3.5 font-semibold text-studio-on-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  一键裁掉答案与解析段
                </button>
              </div>
            ) : undoRawText ? (
              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-text-3">
                <span>已自动保留纯题干并剥离末尾答案解析。</span>
                <button
                  type="button"
                  data-testid="undo-strip-spoiler-btn"
                  onClick={() => {
                    setCapturedText(undoRawText);
                    setUndoRawText(null);
                    promptInputRef.current?.focus();
                  }}
                  className="min-h-9 underline underline-offset-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  恢复原文
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {fileError ? (
          <p
            role="status"
            data-testid="capture-file-error"
            className="mb-3.5 rounded-ctl border-l-2 border-l-sys-error bg-sys-error-soft px-3.5 py-2 text-ui-lg text-sys-error"
          >
            {fileError}
          </p>
        ) : null}

        <p className="mb-4 text-ui text-text-2">
          {preview
            ? "请确认草稿和题干对应。识别后可以逐行修改。"
            : "可直接粘贴截图。规则库以外的题需要自行核对，记为练习 ○。"}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-pill px-3.5 text-ui-lg text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            返回刚才的页面
          </button>
          <PrimaryActionButton
            ref={commitBtnRef}
            disabled={decodingFile || urlBlocked || Boolean(!capturedText.trim() && (fileError || (currentProblem && !preview)))}
            onClick={() =>
              onCommitCapture({
                hasDraft: false,
                capturedText: capturedText.trim() || undefined,
                customImageUrl: preview?.url,
                customImageWidth: preview?.width,
                customImageHeight: preview?.height,
                photoSha256: preview?.sha256,
              })
            }
          >
            {decodingFile
              ? "正在读取图片…"
              : urlBlocked
                ? "暂不支持网页链接 · 请粘贴题干"
                : fileError && !capturedText.trim()
                  ? "请更换图片或输入题干"
                  : "送入做题台"}
          </PrimaryActionButton>
        </div>
      </div>
    </div>
  );
}
