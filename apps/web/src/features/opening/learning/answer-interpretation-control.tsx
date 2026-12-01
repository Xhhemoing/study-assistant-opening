"use client";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  resolveInlineTokenConfirmationsAgainstText,
  type AnswerInterpretationConfirmationSource,
  type AnswerInterpretationCorrection,
  type AnswerInterpretationLowConfidenceToken,
  type AnswerInterpretationSnapshot,
  type AnswerInterpretationTokenConfirmation,
  type LearningObservation,
} from "@aistudy/contracts";
import { createAnswerInterpretationClient } from "./answer-interpretation-client";
import { sourceViewerHref } from "../inbox/source-viewer";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { readAnswerInterpretationDraft, writeAnswerInterpretationDraft } from "./answer-interpretation-draft";

const confirmationSourceCopy: Record<AnswerInterpretationConfirmationSource, string> = {
  learner_confirmed_as_is: "当前状态：已一键确认原识别符号无误",
  learner_inline_token_edit: "当前状态：已行内确认并修正关键符号",
  learner_full_text_correction: "当前状态：已整段校正识别文字",
};

const tokenKey = (token: Pick<AnswerInterpretationLowConfidenceToken, "stepId" | "tokenId">) =>
  `${token.stepId}\u0000${token.tokenId}`;

