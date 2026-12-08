import type { Sql, TransactionSql } from "postgres";
import { parseOptionalUuidFilter, parseRawToolArguments, type SuperAgentPassage } from "@aistudy/ai";
import {
  createCardRepository,
  createOpeningMemoryRepository,
  createOpeningSourceChunksRepository,
  createScopedOpeningSystemQueryReader,
  type OpeningScope,
} from "@aistudy/database";
import { lockAgentStepSources, type AgentStepSource } from "./agent-step-sources";
import { transactionClient } from "./agent-step-transaction";
import { sealTextWithState } from "./parse-source";

export type AgentStepReadToolContext = {
  sql: Sql;
  tx: TransactionSql;
  scope: OpeningScope;
  materialUse: "citation" | "practice";
  defaultCourseId: string | null;
  lockedSources: AgentStepSource[];
  now: Date;
  sealSession?: boolean;
  requestHeaders?: Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
};

export type AgentStepReadToolResult = {
  payload: unknown;
  addedSources: AgentStepSource[];
  addedPassages: SuperAgentPassage[];
};

const emptyResult = (payload: unknown): AgentStepReadToolResult => ({
  payload,
  addedSources: [],
  addedPassages: [],
});

const FORBIDDEN_ANSWER_KEY_RE =
  /^(?:back|answer|answers|reference_?answer|blind_?quiz_?reference|quiz_?references?|correct_?choice(?:_?index)?|solution|solutions|explanation|answer_?key)$/iu;

const INLINE_ANSWER_TAIL_RE =
  /(?:^|\r?\n|[ \t]+)(?:【\s*(?:参考答案|标准答案|正确答案|答案|解答|详解|解析)\s*】|(?:Reference\s+Answer|Official\s+Answer|Correct\s+Answer|Answer\s+Key|Answer|Solution|参考答案|标准答案|正确答案|答案|解答|解析)[ \t]*[:：])[\s\S]*$/imu;

export function isSealSessionHeaders(
  headers:
    | Headers
    | Readonly<Record<string, string | readonly string[] | undefined>>
    | null
    | undefined,
): boolean {
  if (!headers) return false;
  let raw: string | readonly string[] | null | undefined;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    raw = headers.get("x-seal-session");
  } else if (typeof (headers as { get?: unknown }).get === "function") {
    raw = (headers as { get(name: string): string | null }).get("x-seal-session");
  } else {
    const record = headers as Readonly<Record<string, string | readonly string[] | undefined>>;
    for (const [key, val] of Object.entries(record)) {
      if (key.toLowerCase() === "x-seal-session") {
        raw = val;
        break;
      }
    }
  }
  if (typeof raw === "string") {
    return raw.split(",").some((part) => part.trim() === "1");
  }
  if (Array.isArray(raw)) {
    return raw.some((entry) =>
      String(entry)
        .split(",")
        .some((part) => part.trim() === "1"),
    );
  }
  return false;
}

type SealParserState = Parameters<typeof sealTextWithState>[1];

function stripInlineAnswersFromText(rawText: string, state?: SealParserState): string {
  if (!rawText) return rawText;
  const parserSealed = sealTextWithState(
    rawText,
    state ?? {
      mode: "none",
      inWorkedExample: false,
      afterAllSealedPage: false,
    },
  );
  return parserSealed.replace(INLINE_ANSWER_TAIL_RE, "").trim();
}

function stripAnswerKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripAnswerKeysDeep);
  }
  if (!value || typeof value !== "object" || value instanceof Date) {
    return value;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_ANSWER_KEY_RE.test(key)) continue;
    clean[key] = stripAnswerKeysDeep(entry);
  }
  return clean;
}

