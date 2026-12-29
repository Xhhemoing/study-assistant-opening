"use client";

import { useEffect, useState } from "react";
import { TransitionLink } from "../v3/motion/view-transition";
import { postCohortEvent } from "../public-try/handoff-client";

export type ClimaxGateState = Readonly<{
  open: boolean;
  reason: "AUTH_REQUIRED" | "CLIMAX_PAYWALL" | "FIREWALL_CAP";
  message: string;
  trialUsed?: number;
  trialLimit?: number;
  shareBonusClaimed?: boolean;
  checkoutUrl?: string | null;
  contactWechat?: string | null;
}>;

export function SprintPassClimaxModal({
  gate,
  shareText,
  onClose,
  onUnlocked,
}: {
  gate: ClimaxGateState | null;
  shareText: string;
  onClose: () => void;
  onUnlocked: (notice: string) => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!gate?.open || gate.reason !== "CLIMAX_PAYWALL" || gate.trialUsed !== 3) return;
    const frame = requestAnimationFrame(() => { void postCohortEvent({ kind: "paywall" }); });
    return () => cancelAnimationFrame(frame);
  }, [gate?.open, gate?.reason, gate?.trialUsed]);

  useEffect(() => {
    if (!gate?.open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gate?.open, onClose]);

  if (!gate?.open) return null;

  async function handleRedeemCode() {
    const trimmed = code.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/opening/pass-redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activationCode: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as {
        expiresAt?: string | null;
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(data?.error?.message ?? "冲刺卡密激活未成功，请核对后重试。");
        return;
      }
      const until = data?.expiresAt ? new Date(data.expiresAt).toLocaleDateString("zh-CN") : "限期内";
      setCode("");
      onUnlocked(`冲刺卡密已激活（有效期至 ${until}），刚才的草稿照片已保留，正在继续盲认排错。`);
    } catch {
      setError("网络暂时异常，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  async function handleShareUnlock() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      void navigator.clipboard?.writeText(shareText).catch(() => undefined);
      const res = await fetch("/api/opening/pass-redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim_share_bonus" }),
      });
      if (!res.ok) {
        setError("分享续额领取未成功，请稍后重试。");
        return;
      }
      onUnlocked("已复制反差排雷战报并为你额外解锁 3 次免费手写草稿盲认，正在继续识别。");
    } catch {
      setError("网络暂时异常，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="climax-pass-modal-title"
      data-testid="sprint-pass-climax-modal"
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      <button type="button" aria-label="关闭冲刺卡窗口" onClick={onClose} className="fixed inset-0 border-0 bg-ink/35" />
      <div className="studio-v11-float relative z-10 w-full max-w-lg space-y-4 rounded-panel border border-line-strong bg-surface p-5 shadow-card sm:p-6">
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <h2 id="climax-pass-modal-title" className="font-serif text-title font-semibold text-text">
              {gate.reason === "AUTH_REQUIRED" ? "解锁本人手写草稿无答案盲认" : "解锁考前冲刺无限手写排错"}
            </h2>
            <p className="mt-1 text-ui leading-relaxed text-text-2">{gate.message}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 rounded-pill px-3 text-cap text-text-2 hover:bg-surface-2 hover:text-text"
          >
            先用打字分步
          </button>
        </div>

        {gate.reason === "AUTH_REQUIRED" ? (
          <div className="space-y-3">
            <TransitionLink
              href="/register"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-ctl bg-ink px-4 py-2.5 text-ui font-medium text-on-ink hover:opacity-90"
            >
              凭体验码 / 冲刺卡密一键注册开户（立享 3 次手写精批）
            </TransitionLink>
            <p className="text-center text-cap text-text-2">
              已有账号？{" "}
              <TransitionLink href="/login" className="font-medium text-studio-pine underline underline-offset-2">
                直接登录继续刚才的草稿
              </TransitionLink>
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {gate.checkoutUrl ? (
              <a
                href={gate.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="climax-primary-checkout"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-ctl bg-ink px-4 py-2.5 text-ui font-medium text-on-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                获取 21 天期末排错冲刺卡（买断零自动续费 · 付款自动发卡）→
              </a>
            ) : null}
            <div className="space-y-2 rounded-ctl border border-line bg-surface-2 p-3.5">
              <label htmlFor="climax-pass-input" className="block text-cap font-medium text-text">
                已有买断冲刺卡密？粘贴激活（ASP1. 开头，激活后草稿原地保留）：
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="climax-pass-input"
                  type="text"
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  placeholder="ASP1...."
                  autoComplete="off"
                  maxLength={512}
                  className="min-h-10 min-w-[12rem] flex-1 rounded-ctl border border-line-strong bg-surface px-3 py-2 font-mono text-cap text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
                <button
                  type="button"
                  disabled={busy || !code.trim()}
                  onClick={() => void handleRedeemCode()}
                  className="min-h-10 rounded-ctl bg-studio-pine px-4 py-2 text-cap font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {busy ? "正在激活…" : "立即激活"}
                </button>
              </div>
            </div>

            {!gate.shareBonusClaimed && gate.reason === "CLIMAX_PAYWALL" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleShareUnlock()}
                className="min-h-10 w-full rounded-ctl border border-line-strong bg-surface px-4 py-2 text-cap font-medium text-text hover:bg-surface-2"
              >
                复制我的反差排雷战报发给研友 · 免费再领 3 次手写盲认
              </button>
            ) : null}
          </div>
        )}

        {error ? (
          <p role="alert" className="text-cap text-danger">
            {error}
          </p>
        ) : null}

        <p className="border-t border-line pt-2.5 text-micro leading-relaxed text-text-3">
          承诺：买断制绝不自动扣费；开通 3 天内如发现规则判题有数学错误，凭截图全额退还。
          {gate.contactWechat ? ` 领体验码或问题反馈微信：${gate.contactWechat}` : ""}
        </p>
      </div>
    </div>
  );
}
