"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";
import type { OfflineEffectiveRating, OfflineFlashcardLease } from "@aistudy/domain/offline-companion-bridge";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";
import { ui } from "../design/ui";
import type { OfflineLeaseSyncResult } from "./offline-lease-service";
import {
  appendOfflineReviewEntry, clearOfflineLeaseBundle, hasOfflineLeaseCrossTabLock, loadOfflineLeaseBundle,
  removeSettledOutboxEntries, saveOfflineLease, setOfflineLeaseReplacementPending, withOfflineLeaseBundleLock,
  type OfflineLeaseBundle,
} from "./offline-lease-storage";

const leasePath = "/api/opening/review/offline-lease";
const ratings = [["again", "重来"], ["hard", "困难"], ["good", "良好"]] as const;
const inactiveLeaseCodes = new Set(["lease_expired", "lease_superseded", "lease_unavailable", "lease_revoked"]);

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
  const identity = getVerifiedSessionIdentity();
  const learnerId = identity?.id;
  const workspaceId = identity?.workspaceId;
  const [bundle, setBundle] = useState<OfflineLeaseBundle | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [locksAvailable, setLocksAvailable] = useState<boolean | null>(null);
  const [now, setNow] = useState(0);
  const [practice, setPractice] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [status, setStatus] = useState("");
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
    setStatus("正在下载离线卡包…");
    try {
      await withOfflineLeaseBundleLock(identity, async () => {
        if (mountSignal.aborted) return;
        const existing = loadOfflineLeaseBundle(identity);
        if (existing?.entries.length) {
          setBundle(existing);
          setStatus("请先同步待提交的离线记录。");
          return;
        }
        const hadPlayableExisting = Boolean(existing && !existing.replacementPending);
        if (existing && hadPlayableExisting) {
          const paused = setOfflineLeaseReplacementPending(identity, existing.lease.leaseId, true);
          if (!paused) {
            setStatus("本地存储不可用，未替换现有卡包。");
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
          setStatus("当前页面账户已变更，请刷新后再下载离线卡包。");
          return;
        }
        if (response.status === 409) {
          setBundle(loadOfflineLeaseBundle(identity));
          setPractice(false);
          setRevealed(null);
          setStatus(existing ? "离线卡包已更新，旧卡包已暂停练习，请重新下载。" : "离线卡包已更新，请重试下载。");
          return;
        }
        if (!response.ok || !data) throw new Error("Download failed");
        if (!data.lease && data.issuedCount === 0) {
          if (existing && hadPlayableExisting) {
            const restored = setOfflineLeaseReplacementPending(identity, existing.lease.leaseId, false);
            if (restored) setBundle(restored);
          }
          setStatus("目前没有可下载的到期概念卡。");
          return;
        }
        const saved = data.lease && saveOfflineLease(identity, data.lease);
        if (!saved) {
          setBundle(loadOfflineLeaseBundle(identity));
          setPractice(false);
          setRevealed(null);
          setStatus(existing ? "新卡包未能保存，旧卡包已暂停练习，请清理浏览器存储后重新下载。" : "卡包未能保存，请检查浏览器存储后重试。");
          return;
        }
        setBundle(saved);
        setNow(Date.now());
        setPractice(false);
        setRevealed(null);
        setStatus(`已下载 ${saved.lease.cards.length} 张概念卡。`);
      }, { signal: mountSignal });
    } catch {
      if (!mountSignal.aborted) {
        setBundle(loadOfflineLeaseBundle(identity));
        setStatus("下载离线卡包失败，请重试。");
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
          setStatus("复习记录未保存，请检查浏览器存储后重试。");
          return;
        }
        setBundle(saved);
        setRevealed(null);
        setStatus(saved.nextIndex === lease.cards.length ? "离线卡包已刷完。联网后可同步记录。" : "已保存离线评分。");
      }, { signal: mountSignal });
    } catch {
      if (!mountSignal.aborted) setStatus("复习记录未保存，请检查浏览器存储后重试。");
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
    setStatus("正在同步离线记录…");
    try {
      await withOfflineLeaseBundleLock(identity, async () => {
        if (mountSignal.aborted) return;
        const pending = loadOfflineLeaseBundle(identity);
        if (!pending?.entries.length) {
          setBundle(pending);
          setStatus("没有待同步的离线记录。");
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
          const syncedCardIds = [...new Set([...result.settled, ...result.duplicate].map(entry => entry.cardId))];
          onSynced(syncedCardIds);
        }
        setStatus(`已同步 ${result.appliedCount} 条，${result.duplicate.length} 条已处理，${result.rejected.length} 条无法同步，${result.errors.length} 条待重试。${saved ? "" : "本地记录未能更新。"}`);
      }, { signal: mountSignal });
    } catch {
      if (!mountSignal.aborted) setStatus("同步失败，离线记录仍在本机，请重试。");
    } finally {
      inFlight.current = false;
      if (!mountSignal.aborted) setBusy(false);
    }
  }

  if (!identity) return null;
  const NetworkIcon = online ? Wifi : WifiOff;
  const displayStatus = writesLockedOut ? "当前浏览器不支持多标签安全锁，已暂停离线卡包下载与同步。" : status;
  return <section aria-label="离线卡片" className="rounded-card border border-line bg-surface px-4 py-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums text-text-2">
        <span className="inline-flex items-center gap-1.5"><NetworkIcon size={16} aria-hidden="true" />{online === null ? "正在检查网络" : online ? "在线" : "离线"}</span>
        <span>{replacementPending ? "旧卡包已暂停练习，请重新下载" : lease && !expired ? `${lease.cards.length} 张离线卡` : expired ? "卡包已到期" : "尚未下载卡包"}</span>
        {lease && !expired && !replacementPending ? <time dateTime={new Date(lease.expiresAtMs).toISOString()}>{new Date(lease.expiresAtMs).toLocaleString("zh-CN")} 到期</time> : null}
        <span>{pendingCount} 条待同步</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={ui.secondary} type="button" onClick={() => void download()} disabled={!online || busy || writesLockedOut || pendingCount > 0}>下载离线卡包</button>
        <button className={ui.quiet} type="button" onClick={() => { setPractice(value => !value); setRevealed(null); }}
          aria-expanded={practice} aria-controls={panelId} disabled={busy || writesLockedOut || replacementPending || ((!card || expired) && !practice)}>{practice ? "收起离线刷卡" : "离线刷卡"}</button>
        <button className={ui.primary} type="button" onClick={() => void sync()} disabled={!online || busy || writesLockedOut || pendingCount === 0}>同步离线记录</button>
      </div>
    </div>
    <div id={panelId} hidden={!practice}>
      {practice ? <div className="mt-3 space-y-3 rounded-card border border-line bg-surface-2 p-4">
        {replacementPending ? <p className="text-sm text-text-2">旧卡包已暂停练习，请重新下载离线卡包。</p> : expired ? <p className="text-sm text-text-2">卡包已到期。联网后可处理待同步记录。</p> : card && lease && scoped ? <>
          <p className="text-xs tabular-nums text-text-2">第 {scoped.nextIndex + 1} / {lease.cards.length} 张</p>
          <p ref={promptRef} tabIndex={-1} className="whitespace-pre-wrap break-words text-text">{card.prompt}</p>
          <button type="button" className={ui.secondary} disabled={busy} aria-expanded={revealed === cardKey}
            onClick={() => setRevealed(revealed === cardKey ? null : cardKey)}>{revealed === cardKey ? "隐藏背面" : "显示背面"}</button>
          {revealed === cardKey ? <>
            <p className="whitespace-pre-wrap break-words text-text">{card.backSummary}</p>
            <div role="group" aria-label="离线评分" className="flex flex-wrap gap-2">{ratings.map(([rating, label]) =>
              <button key={rating} type="button" className={rating === "good" ? ui.primary : ui.secondary} onClick={() => void rate(rating)} disabled={busy || writesLockedOut}>{label}</button>)}</div>
          </> : null}
        </> : <p className="text-sm text-text-2">离线卡包已刷完。</p>}
      </div> : null}
    </div>
    <p className={displayStatus ? "mt-2 text-sm text-text-2" : "sr-only"} aria-live="polite">{displayStatus}</p>
  </section>;
}
