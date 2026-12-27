import type { Sql } from "postgres";
import type { Scope } from "@aistudy/contracts";

type Item = { packId: string; itemId: string };
type Scheduled = Item & { title: string; dueAt: number; vaultToken: string };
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
          (workspace_id, owner_user_id, pack_id, item_id, title, due_at, vault_token)
        VALUES (${workspaceId}, ${ownerUserId}, ${item.packId}, ${item.itemId}, ${item.title}, ${due}, ${item.vaultToken})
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
    async record(item: Item, state: "retry" | "assisted" | "complete") {
      await sql`UPDATE opening_handout_retests SET state = ${state},
          vault_token = CASE WHEN ${state} = 'complete' THEN NULL ELSE vault_token END
        WHERE ${match(item)} AND state <> 'complete' AND due_at <= ${new Date()}`;
    },
  };
}
