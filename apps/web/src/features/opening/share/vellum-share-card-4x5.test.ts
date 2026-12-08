import { describe, expect, it } from "vitest";
import { hasDisallowedXmlOrControlChars } from "./schema";
import { buildVellumSharePosterSvg4x5 as buildFromPoster } from "./poster";
import {
  bakeStaticShareCardOnce,
  buildVellumSharePosterSvg4x5,
  createStaticShareBakeCache,
  SHARE_CARD_CDN_CACHE_CONTROL,
  SHARE_CARD_FIRST_BAKE_DCU,
  VELLUM_SHARE_CARD_FOOTER_EN,
  VELLUM_SHARE_CARD_FOOTER_ZH,
  verifyStaticBakedShareChallenge,
} from "./vellum-share-card-4x5";

const TEST_SECRET = "vellum-4x5-share-card-hmac-secret-0123456789abcdef";

const SAMPLE_CARD = {
  subjectLabel: "高等数学",
  pitfallTitle: "格林公式奇点挖洞法：原点处不可直接套用单连通公式",
  trapSummary: "直接对含奇点 (0,0) 的区域套用格林公式，忽略了偏导在原点无定义的前提。",
  takeawayRule: "绕奇点挖出半径 ε 的小圆，环域旋度为零，外边界环量等于内圆逆时针环量 2π。",
  cohortSampleSize: 48,
  cohortTrapRate: 64,
};

