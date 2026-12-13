import { describe, expect, it } from "vitest";
import { BLIND_DELAY_MS } from "@aistudy/domain";
import { createWorkbenchLedgerStore } from "./workbench-ledger-service";
import { handleStructuralBlindVariant } from "./structural-blind-variant-service";

describe("structural 48h blind variant service", () => {
  it("enforces 48h gate, signed reservation, assisted zero-weight, retry rollover, and E2 lock", async () => {
    const ledger = createWorkbenchLedgerStore({ dbPath: ":memory:" });
    let now = 1_760_000_000_000;
    const deps = { ledger, nowMs: () => now };
    const reqA = new Request("http://localhost/api/opening/practice/workbench/blind-variant", { method: "POST" });

    // 1) Schedule on Device A via syncCode
    const sched = await (await handleStructuralBlindVariant(reqA, {
      action: "schedule", family: "list_unlink", problemId: "u1", syncCode: "sync_cross_01",
    }, deps)).json() as { status: string; dueAt: number };
    expect(sched.status).toBe("waiting");
    expect(sched.dueAt).toBe(now + BLIND_DELAY_MS);

    // 2) Early issue before 48h fails closed
    expect((await handleStructuralBlindVariant(reqA, {
      action: "issue", family: "list_unlink", problemId: "u1", syncCode: "sync_cross_01",
    }, deps)).status).toBe(409);

    // 3) Advance 48h and issue on Device B (no client baseline, zero-leak DTO + HMAC reservationToken)
    now += BLIND_DELAY_MS;
    const reqB = new Request("http://localhost/api/opening/practice/workbench/blind-variant", { method: "POST" });
    const issued = await (await handleStructuralBlindVariant(reqB, {
      action: "issue", family: "list_unlink", problemId: "u1", syncCode: "sync_cross_01",
    }, deps)).json() as { status: string; reservationToken: string; problem: Record<string, unknown> };
    expect(issued.status).toBe("ready");
    expect(issued.problem).not.toHaveProperty("seedHex");
    expect(issued.problem).not.toHaveProperty("instance");
    expect(issued.problem).not.toHaveProperty("identity");
    const itemId = String(issued.problem.itemId);

    // 4) Assisted submission stays ○ and rolls over nextDueAt +48h (no permanent 409 deadlock)
    const isHead = JSON.stringify(issued.problem.promptBlocks).includes("头节点 A");
    const rightAns = isHead ? ["q = head", "head = head.next", "q.next = null"] : ["q = p.next", "p.next = q.next", "q.next = null"];
    const assistedSub = await (await handleStructuralBlindVariant(reqB, {
      action: "submit", family: "list_unlink", problemId: "u1", itemId,
      reservationToken: issued.reservationToken, mutationId: "m-assisted",
      rawAnswer: rightAns, assisted: true, syncCode: "sync_cross_01",
    }, deps)).json() as { mark: string; passed: boolean; effectiveMark: string; nextDueAt: number };
    expect(assistedSub).toMatchObject({ mark: "assisted_current", passed: false, effectiveMark: "○" });
    expect(assistedSub.nextDueAt).toBe(now + BLIND_DELAY_MS);

    // 5) Advance another 48h -> new window issues cleanly and unassisted pass certifies E2 -> ● permanently
    now += BLIND_DELAY_MS;
    const issued2 = await (await handleStructuralBlindVariant(reqB, {
      action: "issue", family: "list_unlink", problemId: "u1", syncCode: "sync_cross_01",
    }, deps)).json() as { reservationToken: string; problem: { itemId: string; promptBlocks: unknown } };
    const isHead2 = JSON.stringify(issued2.problem.promptBlocks).includes("头节点 A");
    const rightAns2 = isHead2 ? ["q = head", "head = head.next", "q.next = null"] : ["q = p.next", "p.next = q.next", "q.next = null"];
    const passSub = await (await handleStructuralBlindVariant(reqB, {
      action: "submit", family: "list_unlink", problemId: "u1", itemId: issued2.problem.itemId,
      reservationToken: issued2.reservationToken, mutationId: "m-pass",
      rawAnswer: rightAns2, assisted: false, syncCode: "sync_cross_01",
    }, deps)).json() as { kind: string; mark: string; passed: boolean; effectiveMark: string };
    expect(passSub).toMatchObject({ kind: "committed", mark: "E2", passed: true, effectiveMark: "●" });

    // 6) Settled ● rejects further issue/submit (cannot downgrade)
    expect((await handleStructuralBlindVariant(reqB, {
      action: "issue", family: "list_unlink", problemId: "u1", syncCode: "sync_cross_01",
    }, deps)).status).toBe(409);
    ledger.close();
  });
});
