"use client";

import { CheckCircle2, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TryChallenge, TryLocale } from "./challenges";
import { redeemStoredTryHandoff, type TryHandoffRedeemResult } from "./handoff-client";

type RedeemStatus = "idle" | TryHandoffRedeemResult;

const noticeCopy = {
  zh: {
    saved: "这次推导盲区已记入你的个人错因记忆，后续学习会自动避开重复踩坑。",
    expired: "本次体验记录已过期，进入学习空间后仍可随时练习同类题目。",
    failed: "暂时未能同步这条错因记录，你可以刷新重试或直接进入学习空间。",
  },
  en: {
    saved: "Saved this blind spot to your personal misconception memory for follow-up practice.",
    expired: "This trial handoff expired, but you can still practice sibling questions inside your study space.",
    failed: "Could not save this blind spot right now. Refresh to retry or enter your study space.",
  },
} as const;

export function TryContinuationRedeem({
  challenge,
  step,
  locale,
}: {
  challenge: TryChallenge["id"];
  step: number;
  locale: TryLocale;
}) {
  const [status, setStatus] = useState<RedeemStatus>("idle");
  const startedRef = useRef<{ key: string; promise: Promise<TryHandoffRedeemResult> } | null>(null);
  const key = `${challenge}:${step}`;

  useEffect(() => {
    let active = true;
    if (startedRef.current?.key !== key) {
      startedRef.current = {
        key,
        promise: redeemStoredTryHandoff({ challenge, step }),
      };
    }
    void startedRef.current.promise.then(result => {
      if (active) setStatus(result);
    });
    return () => {
      active = false;
    };
  }, [challenge, step, key]);

  if (status === "idle" || status === "none") return null;

  const isSaved = status === "saved" || status === "already_saved";
  const copy = noticeCopy[locale];
  const message = isSaved ? copy.saved : status === "expired" ? copy.expired : copy.failed;

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        isSaved
          ? "mt-4 flex items-start gap-2.5 rounded-md border border-line bg-surface px-4 py-3 text-ui text-text"
          : "mt-4 flex items-start gap-2.5 rounded-md border border-line bg-surface-2 px-4 py-3 text-ui text-text-2"
      }
    >
      {isSaved ? (
        <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
      ) : (
        <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-text-2" />
      )}
      <p>{message}</p>
    </div>
  );
}
