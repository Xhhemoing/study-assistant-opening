"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { OpeningApiError, requestOpeningJson, type OpeningApi } from "../client/api";
import { suggestionsLink } from "./conversation-links";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { secondaryButtonClass, selectClass, textareaClass, ui } from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { DEFAULT_OPENING_LOCALE, getOpeningCopy, openingIntlLocale, useOpeningLocale, type OpeningCopy, type OpeningLocale } from "../opening-copy";

type BitemporalDisposition = "disputed" | "clarified" | "resolved_self_report";

type CorrectableMisconceptionEdge = {
  edgeId: string;
  revisionId: string;
  conceptKey: string;
  misconceptionCode: string;
  summary: string;
  status: "candidate" | "verified" | "learner_reported";
  learnerDisposition: BitemporalDisposition | null;
};

const UNCERTAIN_CORRECTION_STATUSES = new Set([408, 502, 503, 504]);

type CorrectionNoticeState = null | { kind: "submitted" };

type CorrectionErrorState =
  | null
  | { kind: "missing_selection" }
  | { kind: "uncertain_status" }
  | { kind: "uncertain_network" }
  | { kind: "api_not_found" }
  | { kind: "api_bad_request" }
  | { kind: "api_forbidden" }
  | { kind: "api_custom"; message: string };

function classifyCorrectionApiError(error: OpeningApiError, t: OpeningCopy["memoryPanel"]): Exclude<CorrectionErrorState, null> {
  if (error.status === 404) return { kind: "api_not_found" };
  if (error.status === 400) return { kind: "api_bad_request" };
  if (error.status === 401 || error.status === 403) return { kind: "api_forbidden" };
  return { kind: "api_custom", message: userFacingMessage(error, t.errorFallback) };
}

function formatCorrectionError(state: CorrectionErrorState, t: OpeningCopy["memoryPanel"]): string {
  if (!state) return "";
  switch (state.kind) {
    case "missing_selection": return t.missingSelectionError;
    case "uncertain_status": return t.uncertainStatusError;
    case "uncertain_network": return t.uncertainNetworkError;
    case "api_not_found": return t.errorNotFound;
    case "api_bad_request": return t.errorBadRequest;
    case "api_forbidden": return t.errorForbidden;
    case "api_custom": return state.message;
  }
}

function parseCorrectableEdges(body: unknown, invalidFormatMessage: string): CorrectableMisconceptionEdge[] {
  const items = body && typeof body === "object" && "items" in body ? (body as { items?: unknown }).items : null;
  if (!Array.isArray(items)) throw new Error(invalidFormatMessage);
  return items as CorrectableMisconceptionEdge[];
}

export function memorySourceSummary(sourceTurnIds: string[], sourceIds?: string[], locale: OpeningLocale = DEFAULT_OPENING_LOCALE): string {
  return getOpeningCopy(locale).memoryPanel.sourceSummary(sourceTurnIds.length, sourceIds?.length);
}

export function formatMemoryTime(value: string, locale: OpeningLocale = DEFAULT_OPENING_LOCALE): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(openingIntlLocale(locale), { dateStyle: "medium", timeStyle: "short" });
}