export async function executeAgentStepReadTool(
  ctx: AgentStepReadToolContext,
  name: string,
  rawArguments: string,
): Promise<AgentStepReadToolResult> {
  const { sql, tx, scope, materialUse, defaultCourseId, lockedSources, now } = ctx;
  const sealSessionActive = Boolean(ctx.sealSession || isSealSessionHeaders(ctx.requestHeaders));
  const args = parseRawToolArguments(rawArguments);
  if (!args) return emptyResult([]);

  if (name === "list_courses") {
    const rows = await tx`
      SELECT c.id, c.title, c.description, COUNT(DISTINCT s.id)::int AS material_count
      FROM courses c
      LEFT JOIN course_asset_memberships m
        ON m.workspace_id = c.workspace_id
       AND m.course_id = c.id
       AND m.asset_type = 'source'
      LEFT JOIN opening_sources s
        ON s.id = m.asset_id
       AND s.workspace_id = c.workspace_id
       AND s.upload_state = 'uploaded'
       AND NOT EXISTS (
         SELECT 1 FROM opening_privacy_exclusions e
         WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM opening_source_versions v
         WHERE v.workspace_id = s.workspace_id
           AND v.source_id = s.id
           AND v.version = s.version
           AND v.availability <> 'available'
       )
       AND NOT EXISTS (
         SELECT 1 FROM course_asset_memberships em
         WHERE em.workspace_id = s.workspace_id
           AND em.asset_type = 'source'
           AND em.asset_id = s.id
           AND em.purpose = 'mock_exam'
       )
      WHERE c.workspace_id = ${scope.workspaceId}
        AND c.archived_at IS NULL
      GROUP BY c.id
      ORDER BY c.title
      LIMIT 50`;
    return emptyResult(sealSessionActive ? stripAnswerKeysDeep(rows) : rows);
  }

  if (name === "list_materials") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult([]);
    const rows = await tx`
      SELECT s.id, s.name, s.mime, s.version, s.parse_state, s.created_at,
        EXISTS (
          SELECT 1 FROM course_asset_memberships m
          WHERE m.workspace_id = s.workspace_id
            AND m.asset_type = 'source'
            AND m.asset_id = s.id
            AND (${courseFilter.value}::uuid IS NULL OR m.course_id = ${courseFilter.value}::uuid)
        ) AS attached
      FROM opening_sources s
      WHERE s.workspace_id = ${scope.workspaceId}
        AND s.upload_state = 'uploaded'
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM opening_source_versions v
          WHERE v.workspace_id = s.workspace_id
            AND v.source_id = s.id
            AND v.version = s.version
            AND v.availability <> 'available'
        )
        AND NOT EXISTS (
          SELECT 1 FROM course_asset_memberships em
          WHERE em.workspace_id = s.workspace_id
            AND em.asset_type = 'source'
            AND em.asset_id = s.id
            AND em.purpose = 'mock_exam'
        )
        AND (${courseFilter.value}::uuid IS NULL OR EXISTS (
          SELECT 1 FROM course_asset_memberships m
          WHERE m.workspace_id = s.workspace_id
            AND m.asset_type = 'source'
            AND m.asset_id = s.id
            AND m.course_id = ${courseFilter.value}::uuid
        ))
      ORDER BY s.created_at DESC
      LIMIT 50`;
    return emptyResult(sealSessionActive ? stripAnswerKeysDeep(rows) : rows);
  }

  if (name === "search_material_content") {
    if (typeof args.query !== "string") return emptyResult([]);
    const query = args.query.slice(0, 200).trim();
    const sourceFilter = parseOptionalUuidFilter(args.sourceId);
    if (!query || !sourceFilter.ok) return emptyResult([]);

    // Candidate selection inspects opening_sources metadata only; lock all eligible
    // candidate IDs once in global id ASC order (deadlock-free with FOR SHARE readers),
    // then lazily scan public chunks in newest-first order until 20 matches are found.
    const candidateRows = await tx`
      SELECT s.id
      FROM opening_sources s
      WHERE s.workspace_id = ${scope.workspaceId}
        AND s.upload_state = 'uploaded'
        AND s.parse_state = 'ready'
        AND (${sourceFilter.value}::uuid IS NULL OR s.id = ${sourceFilter.value}::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM opening_source_versions v
          WHERE v.workspace_id = s.workspace_id
            AND v.source_id = s.id
            AND v.version = s.version
            AND v.availability <> 'available'
        )
        AND NOT EXISTS (
          SELECT 1 FROM course_asset_memberships em
          WHERE em.workspace_id = s.workspace_id
            AND em.asset_type = 'source'
            AND em.asset_id = s.id
            AND em.purpose = 'mock_exam'
        )
      ORDER BY s.updated_at DESC, s.id DESC`;
    const orderedIds = [...new Set(candidateRows.map(row => String(row.id)))];
    if (!orderedIds.length) return emptyResult([]);

    const existingById = new Map(lockedSources.map(source => [source.id, source]));
    const pinnedRegion = lockedSources.find(source => source.region !== undefined)?.region;
    let selectedRegion = pinnedRegion;
    const eligible = await lockAgentStepSources(tx, scope, [...orderedIds].sort(), {}, lockedSources, true);
    const eligibleById = new Map(eligible.map(source => [source.id, source]));

    const chunksRepo = createOpeningSourceChunksRepository(transactionClient(tx));
    const lowerQuery = query.toLowerCase();
    const matches: Array<{ id: string; source_id: string; page: number | null; excerpt: string; name: string }> = [];
    const usedSources: AgentStepSource[] = [];
    const usedPassages: SuperAgentPassage[] = [];

    for (const sourceId of orderedIds) {
      const source = eligibleById.get(sourceId);
      if (!source) continue;
      if (selectedRegion !== undefined && source.region !== selectedRegion) continue;
      const publicChunks = await chunksRepo.listChunksAtVersion(scope, source.id, source.version);
      const sourceSealState: SealParserState = {
        mode: "none",
        inWorkedExample: false,
        afterAllSealedPage: false,
      };
      const sourceMatches = publicChunks
        .map((chunk) => ({
          chunk,
          effectiveText: sealSessionActive
            ? stripInlineAnswersFromText(chunk.text, sourceSealState)
            : chunk.text,
        }))
        .filter(({ effectiveText }) => effectiveText.length > 0 && effectiveText.toLowerCase().includes(lowerQuery));
      if (!sourceMatches.length) continue;
      if (selectedRegion === undefined && source.region !== undefined) {
        selectedRegion = source.region;
      }
      if (!existingById.has(source.id) && !usedSources.some(existing => existing.id === source.id)) {
        usedSources.push(source);
      }
      for (const { chunk, effectiveText } of sourceMatches) {
        const boundedText = effectiveText.trim().slice(0, 1000);
        matches.push({
          id: chunk.id,
          source_id: source.id,
          page: chunk.page,
          excerpt: boundedText,
          name: source.label,
        });
        usedPassages.push({
          id: chunk.id,
          sourceId: source.id,
          sourceVersion: source.version,
          label: source.label,
          page: chunk.page,
          text: boundedText,
        });
        if (matches.length >= 20) break;
      }
      if (matches.length >= 20) break;
    }
    return { payload: matches, addedSources: usedSources, addedPassages: usedPassages };
  }

  if (name === "list_notes") {
    // Route through the scoped system-query reader so opening_note_provenance and
    // deleted/AI-excluded source fences match opening-system-query-records.ts exactly.
    const reader = createScopedOpeningSystemQueryReader(sql, scope, {
      purpose: "system_record_lookup",
      now: () => now,
    });
    const notesResult = await reader(
      { name: "notes", arguments: { limit: 10, offset: 0 } },
      new AbortController().signal,
    );
    if (!sealSessionActive) {
      return emptyResult(notesResult.data);
    }
    // Under X-Seal-Session: 1, withhold note body/excerpt/summary/markdown/answer fields across arrays or wrapped payloads.
    const NOTE_BODY_KEYS = new Set([
      "content",
      "body",
      "blocks",
      "excerpt",
      "text",
      "summary",
      "markdown",
      "html",
    ]);
    const stripNoteObject = (entry: unknown): unknown => {
      if (Array.isArray(entry)) return entry.map(stripNoteObject);
      if (!entry || typeof entry !== "object" || entry instanceof Date) return entry;
      const stripped = stripAnswerKeysDeep(entry) as Record<string, unknown>;
      let withheld = false;
      for (const [k, v] of Object.entries(stripped)) {
        if (NOTE_BODY_KEYS.has(k.toLowerCase())) {
          delete stripped[k];
          withheld = true;
        } else if (Array.isArray(v) || (v && typeof v === "object")) {
          stripped[k] = stripNoteObject(v);
        }
      }
      return withheld ? { ...stripped, contentWithheld: true } : stripped;
    };
    const sanitizedNotes = stripNoteObject(notesResult.data);
    return emptyResult(sanitizedNotes);
  }

  if (name === "list_review_cards") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult([]);
    const cardsRepo = createCardRepository(transactionClient(tx));
    const readableCards = (await cardsRepo.listCards({
      workspaceId: scope.workspaceId,
      ownerUserId: scope.ownerUserId,
    })).filter(card => !card.archived && (!courseFilter.value || card.courseId === courseFilter.value));
    if (!readableCards.length) return emptyResult([]);

    const cardIds = readableCards.map(card => card.id);
    const stateRows = await tx`
      SELECT card_id, due_at
      FROM card_review_states
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND card_id = ANY(${cardIds}::uuid[])`;
    const dueById = new Map(stateRows.map(row => [String(row.card_id), row.due_at as Date | string | null]));
    const sorted = [...readableCards].sort((left, right) => {
      const leftDue = dueById.get(left.id);
      const rightDue = dueById.get(right.id);
      if (leftDue && rightDue) return Date.parse(String(leftDue)) - Date.parse(String(rightDue));
      if (leftDue) return -1;
      if (rightDue) return 1;
      return Date.parse(String(right.createdAt)) - Date.parse(String(left.createdAt));
    }).slice(0, 50);

    // Return prompt metadata and due state without answer keys (`back`) to prevent answer-key leakage.
    return emptyResult(sorted.map(card => ({
      id: card.id,
      front: (sealSessionActive ? stripInlineAnswersFromText(card.front) : card.front).slice(0, 500),
      course_id: card.courseId ?? null,
      tags: card.tags,
      due_at: dueById.get(card.id) ?? null,
    })));
  }

  if (name === "get_today_plan") {
    const rows = await tx`
      SELECT id, title, minutes, status, course_id, not_before
      FROM opening_tasks
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND (not_before IS NULL OR not_before <= now())
      ORDER BY status, priority DESC, created_at
      LIMIT 50`;
    return emptyResult(sealSessionActive ? stripAnswerKeysDeep(rows) : rows);
  }

  if (name === "list_memories") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult([]);
    const memoriesRepo = createOpeningMemoryRepository(transactionClient(tx), { now: () => now });
    const loaded = await memoriesRepo.listContext(
      scope,
      now.toISOString(),
      courseFilter.value ?? defaultCourseId,
      materialUse,
    );
    const items = loaded.memories
      .slice(0, 50)
      .map(memory => ({
        id: memory.id,
        course_id: memory.courseId ?? null,
        kind: memory.kind,
        text: (sealSessionActive ? stripInlineAnswersFromText(memory.text) : memory.text).slice(0, 1000),
        created_at: memory.createdAt,
        updated_at: memory.updatedAt,
      }))
      .filter(item => !sealSessionActive || item.text.length > 0);
    return emptyResult(items);
  }

  return emptyResult({ error: "unknown read tool" });
}
