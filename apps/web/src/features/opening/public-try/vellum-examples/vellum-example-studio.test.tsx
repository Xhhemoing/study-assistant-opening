// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicTryPage from "../../../../app/try/page";
import {
  VELLUM_SEAL_TICKET_STORAGE_KEY,
  computeGreenTheoremLabState,
  computeTransformerEq1LabState,
} from "./builtin-examples";
import { VellumExampleStudio } from "./vellum-example-studio";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  window.sessionStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("deterministic built-in formula calculators", () => {
  it("computes Green's theorem hole-punching integral across domain, ε, and orientation", () => {
    const insideCcw = computeGreenTheoremLabState({
      singularityLocation: "inside",
      holeRadiusEpsilon: 0.15,
      orientation: "ccw",
    });
    const insideLargerEps = computeGreenTheoremLabState({
      singularityLocation: "inside",
      holeRadiusEpsilon: 0.5,
      orientation: "ccw",
    });
    const insideCw = computeGreenTheoremLabState({
      singularityLocation: "inside",
      holeRadiusEpsilon: 0.3,
      orientation: "cw",
    });
    const outside = computeGreenTheoremLabState({
      singularityLocation: "outside",
      holeRadiusEpsilon: 0.3,
      orientation: "ccw",
    });

    expect(insideCcw.lineIntegralSymbolic).toBe("2π");
    expect(insideLargerEps.lineIntegralValue).toBe(insideCcw.lineIntegralValue);
    expect(insideLargerEps.svg.holeRadiusPx).toBeGreaterThan(insideCcw.svg.holeRadiusPx);
    expect(insideCw.lineIntegralSymbolic).toBe("-2π");
    expect(outside.lineIntegralValue).toBe(0);
    expect(outside.svg.showPunchedHole).toBe(false);
  });

  it("demonstrates 4×4 Transformer Eq.(1) variance explosion across d_k = 4 | 64 | 512 without 1/√d_k", () => {
    const unscaled4 = computeTransformerEq1LabState({ dk: 4, applySqrtDkScaling: false });
    const unscaled64 = computeTransformerEq1LabState({ dk: 64, applySqrtDkScaling: false });
    const unscaled512 = computeTransformerEq1LabState({ dk: 512, applySqrtDkScaling: false });
    const scaled512 = computeTransformerEq1LabState({ dk: 512, applySqrtDkScaling: true });

    expect(unscaled64.rawLogitVariance).toBeGreaterThan(unscaled4.rawLogitVariance * 10);
    expect(unscaled512.rawLogitVariance).toBeGreaterThan(unscaled64.rawLogitVariance * 6);
    expect(unscaled512.activeMaxWeight).toBeGreaterThan(0.999);
    expect(unscaled512.saturationRegime).toBe("saturated");

    expect(scaled512.activeLogitVariance).toBeLessThan(2);
    expect(scaled512.meanSoftmaxGradientSensitivity).toBeGreaterThan(
      unscaled512.meanSoftmaxGradientSensitivity,
    );
    expect(scaled512.activeWeights).toHaveLength(4);
    for (const row of scaled512.activeWeights) {
      expect(row).toHaveLength(4);
      const sum = row.reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1, 2);
    }
  });
});

