import { describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import { createOpeningAdaptivePrefsRepository } from "./opening-adaptive-prefs";

const scope = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};

function createFakeAdaptivePrefsSql(initialStored: unknown = null) {
  let storedAdaptivePlanning: unknown = initialStored;

  const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join(" ").replace(/\s+/g, " ").trim();
    if (text.startsWith("SELECT p.adaptive_planning FROM workspaces w")) {
      return [{ adaptive_planning: storedAdaptivePlanning }];
    }
    if (text.startsWith("SELECT id FROM workspaces WHERE id")) {
      return [{ id: scope.workspaceId }];
    }
    if (text.startsWith("INSERT INTO opening_workspace_history_revisions")) {
      return [];
    }
    if (text.startsWith("SELECT revision FROM opening_workspace_history_revisions")) {
      return [{ revision: 0 }];
    }
    if (text.startsWith("SELECT adaptive_planning FROM workspace_preferences")) {
      return storedAdaptivePlanning == null ? [] : [{ adaptive_planning: storedAdaptivePlanning }];
    }
    if (text.startsWith("INSERT INTO workspace_preferences (workspace_id, adaptive_planning)")) {
      storedAdaptivePlanning = values[1];
      return [];
    }
    if (text.includes("FROM course_goals g")) {
      return [];
    }
    throw new Error(`Unexpected SQL in test: ${text}`);
  };

  const sql = Object.assign(query, {
    json: (value: unknown) => value,
    begin: async <T>(cb: (tx: unknown) => Promise<T>) => cb(sql),
  }) as unknown as Sql;

  return { sql, readRaw: () => storedAdaptivePlanning };
}

describe("opening-adaptive-prefs todaySnooze persistence", () => {
  it("deduplicates snoozed cards, supports unsnooze, prunes to <= 7 dates, and preserves across patches", async () => {
    const { sql } = createFakeAdaptivePrefsSql();
    const repo = createOpeningAdaptivePrefsRepository(sql);

    await repo.patch(scope, {
      todaySnooze: { date: "2026-12-06", cardId: "due-reviews", snoozed: true },
    });
    const afterDuplicate = await repo.patch(scope, {
      todaySnooze: { date: "2026-12-06", cardId: "due-reviews", snoozed: true },
    });
    expect(afterDuplicate.prefs.todaySnoozedCards).toEqual({
      "2026-12-06": ["due-reviews"],
    });

    // Unrelated patch preserves todaySnoozedCards
    const afterAutonomy = await repo.patch(scope, { autonomy: "coach" });
    expect(afterAutonomy.prefs.autonomy).toBe("coach");
    expect(afterAutonomy.prefs.todaySnoozedCards).toEqual({
      "2026-12-06": ["due-reviews"],
    });

    // Pruning keeps only the 7 most recent YYYY-MM-DD keys
    for (const date of [
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
    ]) {
      await repo.patch(scope, {
        todaySnooze: { date, cardId: `card-${date}`, snoozed: true },
      });
    }
    const afterPrune = await repo.get(scope);
    expect(Object.keys(afterPrune.prefs.todaySnoozedCards ?? {})).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);

    // Unsnoozing removes cardId and drops empty date keys
    const afterUnsnooze = await repo.patch(scope, {
      todaySnooze: { date: "2026-12-06", cardId: "due-reviews", snoozed: false },
    });
    expect(afterUnsnooze.prefs.todaySnoozedCards?.["2026-12-06"]).toBeUndefined();
  });
});
