import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createWorkbenchLedgerStore,
  generateLearnerKey,
  normalizeLearnerKey,
  resetDefaultLedgerForTests,
} from "./workbench-ledger-service";
import { createWorkbenchProblem } from "./lf1-verifier-service";
import { retestEvent } from "./workbench-identity";

it("exports one timed reminder without copying the current login or exercise into the event", () => {
  const dueAt = Date.parse("2026-12-31T23:59:59.655Z");
  const event = retestEvent("https://study.example", dueAt, "/opening/review?tab=retests").replace(/\r\n /g, "");
  expect(event).toContain("DTSTART:20270101T000000Z\r\nDTEND:20270101T001000Z");
  expect(event).toContain(`URL:https://study.example/opening/review?tab=retests&retestAt=${dueAt}`);
  expect(event).not.toMatch(/token|session|sync=|problem=|receipt/i);
});
import * as ledgerRoute from "../../../app/api/opening/practice/workbench/ledger/route";
import { POST as verifyPost } from "../../../app/api/opening/practice/workbench/verify/route";
import { computeChapterTallies, createInitialLoopState, mergeRemoteMasteryIntoLoopState } from "./workbench-local-store";

describe("workbench-ledger-service (SQLite durable cross-device attempt ledger)", () => {
  it("deduplicates repeat submissions by idempotencyKey, enforces ○ cap on assisted/unverified attempts, and survives cold SQLite reopen", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wb-ledger-test-"));
    const dbPath = path.join(tmpDir, "ledger.sqlite3");
    const learnerKey = generateLearnerKey();
    expect(normalizeLearnerKey(learnerKey)).toBe(learnerKey);
    expect(normalizeLearnerKey("bad_key")).toBeNull();

    const baseNow = Date.UTC(2026, 11, 10, 9, 0, 0);
    const store1 = createWorkbenchLedgerStore({ dbPath });
    try {
      store1.recordExposure(learnerKey, "lf1_3_2", baseNow + 500);
      store1.recordExposure(learnerKey, "lf1_3_2", baseNow);
      // 1. Assisted attempt claiming ● is server-capped to ○ and schedules +48h retest
      const r1 = store1.recordAttempt({
        learnerKey,
        idempotencyKey: "lf1_3_2:rev1:valid:assisted",
        problemId: "lf1_3_2",
        subject: "math_lf1",
        verifiedByRules: true,
        firstWrongStep: null,
        assisted: true,
        mark: "●",
        nowMs: baseNow,
      });
      expect(r1.deduplicated).toBe(false);
      expect(r1.effectiveMark).toBe("○");
      expect(r1.retestDueAt).toBe(baseNow + 48 * 3600 * 1000);

      // 2. Duplicate submit with same idempotencyKey returns exact attemptId without double-counting
      const r1Dup = store1.recordAttempt({
        learnerKey,
        idempotencyKey: "lf1_3_2:rev1:valid:assisted",
        problemId: "lf1_3_2",
        subject: "math_lf1",
        verifiedByRules: true,
        firstWrongStep: null,
        assisted: true,
        mark: "●",
        nowMs: baseNow + 500,
      });
      expect(r1Dup.deduplicated).toBe(true);
      expect(r1Dup.attemptId).toBe(r1.attemptId);

      // 3. Independent verified solve on cs408_pages earns ● with no pending retest
      const r2 = store1.recordAttempt({
        learnerKey,
        idempotencyKey: "cs408_pages_v1:rev1:valid:solid",
        problemId: "cs408_pages_v1",
        subject: "cs408_pages",
        verifiedByRules: true,
        firstWrongStep: null,
        assisted: false,
        mark: "●",
        nowMs: baseNow + 1000,
      });
      expect(r2.effectiveMark).toBe("●");
      expect(r2.retestDueAt).toBeNull();
    } finally {
      store1.close();
    }

    // 4. Cold reopen on Device B (e.g. 390px phone 48h later with empty localStorage)
    const store2 = createWorkbenchLedgerStore({ dbPath });
    try {
      const boundary = baseNow + 500 + 24 * 3600_000;
      expect(store2.hasExposure(learnerKey, "lf1_3_2", boundary)).toBe(true);
      expect(store2.hasExposure(learnerKey, "lf1_3_4", boundary)).toBe(false);
      expect(store2.hasExposure(generateLearnerKey(), "lf1_3_2", boundary)).toBe(false);
      expect(store2.hasExposure(learnerKey, "lf1_3_2", boundary + 1)).toBe(false);
      const snapAfter48h = store2.getSnapshot(learnerKey, baseNow + 48 * 3600 * 1000 + 1000);
      expect(snapAfter48h.attemptsCount).toBe(2);
      expect(snapAfter48h.masteryByProblem["lf1_3_2"]?.mark).toBe("○");
      expect(snapAfter48h.masteryByProblem["cs408_pages_v1"]?.mark).toBe("●");
      expect(snapAfter48h.dueRetests).toHaveLength(1);
      expect(snapAfter48h.dueRetests[0]?.problemId).toBe("lhopital:lf1_3_2");

      // Hydrating into wiped localStorage loopState restores both marks cleanly
      const hydrated = mergeRemoteMasteryIntoLoopState(
        createInitialLoopState("2026-12-12"),
        snapAfter48h.masteryByProblem,
      );
      expect(hydrated.masteryByProblem["lf1_3_2"]?.mark).toBe("○");
      expect(hydrated.masteryByProblem["cs408_pages_v1"]?.mark).toBe("●");
      expect(computeChapterTallies(hydrated)).toEqual({
        mathSolidDelta: 0, mathPracticeDelta: 1, cs408SolidDelta: 1, cs408PracticeDelta: 0,
      });
    } finally {
      store2.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("schedules page mistakes alone, promotes bare problem mastery when blind variant earns ●, and clears due slots", () => {
    const store = resetDefaultLedgerForTests();
    const learnerKey = generateLearnerKey();
    const fact = { learnerKey, subject: "cs408_pages", problemId: "cs408_pages_1", nowMs: 1,
      assisted: false, verifiedByRules: true, firstWrongStep: 1, mark: null } as const;
    store.recordAttempt({ ...fact, idempotencyKey: "wrong" });
    store.recordAttempt({ ...fact, problemId: "cs408_pages_2", idempotencyKey: "other", firstWrongStep: null, mark: "●", nowMs: 2000 });
    expect(store.getSnapshot(learnerKey, 2001).masteryByProblem["page_bits:cs408_pages_1"]?.retestDueAt).toBe(1 + 48 * 3600_000);
    store.recordAttempt({ ...fact, problemId: "unknown", idempotencyKey: "unknown", mark: "○" });
    const blind = () => store.getSnapshot(learnerKey).dueRetests.filter(r => r.problemId.includes(":"));
    expect(blind()).toEqual([expect.objectContaining({ problemId: "page_bits:cs408_pages_1", firstWrongStep: 1 })]);
    store.recordAttempt({ ...fact, problemId: "page_bits:cs408_pages_1", idempotencyKey: "blind_pass", firstWrongStep: null, mark: "●", nowMs: 49 * 3600 * 1000 });
    store.recordAttempt({ ...fact, idempotencyKey: "later", mark: "○", nowMs: 50 * 3600 * 1000 });
    const snap = store.getSnapshot(learnerKey);
    expect(snap.masteryByProblem["cs408_pages_1"]?.mark).toBe("●");
    expect(snap.masteryByProblem["page_bits:cs408_pages_1"]?.mark).toBe("●");
    expect(blind()).toEqual([]);
  });

  it("blocks client ● forgery (ledger route is strictly GET-only) and commits distinct post-reload attempts server-side via POST /workbench/verify", async () => {
    resetDefaultLedgerForTests(":memory:");
    expect("POST" in ledgerRoute).toBe(false);
    expect(typeof ledgerRoute.GET).toBe("function");

    const learnerKey = generateLearnerKey();
    // Session 1 before browser reload: wrong paper submit records attempt #1
    const env1 = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const res1 = await verifyPost(
      new Request("http://localhost:3000/api/opening/practice/workbench/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `aistudy_learner_key=${learnerKey}` },
        body: JSON.stringify({
          sessionToken: env1.sessionToken,
          submissionId: "sub_before_reload_1",
          draftMode: "paper",
          ocrSign: "-",
        }),
      }),
    );
    expect(res1.status).toBe(200);

    // Network retry with the exact same submissionId deduplicates cleanly
    await verifyPost(
      new Request("http://localhost:3000/api/opening/practice/workbench/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `aistudy_learner_key=${learnerKey}` },
        body: JSON.stringify({
          sessionToken: env1.sessionToken,
          submissionId: "sub_before_reload_1",
          draftMode: "paper",
          ocrSign: "-",
        }),
      }),
    );

    // Session 2 after browser reload (brand-new sessionToken with attemptRevision reset to 0!):
    // Independent solve MUST record as attempt #2 and promote mastery to ● instead of colliding on rev1!
    const env2AfterReload = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const res2 = await verifyPost(
      new Request("http://localhost:3000/api/opening/practice/workbench/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `aistudy_learner_key=${learnerKey}` },
        body: JSON.stringify({
          sessionToken: env2AfterReload.sessionToken,
          draftMode: "typed",
          steps: ["x + 2"],
          limitValue: "5",
        }),
      }),
    );
    expect(res2.status).toBe(200);

    const snapRes = await ledgerRoute.GET(
      new Request(`http://localhost:3000/api/opening/practice/workbench/ledger?resume=${learnerKey}`),
    );
    const snap = (await snapRes.json()) as {
      attemptsCount: number;
      masteryByProblem: Record<string, { mark: "●" | "○" }>;
    };
    expect(snap.attemptsCount).toBe(2);
    expect(snap.masteryByProblem["lf1_3_2"]?.mark).toBe("●");
  });
});