export function AnswerInterpretationControl({
  observationId,
  onUpdated,
  disabled = false,
  api,
}: {
  observationId: string;
  onUpdated: (record: LearningObservation) => void;
  disabled?: boolean;
  api?: ReturnType<typeof createAnswerInterpretationClient>;
}) {
  const client = useMemo(() => api ?? createAnswerInterpretationClient(), [api]);
  const [snapshot, setSnapshot] = useState<AnswerInterpretationSnapshot | null>(null);
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [tokenEdits, setTokenEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [open, setOpen] = useState(false);
  const [namespace] = useState(getVerifiedSessionNamespace);
  const [storageError, setStorageError] = useState("");
  const pending = useRef<AnswerInterpretationCorrection | null>(null);
  const requestVersion = useRef(0);
  const draft = useRef({ text: "", reason: "" });
  const appliedTokenEdits = useRef<Record<string, string>>({});

  useEffect(() => () => { requestVersion.current += 1; }, []);

  function owned() {
    return namespace !== null && getVerifiedSessionNamespace() === namespace;
  }

  function persist(rootId: string, nextDraft: { text: string; reason: string; request: AnswerInterpretationCorrection | null }) {
    if (!owned()) return false;
    try {
      writeAnswerInterpretationDraft(namespace!, rootId, nextDraft);
      setStorageError("");
      return true;
    } catch {
      setStorageError("无法保存这次校正的信息，尚未提交。请复制文字并恢复浏览器存储后再确认。");
      return false;
    }
  }

  function hydrateTokenEdits(value: AnswerInterpretationSnapshot, activeRequest?: AnswerInterpretationCorrection | null) {
    const nextEdits: Record<string, string> = {};
    for (const token of value.lowConfidenceTokens ?? []) {
      if (token.confirmedText?.trim()) nextEdits[tokenKey(token)] = token.confirmedText.trim();
    }
    for (const item of activeRequest?.tokenConfirmations ?? []) {
      if (item.confirmedText.trim()) nextEdits[tokenKey(item)] = item.confirmedText.trim();
    }
    appliedTokenEdits.current = { ...nextEdits };
    setTokenEdits(nextEdits);
  }

  function edit(patch: Partial<{ text: string; reason: string }>) {
    if (!snapshot || pending.current) return;
    draft.current = { ...draft.current, ...patch };
    setText(draft.current.text);
    setReason(draft.current.reason);
    persist(snapshot.rootObservationId, { ...draft.current, request: null });
  }

  function editInlineToken(token: AnswerInterpretationLowConfidenceToken, nextSymbol: string) {
    if (!snapshot || pending.current) return;
    const key = tokenKey(token);
    const lowTokens = snapshot.lowConfidenceTokens ?? [];
    const currentText = draft.current.text || snapshot.currentInterpretation?.correctedTranscription || snapshot.originalTranscription || text;
    const referenceText = snapshot.currentInterpretation?.correctedTranscription ?? snapshot.originalTranscription ?? currentText;
    const trimmedNext = nextSymbol.trim();
    const targetGlyph = trimmedNext || (token.confirmedText?.trim() || token.rawText);
    const resolved = resolveInlineTokenConfirmationsAgainstText({
      currentText,
      referenceText,
      tokens: lowTokens,
      confirmations: [{ stepId: token.stepId, tokenId: token.tokenId, confirmedText: targetGlyph }],
      previousConfirmations: appliedTokenEdits.current,
    });
    if (!resolved.ok) {
      setError("当前编辑框已修改该步骤文字，无法自动覆盖原位置符号；请直接在编辑框内完成核对并保存校正版。");
      return;
    }
    setError("");
    setTokenEdits(prev => ({ ...prev, [key]: nextSymbol }));
    const nextApplied = { ...appliedTokenEdits.current };
    if (trimmedNext) {
      nextApplied[key] = trimmedNext;
    } else if (token.confirmedText?.trim()) {
      nextApplied[key] = token.confirmedText.trim();
    } else {
      delete nextApplied[key];
    }
    appliedTokenEdits.current = nextApplied;
    const nextText = resolved.updatedText;
    const nextReason = draft.current.reason.trim()
      ? draft.current.reason
      : trimmedNext && trimmedNext !== token.rawText
        ? `修正第${token.stepIndex}步符号「${token.rawText}」为「${trimmedNext}」`
        : draft.current.reason;
    draft.current = { text: nextText, reason: nextReason };
    setText(nextText);
    setReason(nextReason);
    persist(snapshot.rootObservationId, { ...draft.current, request: null });
  }

  async function load() {
    const version = ++requestVersion.current;
    setBusy(true);
    setError("");
    try {
      const value = await client.read(observationId);
      if (version !== requestVersion.current || !owned()) return;
      const restored = readAnswerInterpretationDraft(namespace!, value.rootObservationId);
      setSnapshot(value);
      if (restored) {
        let request = restored.request;
        if (request && value.headObservationId !== request.expectedHead) {
          if (!persist(value.rootObservationId, { text: restored.text, reason: restored.reason, request: null })) return;
          request = null;
          setError("这份作答已有更新，刚才的校正不能覆盖新内容；这不表示刚才的保存一定成功。文字已保留，请核对校正版历史后再保存。");
        }
        pending.current = request;
        setUnknown(request !== null);
        draft.current = { text: restored.text, reason: restored.reason };
        setText(restored.text);
        setReason(restored.reason);
        hydrateTokenEdits(value, request);
      } else if (!pending.current && !conflict) {
        draft.current = {
          text: value.currentInterpretation?.correctedTranscription ?? value.originalTranscription ?? "",
          reason: "",
        };
        setText(draft.current.text);
        hydrateTokenEdits(value, null);
      }
      setConflict(false);
    } catch (cause) {
      if (version === requestVersion.current) setError(userFacingMessage(cause, "原作答保留，暂无法读取转写记录。"));
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  async function submitCorrection(overrideInput?: Omit<AnswerInterpretationCorrection, "clientKey" | "expectedHead">) {
    if (busy || disabled || conflict || !snapshot || !owned() || storageError) return;
    const retryingUnknown = pending.current !== null;
    const input: AnswerInterpretationCorrection = pending.current ?? {
      expectedHead: snapshot.headObservationId,
      correctedTranscription: (overrideInput?.correctedTranscription ?? text).trim(),
      reason: (overrideInput?.reason ?? reason).trim(),
      clientKey: safeRandomUUID(),
      ...(overrideInput?.confirmationSource ? { confirmationSource: overrideInput.confirmationSource } : {}),
      ...(overrideInput?.tokenConfirmations?.length ? { tokenConfirmations: overrideInput.tokenConfirmations } : {}),
    };
    draft.current = { text: input.correctedTranscription, reason: input.reason };
    setText(input.correctedTranscription);
    setReason(input.reason);
    if (!persist(snapshot.rootObservationId, { text: input.correctedTranscription, reason: input.reason, request: input })) return;
    pending.current = input;
    setBusy(true);
    setError("");
    const version = ++requestVersion.current;
    try {
      const value = await client.correct(observationId, input);
      if (version !== requestVersion.current || !owned()) return;
      persist(value.snapshot.rootObservationId, { text: input.correctedTranscription, reason: input.reason, request: null });
      pending.current = null;
      setUnknown(false);
      setSnapshot(value.snapshot);
      hydrateTokenEdits(value.snapshot, null);
      onUpdated(value.observation);
    } catch (cause) {
      if (version !== requestVersion.current || !owned()) return;
      if (!retryingUnknown && cause && typeof cause === "object" && "status" in cause && (cause.status === 409 || cause.status === 400)) {
        setConflict(cause.status === 409);
        setUnknown(false);
        pending.current = null;
        persist(snapshot.rootObservationId, { text: input.correctedTranscription, reason: input.reason, request: null });
      } else {
        setUnknown(true);
      }
      setError(userFacingMessage(cause, "保存结果暂未确认；再次确认会沿用这次校正的文字，不会另存一份或再次收费。"));
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  async function confirmAllAsIs() {
    if (!snapshot) return;
    const lowTokens = snapshot.lowConfidenceTokens ?? [];
    const currentBase = (draft.current.text.trim() || snapshot.currentInterpretation?.correctedTranscription || snapshot.originalTranscription || text).trim();
    if (!currentBase) return;
    const referenceText = snapshot.currentInterpretation?.correctedTranscription ?? snapshot.originalTranscription ?? currentBase;
    const rawConfirmations: AnswerInterpretationTokenConfirmation[] = lowTokens.map(token => ({
      stepId: token.stepId,
      tokenId: token.tokenId,
      confirmedText: token.confirmedText?.trim() || token.rawText,
      ...(token.bbox ? { bbox: token.bbox } : {}),
    }));
    const resolved = rawConfirmations.length
      ? resolveInlineTokenConfirmationsAgainstText({
          currentText: currentBase,
          referenceText,
          tokens: lowTokens,
          confirmations: rawConfirmations,
          previousConfirmations: appliedTokenEdits.current,
        })
      : { ok: true, updatedText: currentBase, resolvedConfirmations: [], unmatchedKeys: [] };
    if (!resolved.ok) {
      setError("当前编辑框已改动部分步骤文字，无法直接一键确认原位置符号；请点击「保存校正版（不重新批改）」。");
      return;
    }
    const updatedText = resolved.updatedText.trim();
    const baselineForSource = (snapshot.currentInterpretation?.correctedTranscription ?? snapshot.originalTranscription ?? "").trim();
    await submitCorrection({
      correctedTranscription: updatedText,
      reason: reason.trim() || "已对照原图，确认低把握度手写符号与当前校正文字无误",
      confirmationSource: updatedText !== baselineForSource ? "learner_inline_token_edit" : "learner_confirmed_as_is",
      ...(resolved.resolvedConfirmations.length ? { tokenConfirmations: resolved.resolvedConfirmations } : {}),
    });
  }

  async function saveInlineTokenConfirmations() {
    if (!snapshot) return;
    const lowTokens = snapshot.lowConfidenceTokens ?? [];
    if (!lowTokens.length) return;
    const rawConfirmations: AnswerInterpretationTokenConfirmation[] = lowTokens.map(token => {
      const confirmedText = (tokenEdits[tokenKey(token)] ?? token.confirmedText ?? token.rawText).trim();
      return {
        stepId: token.stepId,
        tokenId: token.tokenId,
        confirmedText,
        ...(token.bbox ? { bbox: token.bbox } : {}),
      };
    });
    if (rawConfirmations.some(item => !item.confirmedText)) return;
    const currentBase = draft.current.text || snapshot.currentInterpretation?.correctedTranscription || snapshot.originalTranscription || text;
    const referenceText = snapshot.currentInterpretation?.correctedTranscription ?? snapshot.originalTranscription ?? currentBase;
    const resolved = resolveInlineTokenConfirmationsAgainstText({
      currentText: currentBase,
      referenceText,
      tokens: lowTokens,
      confirmations: rawConfirmations,
      previousConfirmations: appliedTokenEdits.current,
    });
    if (!resolved.ok) {
      setError("当前编辑框文字与待确认符号位置不一致，请核对后点击「保存校正版（不重新批改）」或重新读取当前版本。");
      return;
    }
    const updatedText = resolved.updatedText.trim();
    if (!updatedText) return;
    const baselineForSource = (snapshot.currentInterpretation?.correctedTranscription ?? snapshot.originalTranscription ?? "").trim();
    const anyChanged =
      updatedText !== baselineForSource ||
      lowTokens.some(token => (tokenEdits[tokenKey(token)] ?? token.confirmedText ?? token.rawText).trim() !== token.rawText);
    await submitCorrection({
      correctedTranscription: updatedText,
      reason: reason.trim() || (anyChanged ? "已对照原图行内修正低把握度手写符号" : "已对照原图逐项确认低把握度手写符号"),
      confirmationSource: anyChanged ? "learner_inline_token_edit" : "learner_confirmed_as_is",
      tokenConfirmations: resolved.resolvedConfirmations,
    });
  }

  if (!owned()) return <p className="text-xs text-text-3">请先验证原账户与工作区，再恢复照片转写草稿。</p>;

  const lowTokens = snapshot?.lowConfidenceTokens ?? [];
  const gateActive = Boolean(snapshot?.requiresTokenConfirmation);
  const allCriticalTokensFilled = lowTokens
    .filter(token => token.critical)
    .every(token => Boolean((tokenEdits[tokenKey(token)] ?? token.confirmedText ?? "").trim()));

  return (
    <section className="space-y-3 rounded-lg border border-line p-3" aria-label="照片转写校正">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="min-h-11 text-sm text-accent underline underline-offset-4 disabled:opacity-50"
          disabled={busy || disabled}
          onClick={() => {
            setOpen(value => !value);
            if (!snapshot) void load();
          }}
        >
          核对照片与转写
        </button>
        {snapshot ? (
          <button
            type="button"
            className="min-h-11 text-sm text-accent underline underline-offset-4 disabled:opacity-50"
            disabled={busy || disabled}
            onClick={() => void load()}
          >
            重新读取当前作答版本
          </button>
        ) : null}
        {gateActive ? (
          <span role="status" className="rounded bg-warn-soft px-2 py-1 text-xs font-medium text-warn">
            有 {lowTokens.filter(token => token.critical && !token.confirmedText).length || lowTokens.length} 处低把握度符号待确认
          </span>
        ) : null}
      </div>

      {open && snapshot ? (
        <div className="space-y-3">
          {snapshot.workSource ? (
            <a
              className="inline-flex min-h-10 text-sm text-accent underline"
              href={sourceViewerHref(snapshot.workSource.id, snapshot.workSource.version, { page: snapshot.workSource.physicalPage })}
              target="_blank"
              rel="noreferrer"
            >
              查看原图 · 第{snapshot.workSource.physicalPage}页 · 版本{snapshot.workSource.version}
            </a>
          ) : null}

          {snapshot.confirmationSource ? (
            <p role="status" className="rounded bg-accent-soft px-3 py-2 text-xs leading-6 text-text">
              {confirmationSourceCopy[snapshot.confirmationSource]}
            </p>
          ) : null}

          <details>
            <summary className="min-h-10 cursor-pointer text-sm text-text-2">原提交与原识别文字（保留）</summary>
            <p className="whitespace-pre-wrap break-words text-sm text-text-2">原提交：{snapshot.originalAnswer || "（照片作答）"}</p>
            <p className="whitespace-pre-wrap break-words text-sm text-text-2">原识别：{snapshot.originalTranscription ?? "尚无图片转写"}</p>
          </details>

          {snapshot.versions.length ? (
            <ol aria-label="转写校正版历史" className="space-y-2 text-sm text-text-2">
              {snapshot.versions.map(version => (
                <li key={version.observationId}>
                  <p>校正版{version.metadata.version} · {version.metadata.correctionReason}</p>
                  <p className="whitespace-pre-wrap break-words">{version.metadata.correctedTranscription}</p>
                </li>
              ))}
            </ol>
          ) : null}

          {snapshot.canCorrect ? (
            <>
              <label className="block text-sm text-text">
                校正识别文字
                <textarea
                  rows={5}
                  maxLength={20000}
                  className="mt-1 w-full rounded border border-line bg-surface p-3"
                  value={text}
                  disabled={busy || unknown || disabled}
                  onChange={event => edit({ text: event.target.value })}
                />
              </label>

              <label className="block text-sm text-text">
                识别错误说明
                <input
                  maxLength={2000}
                  className="mt-1 min-h-11 w-full rounded border border-line bg-surface p-3"
                  value={reason}
                  disabled={busy || unknown || disabled}
                  onChange={event => edit({ reason: event.target.value })}
                />
              </label>

              {lowTokens.length > 0 ? (
                <div className="space-y-3 rounded-lg border border-warn bg-warn-soft p-3" role="region" aria-label="待确认的关键手写符号">
                  <p className="text-xs leading-6 text-text">
                    {gateActive
                      ? "检测到识别把握较低的关键手写符号；完成确认前不会直接按看清的答案扣分。请对照原图一键确认，或逐项修改符号后保存。"
                      : "以下手写符号已完成核对；如原图有其他差异，仍可继续行内调整。"}
                  </p>
                  <ul className="space-y-2" aria-label="低把握度符号列表">
                    {lowTokens.map(token => {
                      const key = tokenKey(token);
                      const currentSymbol = tokenEdits[key] ?? token.confirmedText ?? "";
                      const candidates = token.candidates?.length ? token.candidates : [token.rawText];
                      return (
                        <li key={key} className="space-y-2 rounded border border-line bg-surface p-2.5 text-xs text-text">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">
                              第{token.stepIndex}步 · 原符号「{token.rawText}」 · 把握度 {Math.round(token.confidence * 100)}%
                              {token.critical ? "（关键符号）" : ""}
                            </span>
                            {currentSymbol.trim() ? (
                              <span className="rounded bg-accent-soft px-2 py-0.5 text-text">已选：{currentSymbol.trim()}</span>
                            ) : (
                              <span className="text-warn">待确认</span>
                            )}
                          </div>
                          {token.reason ? <p className="text-text-2">{token.reason}</p> : null}
                          <div className="flex flex-wrap items-center gap-2">
                            {candidates.map(candidate => (
                              <button
                                key={candidate}
                                type="button"
                                aria-pressed={currentSymbol.trim() === candidate}
                                disabled={busy || unknown || disabled}
                                className={`min-h-10 rounded border px-2.5 text-xs disabled:opacity-50 ${
                                  currentSymbol.trim() === candidate
                                    ? "border-accent bg-accent-soft font-medium text-text"
                                    : "border-line bg-surface text-text-2"
                                }`}
                                onClick={() => editInlineToken(token, candidate)}
                              >
                                {candidate === token.rawText ? `确认「${candidate}」` : `改为「${candidate}」`}
                              </button>
                            ))}
                            <label className="inline-flex items-center gap-1.5 text-xs text-text-2">
                              <span>行内改为</span>
                              <input
                                aria-label={`修正第${token.stepIndex}步符号 ${token.rawText}`}
                                maxLength={200}
                                value={currentSymbol}
                                disabled={busy || unknown || disabled}
                                className="min-h-10 w-28 rounded border border-line bg-surface px-2 text-xs text-text"
                                onChange={event => editInlineToken(token, event.target.value)}
                              />
                            </label>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {!unknown ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="min-h-11 rounded border border-accent bg-accent-soft px-3 text-xs font-medium text-text disabled:opacity-50"
                        disabled={busy || disabled || conflict || !!storageError || !(text || snapshot.currentInterpretation?.correctedTranscription || snapshot.originalTranscription || "").trim()}
                        onClick={() => void confirmAllAsIs()}
                      >
                        一键确认识别无误
                      </button>
                      <button
                        type="button"
                        className="min-h-11 rounded border border-line bg-surface px-3 text-xs font-medium text-text disabled:opacity-50"
                        disabled={busy || disabled || conflict || !!storageError || !allCriticalTokensFilled}
                        onClick={() => void saveInlineTokenConfirmations()}
                      >
                        确认符号修改并保存
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <p className="text-xs leading-6 text-text-3">
                只校正原图识别，不补写解答。保存不会调用模型；原提交时间和帮助记录保留。重新批改需另行确认，可能产生费用。
              </p>
              {conflict ? (
                <button type="button" className="min-h-11 text-sm text-accent underline" onClick={() => void load()}>
                  重新读取当前版本并保留输入
                </button>
              ) : null}
              <button
                type="button"
                className="min-h-11 rounded border border-line px-3 text-sm text-text disabled:opacity-50"
                disabled={busy || disabled || conflict || !!storageError || (!unknown && (!text.trim() || !reason.trim()))}
                onClick={() => void submitCorrection()}
              >
                {busy ? "正在保存…" : unknown ? "确认同一次校正保存结果" : "保存校正版（不重新批改）"}
              </button>
            </>
          ) : (
            <p className="text-sm text-text-2">{snapshot.reason}</p>
          )}
        </div>
      ) : null}

      {error ? <p role="status" className="text-sm text-warn">{error}</p> : null}
      {storageError ? <p role="status" className="text-sm text-warn">{storageError}</p> : null}
    </section>
  );
}
