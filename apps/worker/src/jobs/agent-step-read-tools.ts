import type { Sql, TransactionSql } from "postgres";
import { parseOptionalUuidFilter, parseRawToolArguments, type SuperAgentPassage } from "@aistudy/ai";
import {
  createCardRepository,
  createLibraryRepository,
  createOpeningMemoryRepository,
  createOpeningSourceChunksRepository,
  createScopedOpeningSystemQueryReader,
  type OpeningScope,
} from "@aistudy/database";
import { lockAgentStepSources, passageText, type AgentStepSource } from "./agent-step-sources";
import { transactionClient } from "./agent-step-transaction";

export type AgentStepReadToolContext = {
  sql: Sql;
  tx: TransactionSql;
  scope: OpeningScope;
  materialUse: "citation" | "practice";
  defaultCourseId: string | null;
  lockedSources: AgentStepSource[];
  now: Date;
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

function parseRequiredUuid(value: unknown): string | null {
  const parsed = parseOptionalUuidFilter(value);
  return parsed.ok ? parsed.value : null;
}

function noteProvenanceSafeSql(tx: TransactionSql, workspaceId: string) {
  return tx`NOT EXISTS (
    SELECT 1 FROM opening_note_provenance np
    WHERE np.workspace_id = ${workspaceId}
      AND np.document_id = d.id
      AND (
        np.context_source_refs IS NULL
        OR jsonb_typeof(np.context_source_refs) IS DISTINCT FROM 'array'
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(np.context_source_refs) = 'array' THEN np.context_source_refs ELSE '[]'::jsonb END
          ) ref
          WHERE ref ? 'sourceId' AND (
            jsonb_typeof(ref->'sourceId') IS DISTINCT FROM 'string'
            OR NOT EXISTS (
              SELECT 1 FROM opening_sources s
              WHERE s.workspace_id = np.workspace_id AND s.id::text = lower(ref->>'sourceId')
            )
            OR EXISTS (
              SELECT 1 FROM opening_privacy_exclusions e
              WHERE e.workspace_id = np.workspace_id AND e.source_id::text = lower(ref->>'sourceId')
            )
            OR EXISTS (
              SELECT 1 FROM course_asset_memberships em
              WHERE em.workspace_id = np.workspace_id
                AND em.asset_type = 'source'
                AND em.asset_id::text = lower(ref->>'sourceId')
                AND em.purpose = 'mock_exam'
            )
          )
        )
      )
  )`;
}

function extractBlockText(content: Record<string, unknown>): string {
  if (typeof content.text === "string" && content.text.trim()) return content.text.trim();
  const bn = content.blockNoteContent;
  if (typeof bn === "string" && bn.trim()) return bn.trim();
  if (Array.isArray(bn)) {
    return bn.map(part => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
        return (part as { text: string }).text;
      }
      return "";
    }).join("").trim();
  }
  return "";
}

function projectSafeConnector(raw: unknown): {
  id: string;
  protocol: string | null;
  label: string | null;
  endpointUrl: string | null;
  enabled: boolean;
  cachedCapabilities: unknown;
  lastCheckedAt: string | null;
} | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id.trim()) return null;
  return {
    id: record.id,
    protocol: typeof record.protocol === "string" ? record.protocol : null,
    label: typeof record.label === "string" ? record.label : null,
    endpointUrl: typeof record.endpointUrl === "string" ? record.endpointUrl : null,
    enabled: record.enabled !== false,
    cachedCapabilities: record.cachedCapabilities ?? null,
    lastCheckedAt: typeof record.lastCheckedAt === "string" ? record.lastCheckedAt : null,
  };
}

