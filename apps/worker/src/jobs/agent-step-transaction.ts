import type { Sql, TransactionSql } from "postgres";
import { createOpeningJobRepository, type OpeningJobRecord } from "@aistudy/database";

export function transactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, { get(target, key, receiver) {
    if (key === "begin") return (run: (nested: TransactionSql) => Promise<unknown>) => target.savepoint(run);
    return Reflect.get(target, key, receiver);
  } }) as unknown as Sql;
}

export async function fenceAgentStepReservations(tx: TransactionSql, job: OpeningJobRecord): Promise<void> {
  const requestId = `agent-step:${job.id}`;
  await tx`UPDATE opening_budget_reservations SET outcome_unknown_at=coalesce(outcome_unknown_at, now())
    WHERE workspace_id=${job.workspaceId} AND (request_id IN (${requestId}, ${`${requestId}:fallback`})
      OR starts_with(request_id, ${`${requestId}:retry:model-`})
      OR starts_with(request_id, ${`${requestId}:round-`}))
      AND state='reserved' AND outcome_unknown_at IS NULL`;
}

export function createWorkerJobRepository(sql: Sql) {
  return {
    ...createOpeningJobRepository(sql),
    finishAgentStepUnknown: (job: OpeningJobRecord, value: unknown) => sql.begin(async tx => {
      const finished = await createOpeningJobRepository(transactionClient(tx)).finish(job.id, "outcome_unknown", value, job.claimToken);
      await fenceAgentStepReservations(tx, job);
      return finished;
    }),
  };
}
