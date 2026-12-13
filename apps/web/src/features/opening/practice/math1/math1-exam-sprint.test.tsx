// @vitest-environment jsdom
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../../../app/api/opening/practice/math1-exam/route";
import { resetMath1AiRateLimiterForTests } from "../math1-cloud-service";
import { createInitialMath1SprintState, mergeMath1SprintStates } from "../math1-exam-store";
import { AppearancePreferencesProvider } from "../../settings/appearance-preferences";
import { getMath1Curriculum } from "./math1-curriculum-loader";
import { Math1SprintWorkspace } from "./math1-sprint-workspace";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  window.localStorage.clear();
});

describe("Math I Final Exam Sprint (API + Verifier + UI)", () => {
  it("loads complete Units 7-12 GPT curriculum and verifies ALL 15 subparts + 10 variants", async () => {
    const getRes = await GET(new Request("http://local/api/opening/practice/math1-exam"));
    expect(getRes.status).toBe(200);
    const body = (await getRes.json()) as {
      curriculum: ReturnType<typeof getMath1Curriculum>;
    };
    const { curriculum } = body;
    expect(curriculum.atoms).toHaveLength(12);
    expect(curriculum.diagnosticQuestions).toHaveLength(12);
    expect(curriculum.mockProblems).toHaveLength(5);
    expect(curriculum.variantProblems).toHaveLength(10);
    expect(curriculum.theoremVault).toHaveLength(8);

    for (const prob of curriculum.mockProblems) {
      for (const sub of prob.subparts) {
        const res = await POST(
          new Request("http://local/api/opening/practice/math1-exam", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "verify_item",
              itemKind: "subpart",
              itemId: sub.id,
              userInput: sub.expectedAnswerExpr,
              checkedJustifyIds: sub.justifyChecklist.map((j) => j.id),
              usedHint: false,
            }),
          }),
        );
        const json = (await res.json()) as {
          result: { mathCorrect: boolean; masteryOutcome: string };
        };
        expect(json.result.mathCorrect, `subpart ${sub.id} failed`).toBe(true);
        expect(json.result.masteryOutcome, `subpart ${sub.id} not solid`).toBe("solid");
      }
    }

    for (const v of curriculum.variantProblems) {
      const res = await POST(
        new Request("http://local/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "verify_item",
            itemKind: "variant",
            itemId: v.id,
            userInput: v.expectedAnswerExpr,
            checkedJustifyIds: v.justifyChecklist.map((j) => j.id),
            usedHint: false,
          }),
        }),
      );
      const json = (await res.json()) as {
        result: { mathCorrect: boolean; masteryOutcome: string };
      };
      expect(json.result.mathCorrect, `variant ${v.id} failed`).toBe(true);
      expect(json.result.masteryOutcome, `variant ${v.id} not solid`).toBe("solid");
    }
  });

  it("catches classic exam traps (unnormalized vector, missing Jacobian, wrong orientation, missing justify)", async () => {
    const p1aTrap = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_item",
          itemKind: "subpart",
          itemId: "P1a",
          userInput: "-2",
          checkedJustifyIds: [],
        }),
      }),
    );
    const p1aJson = (await p1aTrap.json()) as {
      result: { mathCorrect: boolean; trapMatched?: string };
    };
    expect(p1aJson.result.mathCorrect).toBe(false);
    expect(p1aJson.result.trapMatched).toContain("单位化");

    const p5cMissingJustify = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_item",
          itemKind: "subpart",
          itemId: "P5c",
          userInput: "4*pi",
          checkedJustifyIds: [],
        }),
      }),
    );
    const p5cJson = (await p5cMissingJustify.json()) as {
      result: { mathCorrect: boolean; masteryOutcome: string };
    };
    expect(p5cJson.result.mathCorrect).toBe(true);
    expect(p5cJson.result.masteryOutcome).toBe("hollow");
  });

  it("renders all 4 sprint tabs and generates diagnostic sprint plan in UI", async () => {
    const curriculum = getMath1Curriculum();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root?.render(
        <AppearancePreferencesProvider>
          <Math1SprintWorkspace initialCurriculum={curriculum} liveModelReady={false} />
        </AppearancePreferencesProvider>,
      );
    });

    expect(host.querySelector('[data-testid="math1-sprint-workspace"]')).toBeTruthy();

    // Pick option A on Q1 and submit diagnostic
    const buttons = [...host.querySelectorAll("button")];
    const optBtn = buttons.find((b) => b.textContent?.includes("Bounded implies compact"));
    expect(optBtn).toBeTruthy();
    await act(async () => {
      optBtn?.click();
    });
    const submitBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("生成能力诊断报告"),
    );
    await act(async () => {
      submitBtn?.click();
    });
    expect(host.querySelector('[data-testid="math1-diagnostic-report"]')).toBeTruthy();

    // Switch across Constellation Graph (with Compare), Practice, and Theorem Vault
    const graphTab = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("星座脉络"),
    );
    expect(graphTab).toBeTruthy();
    await act(async () => {
      graphTab?.click();
    });
    expect(host.querySelector('[data-testid="math1-constellation-graph"]')).toBeTruthy();

    // Trigger preset Green vs Stokes side-by-side comparison
    const compareBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Green vs Stokes"),
    );
    expect(compareBtn).toBeTruthy();
    await act(async () => {
      compareBtn?.click();
    });
    expect(host.querySelector('[data-testid="math1-compare-view"]')).toBeTruthy();

    for (const [tabLabel, expectedText] of [
      ["精讲学习", "30 秒直觉破冰"],
      ["真题实战", "模拟大卷"],
      ["原卷定理", "必背英文定理完整陈述与前提条件库"],
    ] as const) {
      const tabBtn = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(tabLabel),
      );
      expect(tabBtn, `tab ${tabLabel} missing`).toBeTruthy();
      await act(async () => {
        tabBtn?.click();
      });
      expect(host.textContent).toContain(expectedText);
    }
  });

  it("handles POST adapt_material API for new mock exam PDFs and routes to sprint_exam with atom matches", async () => {
    const res = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "adapt_material",
          title: "Mock Exam Model 2",
          rawText:
            "Time allowed: 1h30m. Justify every step.\nProblem 1. Compute gradient and tangent line.\nProblem 2. Apply Stokes theorem for curl F.",
          daysUntilExam: 5,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      adaptation: {
        recommendedTemplate: string;
        enableJustifyGate: boolean;
        extractedProblemSnippets: Array<{ matchedAtomIds: string[] }>;
        coverageManifest?: {
          totalSnippets: number;
          stepVerifiableCount: number;
          finalOnlyCount: number;
          refusedCount: number;
        };
      };
    };
    expect(json.adaptation.recommendedTemplate).toBe("sprint_exam");
    expect(json.adaptation.enableJustifyGate).toBe(true);
    expect(json.adaptation.extractedProblemSnippets[0]?.matchedAtomIds).toContain("A02");
    expect(json.adaptation.extractedProblemSnippets[1]?.matchedAtomIds).toContain("A11");
    expect(json.adaptation.coverageManifest?.totalSnippets).toBe(2);
    expect(json.adaptation.coverageManifest?.finalOnlyCount).toBe(2);
    expect(json.adaptation.coverageManifest?.refusedCount).toBe(0);
  });

  it("answers lesson tutor questions via POST ask_lesson_tutor for any Units 7-12 atom", async () => {
    resetMath1AiRateLimiterForTests();
    const res = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ask_lesson_tutor",
          atomId: "A11",
          question: "Stokes 定理的右手定则怎么判断边界定向？",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { reply: string };
    expect(json.reply.length).toBeGreaterThan(20);
  });

  it("persists and merges Math I cloud sync state via personal syncCode and rate-limits anonymous AI bursts", async () => {
    resetMath1AiRateLimiterForTests();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "math1-sync-test-"));
    const prevDir = process.env.AISTUDY_MATH1_SYNC_DIR;
    process.env.AISTUDY_MATH1_SYNC_DIR = tmpDir;
    try {
      const code = "m1-test9-sync8";
      const base = createInitialMath1SprintState("A01", "P1");
      const savedState = {
        ...base,
        completedLessonIds: ["A01", "A02"],
        ledger: {
          P1a: {
            itemId: "P1a",
            atomId: "A02",
            outcome: "solid" as const,
            usedHint: false,
            justifyComplete: true,
            updatedAt: 1700000000000,
          },
        },
      };
      const saveRes = await POST(
        new Request("http://local/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync_save", syncCode: code, state: savedState }),
        }),
      );
      expect(saveRes.status).toBe(200);

      const loadRes = await POST(
        new Request("http://local/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync_load", syncCode: code }),
        }),
      );
      expect(loadRes.status).toBe(200);
      const loaded = (await loadRes.json()) as {
        synced: boolean;
        mode: string;
        state: typeof savedState;
      };
      expect(loaded.synced).toBe(true);
      expect(loaded.mode).toBe("sync_code");
      expect(loaded.state.completedLessonIds).toEqual(["A01", "A02"]);
      expect(loaded.state.ledger.P1a?.outcome).toBe("solid");

      // Merging newer hollow local record must never downgrade remote solid stamp
      const merged = mergeMath1SprintStates(
        {
          ...base,
          updatedAt: Date.now() + 5000,
          completedLessonIds: ["A03"],
          ledger: {
            P1a: {
              itemId: "P1a",
              atomId: "A02",
              outcome: "hollow",
              usedHint: true,
              justifyComplete: true,
              updatedAt: 1700000005000,
            },
          },
        },
        loaded.state,
      );
      expect(merged.ledger.P1a?.outcome).toBe("solid");
      expect(merged.completedLessonIds.sort()).toEqual(["A01", "A02", "A03"]);

      // Anonymous burst beyond 12 requests triggers graceful deterministic fallback
      let lastBody: { source?: string; rateLimited?: boolean } = {};
      for (let i = 0; i < 13; i += 1) {
        const tutorRes = await POST(
          new Request("http://local/api/opening/practice/math1-exam", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "203.0.113.77",
            },
            body: JSON.stringify({
              action: "ask_lesson_tutor",
              atomId: "A02",
              question: `Check burst #${i}`,
            }),
          }),
        );
        expect(tutorRes.status).toBe(200);
        lastBody = (await tutorRes.json()) as { source?: string; rateLimited?: boolean };
      }
      expect(lastBody.rateLimited).toBe(true);
      expect(lastBody.source).toBe("rate_limited_deterministic");
    } finally {
      if (prevDir === undefined) delete process.env.AISTUDY_MATH1_SYNC_DIR;
      else process.env.AISTUDY_MATH1_SYNC_DIR = prevDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
