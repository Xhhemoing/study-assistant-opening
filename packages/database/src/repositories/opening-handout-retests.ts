import type { Sql } from "postgres";
import type { Scope } from "@aistudy/contracts";

type Item = { packId: string; itemId: string };
type Scheduled = Item & { title: string; dueAt: number; vaultToken: string;
  change?: { key: string; sourceAssisted: boolean } };
type FirstResult = "independent" | "missed" | "assisted" | "practice";
type Status = "ready" | "retry" | "assisted";
type Row = { pack_id: string; item_id: string; title: string; due_at: Date; state: Status };

/** One immutable deadline per versioned item. A completed row keeps an old device
 * from recreating the task, but no longer keeps the sealed exercise. */
export function handoutRetests(sql: Sql, scope: Scope) {
  const { workspaceId, ownerUserId } = scope;
  const owned = sql`workspace_id = ${workspaceId} AND owner_user_id = ${ownerUserId}`;
  const match = ({ packId, itemId }: Item) => sql`${owned} AND pack_id = ${packId} AND item_id = ${itemId}`;
  return {
    async schedule(item: Scheduled) {
      const due = new Date(item.dueAt);
      const created = await sql`INSERT INTO opening_handout_retests
          (workspace_id, owner_user_id, pack_id, item_id, title, due_at, vault_token, condition_key, source_assisted)
        VALUES (${workspaceId}, ${ownerUserId}, ${item.packId}, ${item.itemId}, ${item.title}, ${due}, ${item.vaultToken},
          ${item.change?.key ?? null}, ${item.change?.sourceAssisted ?? null})
        ON CONFLICT DO NOTHING RETURNING due_at`;
      if (created.length) return item.dueAt;
      const [old] = await sql<{ due_at: Date }[]>`SELECT due_at FROM opening_handout_retests WHERE ${match(item)}`;
      return old!.due_at.getTime();
    },
    async outstanding() {
      const rows = await sql<Row[]>`SELECT pack_id, item_id, title, due_at, state FROM opening_handout_retests
        WHERE ${owned} AND state <> 'complete' ORDER BY due_at, pack_id, item_id`;
      return rows.map(row => ({
        packId: row.pack_id, itemId: row.item_id, title: row.title, dueAt: row.due_at.getTime(), retest: row.state,
      }));
    },
    async findVault(item: Item & { dueAt: number }) {
      const [row] = await sql<{ vault_token: string }[]>`SELECT vault_token FROM opening_handout_retests
        WHERE ${match(item)} AND due_at = ${new Date(item.dueAt)} AND state <> 'complete'`;
      return row?.vault_token;
    },
    async recentResults() {
      return sql<{ title: string; itemId: string; firstAt: Date; sourceAssisted: boolean; result: FirstResult }[]>`
        SELECT title, item_id AS "itemId", first_at AS "firstAt", source_assisted AS "sourceAssisted", first_result AS result
        FROM opening_handout_retests WHERE ${owned} AND first_at IS NOT NULL ORDER BY first_at DESC LIMIT 8`;
    },
    async recordChange(item: Item, key: string, state: "retry" | "assisted" | "complete", fresh: boolean) {
      // Concurrent tabs, renamed imports and later corrections must not manufacture a first success.
      return sql.begin(async tx => {
        const rows = await tx<{ pack_id: string; item_id: string; first_result: FirstResult | null }[]>`
          SELECT pack_id, item_id, first_result FROM opening_handout_retests
          WHERE ${owned} AND condition_key = ${key} ORDER BY pack_id, item_id FOR UPDATE`;
        const task = rows.find(row => row.pack_id === item.packId && row.item_id === item.itemId);
        if (!task) return null;
        const first = task.first_result ?? (state === "assisted" ? "assisted"
          : !fresh || rows.some(row => row.first_result) ? "practice" : state === "complete" ? "independent" : "missed");
        const now = new Date();
        const updated = await tx`UPDATE opening_handout_retests SET state = ${state},
          first_at = COALESCE(first_at, ${now}), first_result = COALESCE(first_result, ${first}),
          vault_token = CASE WHEN ${state} = 'complete' THEN NULL ELSE vault_token END
          WHERE ${match(item)} AND condition_key = ${key} AND state <> 'complete' AND due_at <= ${now}
          RETURNING first_result`;
        return updated.length && !task.first_result ? first : null;
      });
    },
    async record(item: Item, state: "retry" | "assisted" | "complete") {
      await sql`UPDATE opening_handout_retests SET state = ${state},
          vault_token = CASE WHEN ${state} = 'complete' THEN NULL ELSE vault_token END
        WHERE ${match(item)} AND state <> 'complete' AND due_at <= ${new Date()}`;
    },
  };
}
