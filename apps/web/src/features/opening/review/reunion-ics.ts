export const REUNION_SNOOZE_DAYS = 7 as const;
export const REUNION_SNOOZE_MS = REUNION_SNOOZE_DAYS * 24 * 60 * 60 * 1_000;
export const CN_WECHAT_WEEKLY_CAP = 2 as const;

export type ReunionLocale = "zh" | "zh-CN" | "en";
export type ReunionChannel = "ics" | "email" | "cn_wechat_service" | "pwa_badge";

export type Build24hReunionIcsInput = {
  hollowRingCount: number;
  earliestUnlockAtIso: string;
  reviewUrl: string;
  locale: ReunionLocale;
  /** If set and still in the future relative to `nowIso`, returns `null` (7-day snooze). */
  snoozedUntilIso?: string | null;
  /** Optional timestamp of one-click pause; triggers 7-day silence automatically. */
  pausedAtIso?: string | null;
  nowIso?: string;
  /** Optional first unlocked blind variant stem preview for warm-paper reminder. */
  firstVariantPrompt?: string;
  /** Optional deterministic UID for idempotent calendar updates. */
  uid?: string;
};

export type ReunionTouchPolicyInput = {
  hollowRingCount: number;
  channel: ReunionChannel;
  nowMs: number;
  pausedAtMs?: number | null;
  snoozedUntilMs?: number | null;
  /** Timestamps (epoch ms) of CN WeChat service messages previously delivered. */
  recentWeChatSentAtMs?: readonly number[];
};

export type ReunionTouchPolicyResult = {
  allowed: boolean;
  reason: "ALLOWED" | "NO_HOLLOW_RINGS" | "SNOOZED_7D" | "WECHAT_WEEKLY_CAP_REACHED";
  nextAllowedAtIso: string | null;
  remainingWeeklyQuota: number | null;
};

/** Computes the 7-day snooze expiry timestamp after a single pause click. */
export function computeReunionSnoozeUntil(pausedAtMs: number): string {
  return new Date(pausedAtMs + REUNION_SNOOZE_MS).toISOString();
}

function formatIcsUtcTimestamp(date: Date): string {
  const yyyy = date.getUTCFullYear().toString().padStart(4, "0");
  const mm = (date.getUTCMonth() + 1).toString().padStart(2, "0");
  const dd = date.getUTCDate().toString().padStart(2, "0");
  const hh = date.getUTCHours().toString().padStart(2, "0");
  const min = date.getUTCMinutes().toString().padStart(2, "0");
  const ss = date.getUTCSeconds().toString().padStart(2, "0");
  return `${yyyy}${mm}${dd}T${hh}${min}${ss}Z`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function sanitizeReviewUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/[\r\n\t]+/g, "");
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return trimmed;
  }
  return "/opening/review";
}