describe("VellumExampleStudio UI & stateless ticket flow", () => {
  it("renders with zero inline style props, switches examples/controls live, and stores signed AnonSealClaimTicket in sessionStorage on blind pass", async () => {
    const fakeTicket = {
      v: 1 as const,
      jti: "77777777-7777-4777-8777-777777777777",
      exampleId: "global-transformer-eq1",
      atomId: "dl_transformer_scaled_dot_product_eq1",
      sealState: "verified_celadon" as const,
      issuedAt: 1_765_000_000_000,
      expiresAt: 1_765_086_400_000,
      clientBindHash: "0123456789abcdef0123456789abcdef",
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          passed: true,
          token: "signed.ticket.token",
          ticket: fakeTicket,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    act(() => {
      root.render(<VellumExampleStudio entry="/register" initialExampleId="cn-green-theorem" />);
    });

    // Enforce zero inline style attributes across the rendered DOM tree
    expect(host.querySelectorAll("[style]")).toHaveLength(0);
    expect(host.querySelector('[data-eq-hash="eq-green-vortex-field"]')).toBeTruthy();
    expect(host.querySelector('[data-green-integral-symbolic="2π"]')).toBeTruthy();

    // Flip Green's theorem orientation to clockwise -> -2π, then domain outside -> 0
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-green-orientation="cw"]')!.click();
    });
    expect(host.querySelector('[data-green-integral-symbolic="-2π"]')).toBeTruthy();

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-green-singularity="outside"]')!.click();
    });
    expect(host.querySelector('[data-green-integral-symbolic="0"]')).toBeTruthy();

    // Switch to GLOBAL Transformer Eq.(1) example and test d_k = 512 unscaled saturation
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-example-tab="global-transformer-eq1"]')!.click();
    });
    expect(host.querySelector('[data-attention-matrix="64"]')).toBeTruthy();

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-dk-option="512"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-scaling-toggle="off"]')!.click();
    });
    expect(host.querySelector('[data-attention-matrix="512"]')).toBeTruthy();
    expect(host.querySelectorAll("[style]")).toHaveLength(0);

    // Complete blind verification via mastery choice
    const masteryRadio = host.querySelector<HTMLInputElement>(
      'input[name="blind-global-transformer-eq1"][value="mastery"]',
    )!;
    act(() => {
      masteryRadio.click();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-submit-blind]")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.querySelector('[data-seal-state="verified_celadon"]')).toBeTruthy();
    expect(host.querySelectorAll('[data-rubric-passed="true"]')).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/opening/public-try/seal-verify",
      expect.objectContaining({ method: "POST" }),
    );

    const stored = JSON.parse(
      window.sessionStorage.getItem(VELLUM_SEAL_TICKET_STORAGE_KEY)!,
    ) as Record<string, { token: string }>;
    expect(stored["global-transformer-eq1"]?.token).toBe("signed.ticket.token");
  });

  it("supports the 15-second targeted micro-followup when 2 of 3 rubric points pass", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ passed: true, token: null, ticket: null }), { status: 200 }),
      ),
    );

    act(() => {
      root.render(<VellumExampleStudio entry="/login" initialExampleId="cn-green-theorem" />);
    });

    act(() => {
      host
        .querySelector<HTMLInputElement>(
          'input[name="blind-cn-green-theorem"][value="partial_boundary"]',
        )!
        .click();
    });
    act(() => {
      host.querySelector<HTMLButtonElement>("[data-submit-blind]")!.click();
    });

    expect(host.querySelector("[data-micro-followup]")).toBeTruthy();
    expect(host.querySelector('[data-seal-state="unverified"]')).toBeTruthy();

    act(() => {
      host
        .querySelector<HTMLInputElement>(
          'input[name="followup-cn-green-theorem"][value="confirm_boundary"]',
        )!
        .click();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-submit-followup]")!.click();
      await Promise.resolve();
    });

    expect(host.querySelector('[data-seal-state="verified_celadon"]')).toBeTruthy();
    expect(host.querySelectorAll('[data-rubric-passed="true"]')).toHaveLength(3);
  });
});

describe("/try integration for 3-second Vellum studio", () => {
  it("renders the non-intrusive 3-second paper banner on /try and mounts VellumExampleStudio on ?studio=vellum or ?example=...", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.stubEnv("OPENING_RELEASE", "0");
    try {
      const defaultPage = await PublicTryPage({ searchParams: Promise.resolve({}) });
      const defaultHtml = renderToStaticMarkup(defaultPage);
      expect(defaultHtml).toContain("暂未备好资料？3 秒打开内置精读，亲手拉动活体公式。");
      expect(defaultHtml).toContain("/try?studio=vellum&amp;example=cn-green-theorem");
      expect(defaultHtml).toContain("/try?studio=vellum&amp;example=global-transformer-eq1");

      const studioPage = await PublicTryPage({
        searchParams: Promise.resolve({ studio: "vellum" }),
      });
      expect(studioPage.type).toBe(VellumExampleStudio);
      expect(studioPage.props).toMatchObject({
        entry: "/register",
        initialExampleId: "cn-green-theorem",
        initialLocale: "zh",
      });

      const transformerPage = await PublicTryPage({
        searchParams: Promise.resolve({ example: "global-transformer-eq1" }),
      });
      expect(transformerPage.type).toBe(VellumExampleStudio);
      expect(transformerPage.props).toMatchObject({
        entry: "/register",
        initialExampleId: "global-transformer-eq1",
        initialLocale: "en",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