describe("4:5 Static-Baked Zero-LLM Vellum Share Card (E2E-12)", () => {
  it("builds a deterministic 900x1125 warm-paper SVG with celadon seal, verbatim Ch. 8.3 bilingual footer, and GB 45438 explicit+implicit markers", () => {
    expect(buildFromPoster).toBe(buildVellumSharePosterSvg4x5);

    const svg = buildVellumSharePosterSvg4x5(SAMPLE_CARD, {
      locale: "zh",
      generatedAt: "2026-12-01T12:00:00.000Z",
      contentId: "atom:greens-excision",
    });

    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('width="900" height="1125" viewBox="0 0 900 1125"');
    expect(svg).toContain('fill="#F8F5EE"');
    expect(svg).toContain("#236752");
    expect(svg).toContain(VELLUM_SHARE_CARD_FOOTER_ZH);
    expect(svg).toContain(VELLUM_SHARE_CARD_FOOTER_EN);
    // GB 45438-2025 explicit visible footer + implicit <metadata>
    expect(svg).toContain("AI 辅助生成 · AIstudy");
    expect(svg).toContain('<metadata id="aistudy-ai-label">');
    expect(svg).toContain("GB-45438-2025");
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<foreignObject");
    expect(hasDisallowedXmlOrControlChars(svg)).toBe(false);
  });

  it("bakes once per (userId, atomId) for CDN immutability and never re-charges or exposes plaintext answers", () => {
    const cache = createStaticShareBakeCache();

    const first = bakeStaticShareCardOnce({
      userId: "user-1",
      atomId: "atom:greens-excision",
      familyKey: "family:greens-excision",
      card: SAMPLE_CARD,
      challenge: {
        exampleId: "cn-green-theorem",
        variantSkinId: "skin-circle-r2",
        prompt: "若积分路径围绕原点逆时针绕行一周且旋度在环域为零，积分值为多少？",
        acceptedAnswers: ["2pi", "2π"],
      },
      secret: TEST_SECRET,
      cache,
    });

    expect(first.cacheHit).toBe(false);
    expect(first.dcuCharged).toBe(SHARE_CARD_FIRST_BAKE_DCU);
    expect(first.llmTokens).toBe(0);
    expect(first.pgWrites).toBe(0);
    expect(first.payload.cdnCacheControl).toBe(SHARE_CARD_CDN_CACHE_CONTROL);
    // Plaintext accepted answers must never appear in the serialized CDN challenge envelope
    const envelopeJson = JSON.stringify(first.payload.challengeEnvelope);
    expect(envelopeJson).not.toContain('"2pi"');
    expect(envelopeJson).not.toContain('"2π"');

    // Second request for the exact same (userId, atomId) hits cache at 0 dCU
    const second = bakeStaticShareCardOnce({
      userId: "user-1",
      atomId: "atom:greens-excision",
      familyKey: "family:greens-excision",
      card: SAMPLE_CARD,
      challenge: {
        exampleId: "cn-green-theorem",
        variantSkinId: "skin-circle-r2",
        prompt: "ignored on cache hit",
        acceptedAnswers: ["2pi"],
      },
      secret: TEST_SECRET,
      cache,
    });

    expect(second.cacheHit).toBe(true);
    expect(second.dcuCharged).toBe(0);
    expect(second.payload).toBe(first.payload);
  });

  it("rejects tampered HMAC envelope and wrong answers cleanly with 0 LLM tokens and 0 PG writes", () => {
    const cache = createStaticShareBakeCache();
    const { payload } = bakeStaticShareCardOnce({
      userId: "user-2",
      atomId: "atom:transformer-dk",
      familyKey: "family:transformer-dk",
      card: SAMPLE_CARD,
      challenge: {
        exampleId: "global-transformer-eq1",
        variantSkinId: "skin-dk-512",
        prompt: "Scaling factor applied to QK^T before softmax?",
        acceptedAnswers: ["1/sqrt(d_k)", "1/√d_k"],
      },
      secret: TEST_SECRET,
      cache,
    });

    const wrong = verifyStaticBakedShareChallenge({
      bakedCard: payload,
      submittedAnswer: "1/d_k",
      secret: TEST_SECRET,
    });
    expect(wrong.ok).toBe(true);
    expect(wrong.passed).toBe(false);
    expect(wrong.hmacVerified).toBe(true);
    expect(wrong.llmTokens).toBe(0);
    expect(wrong.pgWrites).toBe(0);

    const tampered = {
      ...payload,
      challengeEnvelope: {
        ...payload.challengeEnvelope,
        prompt: "Tampered prompt",
      },
    };
    const rejected = verifyStaticBakedShareChallenge({
      bakedCard: tampered,
      submittedAnswer: "1/sqrt(d_k)",
      secret: TEST_SECRET,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.reason).toBe("INVALID_SIGNATURE");
      expect(rejected.hmacVerified).toBe(false);
      expect(rejected.llmTokens).toBe(0);
      expect(rejected.pgWrites).toBe(0);
    }
  });

  it("E2E-12 stress test: 10,000 unauthenticated verification requests incur 0 LLM tokens, 0 PG writes, valid HMAC, and GB 45438 markers", () => {
    const cache = createStaticShareBakeCache();
    const baked = bakeStaticShareCardOnce({
      userId: "user-stress",
      atomId: "atom:greens-stress",
      familyKey: "family:greens-stress",
      card: SAMPLE_CARD,
      challenge: {
        exampleId: "cn-green-theorem",
        variantSkinId: "skin-stress-1",
        prompt: "挖去原点小圆后外边界积分等于？",
        acceptedAnswers: ["2π", "2pi"],
      },
      secret: TEST_SECRET,
      generatedAt: "2026-12-01T00:00:00.000Z",
      cache,
    });

    // Assert GB 45438 explicit + implicit markers on the static-baked 4:5 SVG
    expect(baked.payload.svg4x5).toContain("AI 辅助生成 · AIstudy");
    expect(baked.payload.svg4x5).toContain('<metadata id="aistudy-ai-label">');
    expect(baked.payload.svg4x5).toContain("GB-45438-2025");

    const ITERATIONS = 10_000;
    let totalLlmTokens = baked.llmTokens;
    let totalPgWrites = baked.pgWrites;
    let passedCount = 0;
    let failedCount = 0;
    let allHmacValid = true;
    const fixedNow = Date.parse("2026-12-01T12:00:00.000Z");

    for (let i = 0; i < ITERATIONS; i += 1) {
      const answer = i % 2 === 0 ? "  2PI  " : "0";
      const res = verifyStaticBakedShareChallenge({
        bakedCard: baked.payload,
        submittedAnswer: answer,
        secret: TEST_SECRET,
        clientBindHash: "0123456789abcdef0123456789abcdef",
        nowMs: fixedNow,
      });

      totalLlmTokens += res.llmTokens;
      totalPgWrites += res.pgWrites;
      if (!res.ok || !res.hmacVerified) {
        allHmacValid = false;
      }
      if (res.ok && res.passed) {
        passedCount += 1;
        if (!res.claimToken || res.claimTicket.sealState !== "verified_celadon") {
          allHmacValid = false;
        }
      } else {
        failedCount += 1;
      }
    }

    expect(passedCount).toBe(5_000);
    expect(failedCount).toBe(5_000);
    expect(allHmacValid).toBe(true);
    expect(totalLlmTokens).toBe(0);
    expect(totalPgWrites).toBe(0);
  });
});