export function MemoryPanel({ api, conversationId }: { api: OpeningApi; conversationId?: string | null }) {
  const { locale, copy } = useOpeningLocale();
  const t = copy.memoryPanel;
  const copyRef = useRef(t);
  copyRef.current = t;
  const [memories, setMemories] = useState<Awaited<ReturnType<OpeningApi["listMemory"]>>["items"]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [misconceptions, setMisconceptions] = useState<CorrectableMisconceptionEdge[]>([]);
  const [misconceptionsLoading, setMisconceptionsLoading] = useState(false);
  const [misconceptionsError, setMisconceptionsError] = useState("");
  const [edgeId, setEdgeId] = useState("");
  const [disposition, setDisposition] = useState<BitemporalDisposition>("disputed");
  const [summary, setSummary] = useState("");
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionErrorState, setCorrectionErrorState] = useState<CorrectionErrorState>(null);
  const [correctionUncertain, setCorrectionUncertain] = useState(false);
  const [correctionNoticeState, setCorrectionNoticeState] = useState<CorrectionNoticeState>(null);

  const requestId = useRef(0);
  const misconceptionRequestId = useRef(0);
  const hasLoadedMisconceptions = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const memoryState = await api.listMemory();
    if (request !== requestId.current) return;
    setMemories(memoryState.items.filter((item) => item.status === "active" && item.kind !== "candidate"));
  }, [api]);

  const loadMisconceptions = useCallback(async (): Promise<boolean> => {
    const request = ++misconceptionRequestId.current;
    setMisconceptionsLoading(true);
    setMisconceptionsError("");
    try {
      const body = await requestOpeningJson("/api/opening/memory/bitemporal-correction", { method: "GET", cache: "no-store" });
      if (request !== misconceptionRequestId.current) return false;
      const items = parseCorrectableEdges(body, copyRef.current.invalidEdgesFormat);
      const isInitialLoad = !hasLoadedMisconceptions.current;
      hasLoadedMisconceptions.current = true;
      setMisconceptions(items);
      setEdgeId((current) => {
        if (isInitialLoad) return items[0]?.edgeId ?? "";
        return items.some((item) => item.edgeId === current) ? current : "";
      });
      return true;
    } catch (error) {
      if (request !== misconceptionRequestId.current) return false;
      setMisconceptionsError(userFacingMessage(error, copyRef.current.loadMisconceptionsError));
      return false;
    } finally {
      if (request === misconceptionRequestId.current) setMisconceptionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!correctionOpen) return;
    void loadMisconceptions();
  }, [correctionOpen, loadMisconceptions]);

  useEffect(() => {
    let active = true;
    void refresh()
      .catch((error) => { if (active) setMessage(userFacingMessage(error, copyRef.current.loadMemoryError)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  async function removeMemory(memory: (typeof memories)[number]) {
    if (!window.confirm(t.confirmDeleteMemory)) return;
    const deleteSourceText = window.confirm(t.confirmDeleteSourceText);
    setBusyId(memory.id);
    setMessage("");
    try {
      await api.decideMemory({
        id: memory.id,
        expectedVersion: memory.version,
        action: "delete",
        deleteSourceText,
        clientKey: `memory-delete-${memory.id}-${memory.version}-${deleteSourceText ? "text" : "memory"}`,
      });
      await refresh();
    } catch (error) {
      setMessage(userFacingMessage(error, copyRef.current.deleteMemoryError));
    } finally {
      setBusyId(null);
    }
  }

  async function submitBitemporalCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (correctionBusy || correctionUncertain) return;
    const trimmedSummary = summary.trim();
    if (!edgeId || !trimmedSummary) {
      setCorrectionNoticeState(null);
      setCorrectionUncertain(false);
      setCorrectionErrorState({ kind: "missing_selection" });
      return;
    }

    setCorrectionBusy(true);
    setCorrectionErrorState(null);
    setCorrectionUncertain(false);
    setCorrectionNoticeState(null);
    try {
      const body = await requestOpeningJson("/api/opening/memory/bitemporal-correction", {
        method: "POST",
        body: JSON.stringify({
          edgeId,
          disposition,
          summary: trimmedSummary,
        }),
      });
      const status = body && typeof body === "object" && "status" in body ? (body as { status?: unknown }).status : null;
      if (status !== "learner_reported") {
        setCorrectionUncertain(true);
        setCorrectionErrorState({ kind: "uncertain_status" });
        return;
      }

      setSummary("");
      setCorrectionNoticeState({ kind: "submitted" });
      await loadMisconceptions();
    } catch (error) {
      if (error instanceof OpeningApiError && !UNCERTAIN_CORRECTION_STATUSES.has(error.status)) {
        setCorrectionErrorState(classifyCorrectionApiError(error, copyRef.current));
      } else {
        setCorrectionUncertain(true);
        setCorrectionErrorState({ kind: "uncertain_network" });
      }
    } finally {
      setCorrectionBusy(false);
    }
  }

  const selectedEdge = misconceptions.find((item) => item.edgeId === edgeId) ?? null;
  const correctionError = formatCorrectionError(correctionErrorState, t);
  const correctionNotice = correctionNoticeState?.kind === "submitted" ? t.correctionSuccessNotice : "";

  return (
    <section className="space-y-3 pt-3" aria-label={t.sectionTitle}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-text">{t.sectionTitle}</h2>
        <span className="text-xs text-text-2">{t.sectionHint}</span>
      </div>
      {message ? <div className="space-y-2"><p className="text-xs leading-5 text-danger" role="alert">{message}</p><button type="button" className={secondaryButtonClass} disabled={loading || Boolean(busyId)} onClick={() => { setLoading(true); setMessage(""); void refresh().catch((error) => setMessage(userFacingMessage(error, copyRef.current.loadMemoryError))).finally(() => setLoading(false)); }}>{t.reloadMemories}</button></div> : null}
      {loading ? <p role="status" className="text-xs text-text-2">{t.loadingMemories}</p> : !message && !memories.length ? <p className="text-xs leading-5 text-text-2">{t.noMemories}</p> : null}
      {memories.length > 0 ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs font-medium text-text-2">{t.confirmedMemories}</p>
          {memories.map((memory) => (
            <div key={memory.id} className="border-b border-line py-3">
              <p className="text-sm text-text">{memory.text}</p>
              <p className="mt-1 break-all text-xs text-text-2">{memory.kind === "temporary" ? t.temporaryMemory : t.confirmedMemory} · {memorySourceSummary(memory.sourceTurnIds, undefined, locale)} · {t.createdAtPrefix} <time dateTime={memory.createdAt}>{formatMemoryTime(memory.createdAt, locale)}</time></p>
              <button type="button" disabled={busyId === memory.id} onClick={() => void removeMemory(memory)} className={`${secondaryButtonClass} mt-2 text-danger`}>{t.deleteMemory}</button>
            </div>
          ))}
          <p className="text-xs text-text-2">{t.deleteMemoryNote}</p>
        </div>
      ) : null}
      <div className="rounded-xl border border-line bg-surface">
        <button
          type="button"
          aria-expanded={correctionOpen}
          onClick={() => setCorrectionOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-text hover:bg-surface-2"
        >
          <span>{copy.terms.correctRecord}</span>
          {correctionOpen ? (
            <ChevronDown size={14} aria-hidden="true" className="text-text-3" />
          ) : (
            <ChevronRight size={14} aria-hidden="true" className="text-text-3" />
          )}
        </button>

        {correctionOpen ? (
          <form
            aria-label={t.correctionFormLabel}
            onSubmit={(event) => void submitBitemporalCorrection(event)}
            className="space-y-2.5 border-t border-line px-3.5 py-3"
          >
            {misconceptionsLoading && misconceptions.length === 0 ? (
              <p role="status" className="text-xs text-text-2">{t.loadingCorrections}</p>
            ) : misconceptionsError && misconceptions.length === 0 ? (
              <div className="space-y-2">
                <p role="alert" className="text-xs leading-5 text-danger">{misconceptionsError}</p>
                <button type="button" className={secondaryButtonClass} disabled={correctionBusy} onClick={() => void loadMisconceptions()}>
                  {t.reloadCurrentRecords}
                </button>
              </div>
            ) : misconceptions.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs leading-5 text-text-2">{t.noCorrectableRecords}</p>
                <button type="button" className={secondaryButtonClass} disabled={correctionBusy} onClick={() => void loadMisconceptions()}>
                  {t.reloadCurrentRecords}
                </button>
              </div>
            ) : (
              <>
                <label className="block space-y-1 text-xs text-text-2">
                  <span>{t.selectRecordLabel}</span>
                  <select
                    aria-label={t.selectRecordLabel}
                    value={edgeId}
                    disabled={correctionBusy}
                    onChange={(event) => setEdgeId(event.target.value)}
                    className={`${selectClass} text-xs`}
                  >
                    {!edgeId ? <option value="">{t.selectRecordPlaceholder}</option> : null}
                    {misconceptions.map((item) => (
                      <option key={item.edgeId} value={item.edgeId}>
                        {t.edgeStatus[item.status]}
                        {item.learnerDisposition ? (locale === "en" ? ` (${t.dispositionShort[item.learnerDisposition]})` : `（${t.dispositionShort[item.learnerDisposition]}）`) : ""} · {item.conceptKey} · {item.summary}
                      </option>
                    ))}
                  </select>
                </label>

                {selectedEdge ? (
                  <p data-persisted-misconception-state className="rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs leading-5 text-text-2">
                    {t.persistedStatePrefix}{t.edgeStatus[selectedEdge.status]}
                    {selectedEdge.learnerDisposition ? `${t.persistedDispositionPrefix}${t.dispositionShort[selectedEdge.learnerDisposition]}` : t.persistedNoDisposition}
                  </p>
                ) : null}

                <label className="block space-y-1 text-xs text-text-2">
                  <span>{t.correctionTypeLabel}</span>
                  <select
                    aria-label={t.correctionTypeLabel}
                    value={disposition}
                    disabled={correctionBusy}
                    onChange={(event) => setDisposition(event.target.value as BitemporalDisposition)}
                    className={`${selectClass} text-xs`}
                  >
                    {t.dispositions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1 text-xs text-text-2">
                  <span>{t.correctionNoteLabel}</span>
                  <textarea
                    aria-label={t.correctionNoteLabel}
                    rows={3}
                    maxLength={4096}
                    value={summary}
                    disabled={correctionBusy}
                    onChange={(event) => setSummary(event.target.value)}
                    placeholder={t.correctionNotePlaceholder}
                    className={`${textareaClass} min-h-20 text-xs leading-5`}
                  />
                </label>

                {misconceptionsError ? (
                  <p role="alert" className="text-xs leading-5 text-danger">
                    {misconceptionsError}
                  </p>
                ) : null}

                {correctionError ? (
                  <p role="alert" className="text-xs leading-5 text-danger">
                    {correctionError}
                  </p>
                ) : null}

                {correctionNotice ? (
                  <p role="status" className="text-xs leading-5 text-text-2">
                    {correctionNotice}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" disabled={correctionBusy || correctionUncertain || !edgeId} className={ui.primary}>
                    {correctionBusy ? t.submittingCorrection : t.submitCorrection}
                  </button>
                  {correctionUncertain ? (
                    <button
                      type="button"
                      disabled={correctionBusy || misconceptionsLoading}
                      onClick={() => {
                        void loadMisconceptions().then((ok) => {
                          if (ok) {
                            setCorrectionUncertain(false);
                            setCorrectionErrorState(null);
                          }
                        });
                      }}
                      className={secondaryButtonClass}
                    >
                      {t.reloadCurrentRecords}
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </form>
        ) : null}
      </div>
      <Link {...suggestionsLink(conversationId)} className={`${secondaryButtonClass} w-full`}>{t.openSuggestionsInbox}</Link>
    </section>
  );
}