export async function executeAgentStepReadTool(
  ctx: AgentStepReadToolContext,
  name: string,
  rawArguments: string,
): Promise<AgentStepReadToolResult> {
  const { sql, tx, scope, materialUse, defaultCourseId, lockedSources, now } = ctx;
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
    return emptyResult(rows);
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
    return emptyResult(rows);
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
      const sourceMatches = publicChunks.filter(chunk => chunk.text.toLowerCase().includes(lowerQuery));
      if (!sourceMatches.length) continue;
      if (selectedRegion === undefined && source.region !== undefined) {
        selectedRegion = source.region;
      }
      if (!existingById.has(source.id) && !usedSources.some(existing => existing.id === source.id)) {
        usedSources.push(source);
      }
      for (const chunk of sourceMatches) {
        const boundedText = chunk.text.trim().slice(0, 1000);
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
    return emptyResult(notesResult.data);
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
      front: card.front.slice(0, 500),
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
    return emptyResult(rows);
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
    return emptyResult(loaded.memories.slice(0, 50).map(memory => ({
      id: memory.id,
      course_id: memory.courseId ?? null,
      kind: memory.kind,
      text: memory.text.slice(0, 1000),
      created_at: memory.createdAt,
      updated_at: memory.updatedAt,
    })));
  }

  if (name === "get_course_detail") {
    const courseId = parseRequiredUuid(args.courseId);
    if (!courseId) return emptyResult(null);
    const [course] = await tx`
      SELECT id, title, description, created_at
      FROM courses
      WHERE id = ${courseId}::uuid
        AND workspace_id = ${scope.workspaceId}
        AND archived_at IS NULL
      LIMIT 1`;
    if (!course) return emptyResult(null);
    const materials = await tx`
      SELECT s.id, s.name, s.mime, s.parse_state, m.role, m.purpose
      FROM course_asset_memberships m
      JOIN opening_sources s
        ON s.id = m.asset_id
       AND s.workspace_id = m.workspace_id
       AND s.upload_state = 'uploaded'
      WHERE m.workspace_id = ${scope.workspaceId}
        AND m.course_id = ${courseId}::uuid
        AND m.asset_type = 'source'
        AND m.purpose IS DISTINCT FROM 'mock_exam'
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
      ORDER BY m.sort_order ASC, s.created_at DESC
      LIMIT 50`;
    const notes = await tx`
      SELECT d.id, d.title
      FROM course_asset_memberships m
      JOIN library_documents d
        ON d.id = m.asset_id
       AND d.workspace_id = m.workspace_id
       AND d.deleted_at IS NULL
      WHERE m.workspace_id = ${scope.workspaceId}
        AND m.course_id = ${courseId}::uuid
        AND m.asset_type = 'document'
        AND ${noteProvenanceSafeSql(tx, scope.workspaceId)}
      ORDER BY m.sort_order ASC, d.updated_at DESC
      LIMIT 50`;
    const goals = await tx`
      SELECT id, kind, target_date, weekly_minutes, learning_mode, lifecycle, success_criteria
      FROM course_goals
      WHERE workspace_id = ${scope.workspaceId}
        AND course_id = ${courseId}::uuid
        AND archived_at IS NULL
        AND active = true
      ORDER BY priority DESC, updated_at DESC
      LIMIT 20`;
    const requirements = await tx`
      SELECT id, title, mandatory
      FROM course_requirements
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND course_id = ${courseId}::uuid
        AND lifecycle = 'active'
      ORDER BY position ASC, id ASC
      LIMIT 50`;
    return emptyResult({ course, materials, notes, goals, requirements });
  }

  if (name === "list_learning_goals") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult([]);
    const rows = await tx`
      SELECT id, course_id, kind, target_date, weekly_minutes, learning_mode, lifecycle, success_criteria
      FROM course_goals
      WHERE workspace_id = ${scope.workspaceId}
        AND archived_at IS NULL
        AND (${courseFilter.value}::uuid IS NULL OR course_id = ${courseFilter.value}::uuid)
      ORDER BY priority DESC, updated_at DESC
      LIMIT 50`;
    return emptyResult(rows);
  }

  if (name === "get_material_detail") {
    const sourceId = parseRequiredUuid(args.sourceId);
    if (!sourceId) return emptyResult(null);
    const [row] = await tx`
      SELECT s.id, s.name, s.mime, s.bytes, s.version, s.upload_state, s.parse_state, s.processing_policy
      FROM opening_sources s
      WHERE s.workspace_id = ${scope.workspaceId}
        AND s.id = ${sourceId}::uuid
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
      LIMIT 1`;
    if (!row) return emptyResult(null);
    if (row.parse_state !== "ready" || row.processing_policy === "read_only") {
      return emptyResult({ ...row, chunkCount: 0, previewChunks: [] });
    }

    const eligible = await lockAgentStepSources(tx, scope, [sourceId], {}, lockedSources, true);
    const source = eligible.find(item => item.id === sourceId);
    const pinnedRegion = lockedSources.find(item => item.region !== undefined)?.region;
    const regionAllowed = !source || pinnedRegion === undefined || source.region === pinnedRegion;
    if (!source || !regionAllowed) {
      return emptyResult({ ...row, chunkCount: 0, previewChunks: [] });
    }
    const chunksRepo = createOpeningSourceChunksRepository(transactionClient(tx));
    const publicChunks = await chunksRepo.listChunksAtVersion(scope, source.id, source.version);
    const selectedChunks = publicChunks.slice(0, 6);
    const preview = selectedChunks.map(chunk => {
      const excerpt = chunk.text.trim().slice(0, 500);
      return { id: chunk.id, page: chunk.page, slideLabel: chunk.slideLabel ?? null, excerpt };
    });
    const addedSources = lockedSources.some(existing => existing.id === source.id) ? [] : [source];
    const addedPassages: SuperAgentPassage[] = selectedChunks.map(chunk => ({
      id: chunk.id,
      sourceId: source.id,
      sourceVersion: source.version,
      label: source.label,
      page: chunk.page,
      text: passageText(chunk.text),
    }));
    return {
      payload: { ...row, chunkCount: publicChunks.length, previewChunks: preview },
      addedSources,
      addedPassages,
    };
  }

  if (name === "read_note") {
    const noteId = parseRequiredUuid(args.noteId);
    if (!noteId) return emptyResult(null);
    const [allowed] = await tx`
      SELECT d.id, d.title
      FROM library_documents d
      WHERE d.id = ${noteId}::uuid
        AND d.workspace_id = ${scope.workspaceId}
        AND d.deleted_at IS NULL
        AND ${noteProvenanceSafeSql(tx, scope.workspaceId)}
      LIMIT 1`;
    if (!allowed) return emptyResult(null);
    const libraryRepo = createLibraryRepository(transactionClient(tx));
    const doc = await libraryRepo.getDocument({
      workspaceId: scope.workspaceId,
      documentId: noteId,
      redactAnswerKeys: true,
    });
    const tagRows = await tx`
      SELECT value
      FROM library_properties
      WHERE workspace_id = ${scope.workspaceId}
        AND subject_type = 'document'
        AND subject_id = ${noteId}::uuid
        AND key = 'tags'
      LIMIT 1`;
    const rawTags = tagRows[0]?.value;
    const tags = Array.isArray(rawTags) ? rawTags.filter((tag): tag is string => typeof tag === "string") : [];
    const blocksText = doc.blocks
      .map(block => extractBlockText(block.content))
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 8000);
    return emptyResult({ id: doc.id, title: doc.title, tags, blocksText });
  }

  if (name === "get_review_summary") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult({ totalActive: 0, dueNow: 0, dueWithin24h: 0, sampleDuePrompts: [] });
    const cardsRepo = createCardRepository(transactionClient(tx));
    const activeCards = (await cardsRepo.listCards({
      workspaceId: scope.workspaceId,
      ownerUserId: scope.ownerUserId,
    })).filter(card => !card.archived && (!courseFilter.value || card.courseId === courseFilter.value));
    if (!activeCards.length) {
      return emptyResult({ totalActive: 0, dueNow: 0, dueWithin24h: 0, sampleDuePrompts: [] });
    }
    const cardIds = activeCards.map(card => card.id);
    const stateRows = await tx`
      SELECT card_id, due_at
      FROM card_review_states
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND card_id = ANY(${cardIds}::uuid[])`;
    const dueById = new Map(stateRows.map(row => [String(row.card_id), row.due_at as Date | string | null]));
    const nowMs = now.getTime();
    const soonMs = nowMs + 24 * 60 * 60 * 1000;
    let dueNow = 0;
    let dueWithin24h = 0;
    const dueCards: Array<{ id: string; front: string; dueAt: string; courseId: string | null; dueMs: number }> = [];
    for (const card of activeCards) {
      const rawDue = dueById.get(card.id);
      if (!rawDue) continue;
      const dueMs = Date.parse(String(rawDue));
      if (!Number.isFinite(dueMs)) continue;
      if (dueMs <= nowMs) dueNow += 1;
      if (dueMs <= soonMs) {
        dueWithin24h += 1;
        dueCards.push({
          id: card.id,
          front: card.front.slice(0, 300),
          dueAt: new Date(dueMs).toISOString(),
          courseId: card.courseId ?? null,
          dueMs,
        });
      }
    }
    dueCards.sort((left, right) => left.dueMs - right.dueMs);
    // Strictly omit `back` answer keys.
    return emptyResult({
      totalActive: activeCards.length,
      dueNow,
      dueWithin24h,
      sampleDuePrompts: dueCards.slice(0, 10).map(({ id, front, dueAt, courseId }) => ({ id, front, dueAt, courseId })),
    });
  }

  if (name === "get_error_ledger") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult({ recentErrors: [], activeEscalations: [], pendingRetests: [] });
    const recentErrors = await tx`
      SELECT head.id, head.course_id, head.skill_label, head.requirement_key, head.occurred_at, head.evidence_verdict, head.assistance
      FROM opening_learning_observations head
      WHERE head.workspace_id = ${scope.workspaceId}
        AND head.owner_user_id = ${scope.ownerUserId}
        AND head.outcome = 'incorrect'
        AND head.revision_kind IS DISTINCT FROM 'retract'
        AND (${courseFilter.value}::uuid IS NULL OR head.course_id = ${courseFilter.value}::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM opening_learning_observations root
          WHERE root.id = COALESCE(head.root_observation_id, head.id)
            AND root.effective_head_id IS NOT NULL
            AND root.effective_head_id <> head.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = head.workspace_id AND e.source_id = ANY(head.source_ids)
        )
      ORDER BY head.occurred_at DESC, head.id DESC
      LIMIT 15`;
    const activeEscalations = await tx`
      SELECT id, course_id, target_key, target_label, status, category, stage, consecutive_failures, redacted_summary, recommended_action, updated_at
      FROM opening_tutor_anomaly_escalations esc
      WHERE esc.workspace_id = ${scope.workspaceId}
        AND esc.learner_user_id = ${scope.ownerUserId}
        AND esc.status IN ('pending_probe', 'escalated', 'acknowledged')
        AND (${courseFilter.value}::uuid IS NULL OR esc.course_id = ${courseFilter.value}::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e
          WHERE e.workspace_id = esc.workspace_id AND e.source_id = ANY(esc.source_ids)
        )
      ORDER BY esc.updated_at DESC, esc.id DESC
      LIMIT 15`;
    const pendingRetests = await tx`
      SELECT id, course_id, skill_label, requirement_key, status, not_before_at, recommended_at, deadline_at, reason
      FROM opening_retest_activities
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
        AND status IN ('proposed', 'accepted', 'in_progress')
        AND (${courseFilter.value}::uuid IS NULL OR course_id = ${courseFilter.value}::uuid)
      ORDER BY COALESCE(recommended_at, deadline_at, created_at) ASC
      LIMIT 15`;
    return emptyResult({ recentErrors, activeEscalations, pendingRetests });
  }

  if (name === "get_explanation_profile") {
    const [row] = await tx`
      SELECT ai_settings->'explanationProfile' AS explanation_profile,
        assessment_enabled, retest_suggestions_enabled, auto_grade_on_save
      FROM workspace_preferences
      WHERE workspace_id = ${scope.workspaceId}
      LIMIT 1`;
    return emptyResult({
      explanationProfile: row?.explanation_profile ?? null,
      assessmentEnabled: row?.assessment_enabled ?? null,
      retestSuggestionsEnabled: row?.retest_suggestions_enabled ?? null,
      autoGradeOnSave: row?.auto_grade_on_save ?? null,
    });
  }

  if (name === "list_external_connections") {
    const connections = await tx`
      SELECT id, kind, label, state, last_success_at
      FROM opening_connections
      WHERE workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
      ORDER BY updated_at DESC
      LIMIT 50`;
    const [prefsRow] = await tx`
      SELECT ai_settings->'protocolBridge'->'connectors' AS connectors
      FROM workspace_preferences
      WHERE workspace_id = ${scope.workspaceId}
      LIMIT 1`;
    const rawConnectors = Array.isArray(prefsRow?.connectors) ? prefsRow.connectors : [];
    const protocolConnectors = rawConnectors
      .map(projectSafeConnector)
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .slice(0, 50);
    return emptyResult({ connections, protocolConnectors });
  }

  if (name === "get_learner_state_summary") {
    const courseFilter = parseOptionalUuidFilter(args.courseId);
    if (!courseFilter.ok) return emptyResult({ learnerState: [] });
    const reader = createScopedOpeningSystemQueryReader(sql, scope, {
      purpose: "system_record_lookup",
      now: () => now,
    });
    const signal = new AbortController().signal;
    const learnerStateResult = await reader(
      {
        name: "learner_state",
        arguments: { ...(courseFilter.value ? { courseId: courseFilter.value } : {}), limit: 10 },
      },
      signal,
    );
    if (courseFilter.value) {
      return emptyResult({ learnerState: learnerStateResult.data });
    }
    const examSprintResult = await reader(
      { name: "exam_sprint", arguments: {} },
      signal,
    );
    return emptyResult({ learnerState: learnerStateResult.data, examSprint: examSprintResult.data });
  }

  return emptyResult({ error: "unknown read tool" });
}
