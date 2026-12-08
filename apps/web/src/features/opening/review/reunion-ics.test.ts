import { describe, expect, it } from "vitest";
import {
  build24hReunionIcs,
  CN_WECHAT_WEEKLY_CAP,
  computeReunionSnoozeUntil,
  evaluateReunionTouchPolicy,
  REUNION_SNOOZE_MS,
} from "./reunion-ics";

const NOW_ISO = "2026-12-01T10:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const UNLOCK_ISO = "2026-12-02T10:00:00.000Z";
const REVIEW_URL = "https://aistudy.app/opening/review?variant=atom-greens-1";

describe("24h Zero-Intrusion Reunion Hook (.ics & touch policy)", () => {
  it("returns null when hollowRingCount <= 0 (zero outreach)", () => {
    expect(
      build24hReunionIcs({
        hollowRingCount: 0,
        earliestUnlockAtIso: UNLOCK_ISO,
        reviewUrl: REVIEW_URL,
        locale: "zh",
        nowIso: NOW_ISO,
      }),
    ).toBeNull();

    expect(
      build24hReunionIcs({
        hollowRingCount: -2,
        earliestUnlockAtIso: UNLOCK_ISO,
        reviewUrl: REVIEW_URL,
        locale: "en",
        nowIso: NOW_ISO,
      }),
    ).toBeNull();
  });

  it("returns null during the 7-day snooze window after one pause click and resumes after 7 days", () => {
    const snoozedUntilIso = computeReunionSnoozeUntil(NOW_MS);

    expect(
      build24hReunionIcs({
        hollowRingCount: 3,
        earliestUnlockAtIso: UNLOCK_ISO,
        reviewUrl: REVIEW_URL,
        locale: "zh",
        snoozedUntilIso,
        nowIso: new Date(NOW_MS + 3 * 24 * 60 * 60 * 1_000).toISOString(),
      }),
    ).toBeNull();

    // After 7 days, ICS generation resumes
    const resumed = build24hReunionIcs({
      hollowRingCount: 3,
      earliestUnlockAtIso: new Date(NOW_MS + REUNION_SNOOZE_MS + 3_600_000).toISOString(),
      reviewUrl: REVIEW_URL,
      locale: "en",
      snoozedUntilIso,
      nowIso: new Date(NOW_MS + REUNION_SNOOZE_MS + 1_000).toISOString(),
    });
    expect(resumed).not.toBeNull();
  });

  it("emits valid RFC 5545 VCALENDAR/VEVENT with CRLF, folded lines, warm-paper bilingual prompt, and direct blind variant URL", () => {
    const zhIcs = build24hReunionIcs({
      hollowRingCount: 2,
      earliestUnlockAtIso: UNLOCK_ISO,
      reviewUrl: REVIEW_URL,
      locale: "zh",
      nowIso: NOW_ISO,
      firstVariantPrompt: "格林公式在原点存在奇点时，如何挖洞求外边界环量？",
    });

    expect(zhIcs).not.toBeNull();
    expect(zhIcs!).toContain("\r\n");
    expect(zhIcs!).toContain("BEGIN:VCALENDAR\r\n");
    expect(zhIcs!).toContain("VERSION:2.0\r\n");
    expect(zhIcs!).toContain("BEGIN:VEVENT\r\n");
    expect(zhIcs!).toContain("DTSTART:20261202T100000Z\r\n");
    expect(zhIcs!).toContain("DTEND:20261202T101500Z\r\n");
    expect(zhIcs!).toContain("END:VEVENT\r\n");
    expect(zhIcs!).toContain("END:VCALENDAR\r\n");

    // Unfold RFC 5545 continuation lines to check full content
    const unfoldedZh = zhIcs!.replace(/\r\n /g, "");
    expect(unfoldedZh).toContain("青瓷实印");
    expect(unfoldedZh).toContain(`URL:${REVIEW_URL}`);
    expect(unfoldedZh).toContain("格林公式");

    // Verify every folded line obeys RFC 5545 <= 75 UTF-8 octets
    const encoder = new TextEncoder();
    for (const line of zhIcs!.trimEnd().split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }

    const enIcs = build24hReunionIcs({
      hollowRingCount: 1,
      earliestUnlockAtIso: UNLOCK_ISO,
      reviewUrl: REVIEW_URL,
      locale: "en",
      nowIso: NOW_ISO,
    });
    expect(enIcs).not.toBeNull();
    const unfoldedEn = enIcs!.replace(/\r\n /g, "");
    expect(unfoldedEn).toContain("1 fresh blind variant unlocked");
    expect(unfoldedEn).toContain(`URL:${REVIEW_URL}`);
  });

  it("enforces zero outreach for 0 hollow rings, 7-day pause silence, and CN WeChat cap <= 2 per rolling 7 days", () => {
    expect(
      evaluateReunionTouchPolicy({
        hollowRingCount: 0,
        channel: "cn_wechat_service",
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ allowed: false, reason: "NO_HOLLOW_RINGS" });

    // One pause click -> 7 days silence across all channels
    expect(
      evaluateReunionTouchPolicy({
        hollowRingCount: 4,
        channel: "email",
        nowMs: NOW_MS + 24 * 60 * 60 * 1_000,
        pausedAtMs: NOW_MS,
      }),
    ).toMatchObject({
      allowed: false,
      reason: "SNOOZED_7D",
      nextAllowedAtIso: computeReunionSnoozeUntil(NOW_MS),
    });

    // CN WeChat service-message cap: 1 sent in rolling 7 days -> allowed (1 remaining)
    const oneSent = evaluateReunionTouchPolicy({
      hollowRingCount: 2,
      channel: "cn_wechat_service",
      nowMs: NOW_MS,
      recentWeChatSentAtMs: [NOW_MS - 2 * 24 * 60 * 60 * 1_000],
    });
    expect(oneSent).toMatchObject({
      allowed: true,
      reason: "ALLOWED",
      remainingWeeklyQuota: CN_WECHAT_WEEKLY_CAP - 1,
    });

    // 2 sent within rolling 7 days -> blocked!
    const twoSent = evaluateReunionTouchPolicy({
      hollowRingCount: 2,
      channel: "cn_wechat_service",
      nowMs: NOW_MS,
      recentWeChatSentAtMs: [
        NOW_MS - 5 * 24 * 60 * 60 * 1_000,
        NOW_MS - 1 * 24 * 60 * 60 * 1_000,
      ],
    });
    expect(twoSent).toMatchObject({
      allowed: false,
      reason: "WECHAT_WEEKLY_CAP_REACHED",
      remainingWeeklyQuota: 0,
    });
    expect(twoSent.nextAllowedAtIso).toBe(
      new Date(NOW_MS - 5 * 24 * 60 * 60 * 1_000 + REUNION_SNOOZE_MS).toISOString(),
    );

    // An older message > 7 days ago rolls out of the window -> allowed again!
    const rolledOut = evaluateReunionTouchPolicy({
      hollowRingCount: 2,
      channel: "cn_wechat_service",
      nowMs: NOW_MS,
      recentWeChatSentAtMs: [
        NOW_MS - 8 * 24 * 60 * 60 * 1_000,
        NOW_MS - 1 * 24 * 60 * 60 * 1_000,
      ],
    });
    expect(rolledOut).toMatchObject({
      allowed: true,
      reason: "ALLOWED",
      remainingWeeklyQuota: 1,
    });
  });
});
