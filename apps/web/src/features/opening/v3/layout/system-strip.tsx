"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, WifiOff, X } from "lucide-react";
import { subscribeStorageTier, type StorageTier } from "../storage/safe-storage";

/**
 * Tracks mobile virtual keyboard height via `window.visualViewport` and writes
 * `--vvh` and `data-kb-open` to `documentElement` (zero JSX inline `style={{}}`).
 */
export function useVisualViewport() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
      const kbOpen = window.innerHeight - vv.height > 150;
      root.dataset.kbOpen = kbOpen ? "true" : "false";
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      root.style.removeProperty("--vvh");
      delete root.dataset.kbOpen;
    };
  }, []);
}

/**
 * Single System Strip (<= 40px height, v4.6 RT-05):
 * Merges offline state, Tier-3 incognito/quota memory storage degradation, and explicit shell errors
 * into ONE calm strip so 390px viewports never suffer stacked banner avalanche.
 */
export function SingleSystemStrip({
  alertMessage,
  onDismissAlert,
}: {
  alertMessage?: string;
  onDismissAlert?: () => void;
}) {
  useVisualViewport();
  const [offline, setOffline] = useState(false);
  const [storageTier, setStorageTier] = useState<StorageTier>("local");
  const [dismissedStorage, setDismissedStorage] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setOffline(navigator.onLine === false);
    }
    const onOffline = () => setOffline(true);
    const onOnline = () => {
      setOffline(false);
      setDetailOpen(false);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    const unsubscribe = subscribeStorageTier(next => setStorageTier(next));
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      unsubscribe();
    };
  }, []);

  const showStorage = storageTier === "memory" && !dismissedStorage;

  if (alertMessage) {
    return (
      <div
        data-system-strip="alert"
        role="alert"
        className="mx-3 mt-2 flex min-h-9 max-h-10 items-center justify-between gap-2 rounded-pill border border-danger/30 bg-danger-soft px-3.5 text-xs text-danger"
      >
        <span className="truncate">{alertMessage}</span>
        {onDismissAlert ? (
          <button
            type="button"
            onClick={onDismissAlert}
            aria-label="关闭提示"
            className="inline-grid size-6 shrink-0 place-items-center rounded-pill hover:bg-danger/10"
          >
            <X size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }

  if (!offline && !showStorage) return null;

  const summary =
    offline && showStorage
      ? "当前离线 · 存储受限，草稿仅留本页"
      : offline
        ? "当前离线 · 联网后请重试未完成操作"
        : "当前浏览器处于无痕模式或存储受限，关闭页面后未登录草稿不会保留";

  const detail =
    offline && showStorage
      ? "当前未联网且浏览器限制本地缓存：已输入的内容仅保留在当前页面，关闭后不会保留，恢复联网后请重试未完成的操作。"
      : offline
        ? "当前未联网，已输入的内容仍在本页。恢复连接后请重试未完成的操作。"
        : "学习进度在登录后仍会同步至云端，仅本机临时草稿与录音分片在关闭页面后不会保留。";

  return (
    <div data-system-strip={offline ? "offline" : "storage"} role="status" className="mx-3 mt-2">
      <div className="flex min-h-9 max-h-10 items-center justify-between gap-2 rounded-pill border border-warn/35 bg-warn-soft px-3.5 text-xs text-warn">
        <button
          type="button"
          onClick={() => setDetailOpen(open => !open)}
          aria-expanded={detailOpen}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {offline ? (
            <WifiOff size={13} aria-hidden="true" className="shrink-0" />
          ) : (
            <AlertTriangle size={13} aria-hidden="true" className="shrink-0" />
          )}
          <span className="truncate">{summary}</span>
        </button>
        {showStorage && !offline ? (
          <button
            type="button"
            onClick={() => setDismissedStorage(true)}
            aria-label="知道了，关闭存储提示"
            className="shrink-0 rounded-pill px-2 py-0.5 text-[11px] font-medium hover:bg-warn/15"
          >
            我知道了
          </button>
        ) : null}
      </div>
      {detailOpen ? (
        <p className="mt-1.5 rounded-ctl border border-line bg-surface px-3.5 py-2 text-xs leading-5 text-text-2">
          {detail}
        </p>
      ) : null}
    </div>
  );
}
