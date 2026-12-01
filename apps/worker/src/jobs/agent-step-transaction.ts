import type { Sql, TransactionSql } from "postgres";

export function transactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, { get(target, key, receiver) {
    if (key === "begin") return (run: (nested: TransactionSql) => Promise<unknown>) => target.savepoint(run);
    return Reflect.get(target, key, receiver);
  } }) as unknown as Sql;
}
