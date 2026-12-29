"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";
import type { OfflineEffectiveRating, OfflineFlashcardLease } from "@aistudy/domain/offline-companion-bridge";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";
import { ui } from "../design/ui";
import { openingIntlLocale, useOpeningLocale } from "../opening-copy";
import type { OfflineLeaseSyncResult } from "./offline-lease-service";
import {
  appendOfflineReviewEntry, clearOfflineLeaseBundle, hasOfflineLeaseCrossTabLock, loadOfflineLeaseBundle,
  removeSettledOutboxEntries, saveOfflineLease, setOfflineLeaseReplacementPending, withOfflineLeaseBundleLock,
  type OfflineLeaseBundle,
} from "./offline-lease-storage";

const leasePath = "/api/opening/review/offline-lease";
const inactiveLeaseCodes = new Set(["lease_expired", "lease_superseded", "lease_unavailable", "lease_revoked"]);

type StatusState =
  | null
  | { kind: "downloading" }
  | { kind: "sync_pending_first" }
  | { kind: "storage_unavailable_keep_existing" }
  | { kind: "account_changed" }
  | { kind: "pack_updated"; existing: boolean }
  | { kind: "no_due_cards" }
  | { kind: "save_failed"; existing: boolean }
  | { kind: "downloaded"; count: number }
  | { kind: "download_failed" }
  | { kind: "review_save_failed" }
  | { kind: "pack_completed" }
  | { kind: "rating_saved" }
  | { kind: "syncing" }
  | { kind: "nothing_to_sync" }
  | { kind: "sync_summary"; applied: number; duplicate: number; rejected: number; errors: number; saved: boolean }
  | { kind: "sync_failed" };

function createRequestAbortSignal(mountSignal: AbortSignal, timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const abortFromMount = () => controller.abort(mountSignal.reason);
  if (mountSignal.aborted) {
    controller.abort(mountSignal.reason);
    return { signal: controller.signal, cleanup: () => undefined };
  }
  mountSignal.addEventListener("abort", abortFromMount, { once: true });
  const timer = window.setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      mountSignal.removeEventListener("abort", abortFromMount);
    },
  };
}