function deterministicUid(unlockStamp: string, reviewUrl: string): string {
  let hash = 2166136261;
  const seed = `${unlockStamp}|${reviewUrl}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  return `vellum-reunion-${unlockStamp}-${hex}@aistudy.app`;
}

/**
 * Folds an RFC 5545 content line at <= 75 UTF-8 octets using CRLF + single space,
 * never splitting mid-character.
 */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) {
    return line;
  }

  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  const limitForFirst = 75;
  const limitForContinuation = 74; // accounts for leading space

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const limit = chunks.length === 0 ? limitForFirst : limitForContinuation;
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.join("\r\n ");
}

/**
 * Evaluates Master Bible v3.0 Ch. 8.2.2 (24h Zero-Intrusion Reunion Hook):
 * - Zero outreach when `hollowRingCount <= 0`
 * - 7-day silence after one pause click
 * - CN WeChat service-message cap `<= 2` per rolling 7 days
 */
export function evaluateReunionTouchPolicy(
  input: ReunionTouchPolicyInput,
): ReunionTouchPolicyResult {
  if (!Number.isFinite(input.hollowRingCount) || input.hollowRingCount <= 0) {
    return {
      allowed: false,
      reason: "NO_HOLLOW_RINGS",
      nextAllowedAtIso: null,
      remainingWeeklyQuota: input.channel === "cn_wechat_service" ? CN_WECHAT_WEEKLY_CAP : null,
    };
  }

  const snoozeExpiryMs = Math.max(
    input.snoozedUntilMs ?? -Infinity,
    input.pausedAtMs != null ? input.pausedAtMs + REUNION_SNOOZE_MS : -Infinity,
  );
  if (Number.isFinite(snoozeExpiryMs) && input.nowMs < snoozeExpiryMs) {
    return {
      allowed: false,
      reason: "SNOOZED_7D",
      nextAllowedAtIso: new Date(snoozeExpiryMs).toISOString(),
      remainingWeeklyQuota: input.channel === "cn_wechat_service" ? 0 : null,
    };
  }

  if (input.channel === "cn_wechat_service") {
    const windowStart = input.nowMs - REUNION_SNOOZE_MS;
    const inWindow = (input.recentWeChatSentAtMs ?? [])
      .filter((ts) => Number.isFinite(ts) && ts > windowStart && ts <= input.nowMs)
      .sort((a, b) => a - b);

    if (inWindow.length >= CN_WECHAT_WEEKLY_CAP) {
      const oldestBlocking = inWindow[inWindow.length - CN_WECHAT_WEEKLY_CAP]!;
      return {
        allowed: false,
        reason: "WECHAT_WEEKLY_CAP_REACHED",
        nextAllowedAtIso: new Date(oldestBlocking + REUNION_SNOOZE_MS).toISOString(),
        remainingWeeklyQuota: 0,
      };
    }

    return {
      allowed: true,
      reason: "ALLOWED",
      nextAllowedAtIso: null,
      remainingWeeklyQuota: CN_WECHAT_WEEKLY_CAP - inWindow.length,
    };
  }

  return {
    allowed: true,
    reason: "ALLOWED",
    nextAllowedAtIso: null,
    remainingWeeklyQuota: null,
  };
}

/**
 * Generates an RFC 5545 `VCALENDAR`/`VEVENT` 24h reunion invite with warm-paper
 * bilingual copy and a direct link to the first unlocked blind variant.
 * Returns `null` when `hollowRingCount <= 0` or during a 7-day snooze window.
 */
export function build24hReunionIcs(input: Build24hReunionIcsInput): string | null {
  const nowMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const pausedAtMs = input.pausedAtIso ? Date.parse(input.pausedAtIso) : null;
  const snoozedUntilMs = input.snoozedUntilIso ? Date.parse(input.snoozedUntilIso) : null;

  const policy = evaluateReunionTouchPolicy({
    hollowRingCount: input.hollowRingCount,
    channel: "ics",
    nowMs: safeNowMs,
    pausedAtMs: pausedAtMs !== null && Number.isFinite(pausedAtMs) ? pausedAtMs : null,
    snoozedUntilMs:
      snoozedUntilMs !== null && Number.isFinite(snoozedUntilMs) ? snoozedUntilMs : null,
  });

  if (!policy.allowed) {
    return null;
  }

  const unlockMs = Date.parse(input.earliestUnlockAtIso);
  if (!Number.isFinite(unlockMs)) {
    return null;
  }

  const startDate = new Date(unlockMs);
  const endDate = new Date(unlockMs + 15 * 60 * 1_000);
  const stampDate = new Date(safeNowMs);
  const reviewUrl = sanitizeReviewUrl(input.reviewUrl);
  const count = Math.floor(input.hollowRingCount);
  const isEn = input.locale === "en";

  const summary = isEn
    ? `AIstudy · ${count} fresh blind ${count === 1 ? "variant" : "variants"} unlocked (24h celadon seal)`
    : `AIstudy · ${count} 枚待转正冷变式已解锁（亲手落青瓷实印）`;

  const descriptionLines = isEn
    ? [
        `A fresh blind variant is ready to seal your ${count} assisted ${count === 1 ? "ring" : "rings"} for real.`,
        ...(input.firstVariantPrompt ? [`First prompt: ${input.firstVariantPrompt}`] : []),
        `Open directly: ${reviewUrl}`,
        "Zero guilt · Pause anytime for 7 days of silence.",
      ]
    : [
        `已有 ${count} 枚受助空心环满 24 小时，换道冷变式等你亲手落青瓷实印。`,
        ...(input.firstVariantPrompt ? [`首题预览：${input.firstVariantPrompt}`] : []),
        `直达合卷抽屉：${reviewUrl}`,
        "零打扰约定 · 点击一次暂停即静默 7 天。",
      ];

  const dtStart = formatIcsUtcTimestamp(startDate);
  const dtEnd = formatIcsUtcTimestamp(endDate);
  const dtStamp = formatIcsUtcTimestamp(stampDate);
  const uid = input.uid ?? deterministicUid(dtStart, reviewUrl);

  const rawLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AIstudy//Kyoto Vellum 24h Reunion//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join("\n"))}`,
    `URL:${reviewUrl}`,
    "STATUS:CONFIRMED",
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${rawLines.map(foldIcsLine).join("\r\n")}\r\n`;
}