export function OfflineLeaseBar({ onSynced }: { onSynced: (settledCardIds: readonly string[]) => void }) {
  const { locale, copy } = useOpeningLocale();
  const t = copy.offlineLease;
  const identity = getVerifiedSessionIdentity();
  const learnerId = identity?.id;
  const workspaceId = identity?.workspaceId;
  const [bundle, setBundle] = useState<OfflineLeaseBundle | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [locksAvailable, setLocksAvailable] = useState<boolean | null>(null);
  const [now, setNow] = useState(0);
  const [practice, setPractice] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [statusState, setStatusState] = useState<StatusState>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const mountControllerRef = useRef<AbortController | null>(null);
  const panelId = useId();
  const promptRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    mountControllerRef.current = controller;
    const refresh = () => {
      setBundle(learnerId && workspaceId ? loadOfflineLeaseBundle({ id: learnerId, workspaceId }) : null);
      setOnline(navigator.onLine);
      setLocksAvailable(hasOfflineLeaseCrossTabLock());
      setNow(Date.now());
    };
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      controller.abort();
      if (mountControllerRef.current === controller) mountControllerRef.current = null;
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [learnerId, workspaceId]);
  const scoped = bundle?.lease.learnerId === learnerId && bundle?.lease.workspaceId === workspaceId ? bundle : null;
  const lease = scoped?.lease;
  const replacementPending = Boolean(scoped?.replacementPending);
  const expiresAt = lease?.expiresAtMs;
  const pendingCount = scoped?.entries.length ?? 0;
  const expired = expiresAt !== undefined && now >= expiresAt;
  const card = scoped?.lease.cards[scoped.nextIndex];
  const cardKey = card && lease ? `${lease.leaseId}:${card.cardId}` : null;
  const writesLockedOut = locksAvailable === false;

  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  useEffect(() => {
    if (practice && cardKey) promptRef.current?.focus();
  }, [practice, cardKey]);

  async function download() {
    if (!identity || !navigator.onLine || inFlight.current || !hasOfflineLeaseCrossTabLock()) return;
    const mountSignal = mountControllerRef.current?.signal;
    if (!mountSignal || mountSignal.aborted) return;
    inFlight.current = true;
    setBusy(true);
    setStatusState({ kind: "downloading" });
    try {
      await withOfflineLeaseBundleLock(identity, async () => {
        if (mountSignal.aborted) return;
        const existing = loadOfflineLeaseBundle(identity);
        if (existing?.entries.length) {
          setBundle(existing);
          setStatusState({ kind: "sync_pending_first" });
          return;
        }
        const hadPlayableExisting = Boolean(existing && !existing.replacementPending);
        if (existing && hadPlayableExisting) {
          const paused = setOfflineLeaseReplacementPending(identity, existing.lease.leaseId, true);
          if (!paused) {
            setStatusState({ kind: "storage_unavailable_keep_existing" });
            return;
          }
          setBundle(paused);
          setPractice(false);
          setRevealed(null);
        }
        const requestAbort = createRequestAbortSignal(mountSignal, 15_000);
        let response: Response;
        let data: { lease: OfflineFlashcardLease | null; issuedCount: number } | null = null;
        try {
          response = await fetch(leasePath, {
            method: "POST",
            cache: "no-store",
            signal: requestAbort.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ learnerId: identity.id, workspaceId: identity.workspaceId }),
          });
          if (response.ok) {
            data = (await response.json()) as { lease: OfflineFlashcardLease | null; issuedCount: number };
          }
        } finally {
          requestAbort.cleanup();
        }
        if (mountSignal.aborted) return;
        if (response.status === 403) {
          if (existing && hadPlayableExisting) {
            const restored = setOfflineLeaseReplacementPending(identity, existing.lease.leaseId, false);
            if (restored) setBundle(restored);
          }
          setStatusState({ kind: "account_changed" });
          return;
        }
        if (response.status === 409) {
          setBundle(loadOfflineLeaseBundle(identity));
          setPractice(false);
          setRevealed(null);
          setStatusState({ kind: "pack_updated", existing: Boolean(existing) });
          return;
        }
        if (!response.ok || !data) throw new Error("Download failed");
        if (!data.lease && data.issuedCount === 0) {
          if (existing && hadPlayableExisting) {
            const restored = setOfflineLeaseReplacementPending(identity, existing.lease.leaseId, false);
            if (restored) setBundle(restored);
          }
          setStatusState({ kind: "no_due_cards" });
          return;
        }
        const saved = data.lease && saveOfflineLease(identity, data.lease);
        if (!saved) {
          setBundle(loadOfflineLeaseBundle(identity));
          setPractice(false);
          setRevealed(null);
          setStatusState({ kind: "save_failed", existing: Boolean(existing) });
          return;
        }
        setBundle(saved);
        setNow(Date.now());
        setPractice(false);
        setRevealed(null);
        setStatusState({ kind: "downloaded", count: saved.lease.cards.length });
      }, { signal: mountSignal });
    } catch {
      if (!mountSignal.aborted) {
        setBundle(loadOfflineLeaseBundle(identity));
        setStatusState({ kind: "download_failed" });
      }
    } finally {
      inFlight.current = false;
      if (!mountSignal.aborted) setBusy(false);
    }
  }

  async function rate(rating: OfflineEffectiveRating) {
    if (!identity || !lease || !card || replacementPending || revealed !== cardKey || inFlight.current || !hasOfflineLeaseCrossTabLock()) return;
    const mountSignal = mountControllerRef.current?.signal;
    if (!mountSignal || mountSignal.aborted) return;
    inFlight.current = true;
    try {
      await withOfflineLeaseBundleLock(identity, () => {
        if (mountSignal.aborted) return;
        const reviewedAtMs = Date.now();
        setNow(reviewedAtMs);
        if (reviewedAtMs >= lease.expiresAtMs) return;
        const saved = appendOfflineReviewEntry(identity, lease.leaseId, card.cardId, rating, reviewedAtMs);
        if (!saved) {
          setBundle(loadOfflineLeaseBundle(identity));
          setStatusState({ kind: "review_save_failed" });
          return;
        }
        setBundle(saved);
        setRevealed(null);
        setStatusState(saved.nextIndex === lease.cards.length ? { kind: "pack_completed" } : { kind: "rating_saved" });
      }, { signal: mountSignal });
    } catch {
      if (!mountSignal.aborted) setStatusState({ kind: "review_save_failed" });
    } finally {
      inFlight.current = false;
    }
  }

  async function sync() {
    if (!identity || !navigator.onLine || inFlight.current || !hasOfflineLeaseCrossTabLock()) return;
    const mountSignal = mountControllerRef.current?.signal;
    if (!mountSignal || mountSignal.aborted) return;
    inFlight.current = true;
    setBusy(true);
    setStatusState({ kind: "syncing" });
    try {
      await withOfflineLeaseBundleLock(identity, async () => {
        if (mountSignal.aborted) return;
        const pending = loadOfflineLeaseBundle(identity);
        if (!pending?.entries.length) {
          setBundle(pending);
          setStatusState({ kind: "nothing_to_sync" });
          return;
        }
        const { leaseId, learnerId: scopedLearnerId, workspaceId: scopedWorkspaceId } = pending.lease;
        const requestAbort = createRequestAbortSignal(mountSignal, 15_000);
        let result: OfflineLeaseSyncResult;
        try {
          const response = await fetch(`${leasePath}/reconcile`, {
            method: "POST",
            cache: "no-store",
            signal: requestAbort.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lease: { leaseId, learnerId: scopedLearnerId, workspaceId: scopedWorkspaceId }, entries: pending.entries }),
          });
          if (!response.ok) throw new Error("Sync failed");
          result = (await response.json()) as OfflineLeaseSyncResult;
        } finally {
          requestAbort.cleanup();
        }
        if (mountSignal.aborted) return;
        const entryKey = ({ seq, cardId }: { seq: number; cardId: string }) => `${seq}:${cardId}`;
        const finished = new Set([...result.settled, ...result.duplicate, ...result.rejected].map(entryKey));
        for (const error of result.errors) finished.delete(entryKey(error));
        const toRemove = pending.entries.filter(entry => finished.has(entryKey(entry))).map(({ seq }) => seq);
        const saved = removeSettledOutboxEntries(identity, leaseId, toRemove);
        if (saved) setBundle(saved);
        if (saved?.lease.leaseId === leaseId && !saved.entries.length && result.rejected.some(entry => inactiveLeaseCodes.has(entry.code))
          && clearOfflineLeaseBundle(identity)) {
          setBundle(null);
          setPractice(false);
          setRevealed(null);
        }
        if (result.appliedCount || result.duplicate.length) {
          const settledCardIds = [...new Set(result.settled.map(entry => entry.cardId))];
          onSynced(settledCardIds);
        }
        setStatusState({
          kind: "sync_summary",
          applied: result.appliedCount,
          duplicate: result.duplicate.length,
          rejected: result.rejected.length,
          errors: result.errors.length,
          saved: Boolean(saved),
        });
      }, { signal: mountSignal });
    } catch {
      if (!mountSignal.aborted) setStatusState({ kind: "sync_failed" });
    } finally {
      inFlight.current = false;
      if (!mountSignal.aborted) setBusy(false);
    }
  }

  if (!identity) return null;
  const NetworkIcon = online ? Wifi : WifiOff;
  const status =
    statusState === null
      ? ""
      : statusState.kind === "downloading"
        ? t.downloading
        : statusState.kind === "sync_pending_first"
          ? t.syncPendingFirst
          : statusState.kind === "storage_unavailable_keep_existing"
            ? t.storageUnavailableKeepExisting
            : statusState.kind === "account_changed"
              ? t.accountChanged
              : statusState.kind === "pack_updated"
                ? (statusState.existing ? t.packUpdatedExisting : t.packUpdatedNew)
                : statusState.kind === "no_due_cards"
                  ? t.noDueCards
                  : statusState.kind === "save_failed"
                    ? (statusState.existing ? t.saveFailedExisting : t.saveFailedNew)
                    : statusState.kind === "downloaded"
                      ? t.downloadedCount(statusState.count)
                      : statusState.kind === "download_failed"
                        ? t.downloadFailed
                        : statusState.kind === "review_save_failed"
                          ? t.reviewSaveFailed
                          : statusState.kind === "pack_completed"
                            ? t.packCompleted
                            : statusState.kind === "rating_saved"
                              ? t.ratingSaved
                              : statusState.kind === "syncing"
                                ? t.syncing
                                : statusState.kind === "nothing_to_sync"
                                  ? t.nothingToSync
                                  : statusState.kind === "sync_summary"
                                    ? t.syncSummary(statusState.applied, statusState.duplicate, statusState.rejected, statusState.errors, statusState.saved)
                                    : t.syncFailed;
  const displayStatus = writesLockedOut ? t.locksUnavailable : status;
  const formattedExpiry = lease ? new Date(lease.expiresAtMs).toLocaleString(openingIntlLocale(locale)) : "";
  return <section aria-label={copy.terms.downloadForReview} className="rounded-card border border-line bg-surface px-4 py-3 [&_button]:min-h-11">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums text-text-2">
        <span className="inline-flex items-center gap-1.5"><NetworkIcon size={16} aria-hidden="true" />{online === null ? t.checkingNetwork : online ? t.online : t.offline}</span>
        <span>{replacementPending ? t.oldPackPaused : lease && !expired ? t.cardsReady(lease.cards.length) : expired ? t.packExpired : t.notDownloaded}</span>
        {lease && !expired && !replacementPending ? <time dateTime={new Date(lease.expiresAtMs).toISOString()}>{locale === "en" ? `${t.expiresSuffix} ${formattedExpiry}` : `${formattedExpiry} ${t.expiresSuffix}`}</time> : null}
        <span>{t.pendingSyncCount(pendingCount)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={ui.secondary} type="button" onClick={() => void download()} disabled={!online || busy || writesLockedOut || pendingCount > 0}>{copy.terms.downloadForReview}</button>
        <button className={ui.quiet} type="button" onClick={() => { setPractice(value => !value); setRevealed(null); }}
          aria-expanded={practice} aria-controls={panelId} disabled={busy || writesLockedOut || replacementPending || ((!card || expired) && !practice)}>{practice ? t.hideOfflineReview : t.startOfflineReview}</button>
        <button className={ui.primary} type="button" onClick={() => void sync()} disabled={!online || busy || writesLockedOut || pendingCount === 0}>{t.syncOfflineRecords}</button>
      </div>
    </div>
    <div id={panelId} hidden={!practice}>
      {practice ? <div className="mt-3 space-y-3 rounded-card border border-line bg-surface-2 p-4">
        {replacementPending ? <p className="text-sm text-text-2">{t.pausedPanelNotice}</p> : expired ? <p className="text-sm text-text-2">{t.expiredPanelNotice}</p> : card && lease && scoped ? <>
          <p className="text-xs tabular-nums text-text-2">{t.cardProgress(scoped.nextIndex + 1, lease.cards.length)}</p>
          <p ref={promptRef} tabIndex={-1} className="whitespace-pre-wrap break-words text-text">{card.prompt}</p>
          <button type="button" className={ui.secondary} disabled={busy} aria-expanded={revealed === cardKey}
            onClick={() => setRevealed(revealed === cardKey ? null : cardKey)}>{revealed === cardKey ? t.hideAnswer : t.showAnswer}</button>
          {revealed === cardKey ? <>
            <p className="whitespace-pre-wrap break-words text-text">{card.backSummary}</p>
            <div role="group" aria-label={t.ratingGroupLabel} className="flex flex-wrap gap-2">{t.ratings.map(([rating, label]) =>
              <button key={rating} type="button" className={rating === "good" ? ui.primary : ui.secondary} onClick={() => void rate(rating)} disabled={busy || writesLockedOut}>{label}</button>)}</div>
          </> : null}
        </> : <p className="text-sm text-text-2">{t.donePanelNotice}</p>}
      </div> : null}
    </div>
    <p className={displayStatus ? "mt-2 text-sm text-text-2" : "sr-only"} aria-live="polite">{displayStatus}</p>
  </section>;
}
