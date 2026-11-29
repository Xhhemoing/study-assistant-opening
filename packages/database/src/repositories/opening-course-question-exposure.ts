import { randomUUID } from "node:crypto";
import type { Scope } from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { learningError, lockWorkspaceLearningHistory } from "./opening-learning-facts";
import type { OpeningReservedExposureInput, OpeningReservedExposureResult } from "./opening-course-reserved-selection";
import { reservedArithmeticIdentity, reservedArithmeticExposureText } from "./opening-reserved-arithmetic-identity";

type Db = Sql | TransactionSql;
const protocol = "course-question-exposure-1";
const grammar = "reserved-arithmetic-3";
const descriptorSchema = z.object({ grammar: z.literal(grammar), complete: z.literal(true), expressions: z.array(z.string()), families: z.array(z.string()) }).strict();
export type CourseQuestionExposureInput = {
  surfaceKey: string; kind: "teaching" | "example" | "hint" | "presented";
  text?: string; body?: unknown; identityRefId?: string; itemVersionId?: string; sourceVersions: Record<string, number>;
};
/** Exact arithmetic only: unsupported conditions/figures must never silently disappear. */
export function extractCourseQuestionExposure(body: unknown) {
  const expressions = new Set<string>(), families = new Set<string>();
  let complete = body != null;
  function visit(value: unknown) {
    if (typeof value === "string") {
      const parsed = reservedArithmeticExposureText(value);
      if (!parsed.complete) complete = false;
      if (parsed.identity) { expressions.add(parsed.identity.expression); families.add(parsed.identity.familyId); }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") for (const [key, entry] of Object.entries(value)) {
      if (/image|figure|vector|drawing|photo|attachment/i.test(key) && entry != null && entry !== ""
        && !(Array.isArray(entry) && !entry.length)) complete = false;
      if (key === "status" && ["outcome_unknown", "pending", "streaming"].includes(String(entry))) complete = false;
      visit(entry);
    }
  }
  visit(body);
  return { grammar, complete, expressions: [...expressions].sort(), families: [...families].sort() };
}

/** Caller owns the history transaction. Store exact descriptors only, never keys or raw model output. */
export async function recordCourseQuestionExposure(tx: TransactionSql, scope: Scope, input: CourseQuestionExposureInput): Promise<void> {
  await lockWorkspaceLearningHistory(tx, scope);
  const [history] = await tx`SELECT revision FROM opening_workspace_history_revisions
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  const exact = extractCourseQuestionExposure(input.body ?? input.text);
  await tx`INSERT INTO opening_course_question_exposures(id,workspace_id,owner_user_id,surface_key,kind,identity_ref_id,
    exact_content,source_versions,item_version_id,history_revision)
    VALUES(${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${input.surfaceKey},${input.kind},${input.identityRefId ?? null},
      ${exact.complete ? tx.json(exact) : null},${tx.json(input.sourceVersions)},${input.itemVersionId ?? null},${history!.revision})
    ON CONFLICT(workspace_id,owner_user_id,surface_key) DO NOTHING`;
  const [stored] = await tx`SELECT kind,identity_ref_id,exact_content,source_versions,item_version_id
    FROM opening_course_question_exposures WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
      AND surface_key=${input.surfaceKey}`;
  if (!stored || stored.kind !== input.kind || stored.identity_ref_id !== (input.identityRefId ?? null)
    || stored.item_version_id !== (input.itemVersionId ?? null) || !isDeepStrictEqual(stored.source_versions, input.sourceVersions)
    || !isDeepStrictEqual(stored.exact_content, exact.complete ? exact : null)) {
    throw learningError("CONFLICT", "曝光重放内容与原始记录不同。");
  }
}

type Descriptor = z.infer<typeof descriptorSchema>;
type History = { descriptors: Descriptor[]; revision: string };

async function scanSurfaces(db: Db, scope: Scope) {
  const [protection] = await db`SELECT NOT EXISTS (
    SELECT 1 FROM (VALUES ('opening_sources',NULL),('opening_source_chunks','text'),('opening_source_chunks','image_object_key'),
      ('opening_problem_refs','stem_snapshot'),('opening_help_exposures',NULL),
      ('opening_learning_item_versions',NULL),('opening_course_question_exposures',NULL)) AS required(table_name,column_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE n.nspname=current_schema() AND c.relname=required.table_name AND NOT t.tgisinternal AND t.tgenabled='O'
        AND p.proname='opening_course_question_history_invalidate' AND (t.tgtype::int & 11)=11
        AND (required.column_name IS NULL OR (t.tgtype::int & 16)=16 AND
          (t.tgattr=''::int2vector OR EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid
            AND a.attname=required.column_name AND a.attnum=ANY(t.tgattr)))))
    ) AS complete`;
  if (protection?.complete !== true) return null;
  const rows = await db`SELECT 'revision:'||r.id::text AS surface,r.blocks AS body FROM library_revisions r WHERE r.workspace_id=${scope.workspaceId}
    UNION ALL SELECT 'block:'||b.id::text,b.content FROM library_blocks b WHERE b.workspace_id=${scope.workspaceId}
    UNION ALL SELECT 'item:'||v.id::text,jsonb_build_object('stem',v.stem_snapshot) FROM opening_learning_item_versions v
      WHERE v.workspace_id=${scope.workspaceId} AND v.owner_user_id=${scope.ownerUserId}
    UNION ALL SELECT 'problem:'||p.problem_id::text,jsonb_build_object('stem',p.stem_snapshot) FROM opening_problem_refs p
      WHERE p.workspace_id=${scope.workspaceId}
    UNION ALL SELECT 'turn:'||t.id::text,jsonb_build_object('text',t.text,'status',t.status,'snapshot',t.help_input_snapshot) FROM opening_turns t
      JOIN opening_conversations c ON c.id=t.conversation_id AND c.workspace_id=t.workspace_id
      WHERE c.workspace_id=${scope.workspaceId} AND c.owner_user_id=${scope.ownerUserId}
    UNION ALL SELECT 'source:'||c.id::text,jsonb_build_object('text',c.text,'image',c.image_object_key) FROM opening_source_chunks c
      JOIN opening_sources s ON s.id=c.source_id WHERE s.workspace_id=${scope.workspaceId}
    UNION ALL SELECT 'help:'||h.id::text,to_jsonb(h) FROM opening_help_exposures h WHERE h.workspace_id=${scope.workspaceId}
    UNION ALL SELECT 'card:'||c.id::text,jsonb_build_object('front',c.front,'back',c.back,'tags',c.tags,'skill',c.skill_label) FROM cards c WHERE c.workspace_id=${scope.workspaceId}
    UNION ALL SELECT 'observation:'||o.id::text,jsonb_build_object('answer',o.answer) FROM opening_learning_observations o
      WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId}
    UNION ALL SELECT 'checkpoint:'||a.id::text,a.checkpoint_json FROM opening_teaching_activities a
      WHERE a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId}`;
  const [gaps] = await db`SELECT (
    EXISTS(SELECT 1 FROM opening_privacy_exclusions WHERE workspace_id=${scope.workspaceId})
    OR EXISTS(SELECT 1 FROM opening_source_versions WHERE workspace_id=${scope.workspaceId} AND availability<>'available')
    OR EXISTS(SELECT 1 FROM opening_sources s WHERE s.workspace_id=${scope.workspaceId} AND
      (s.upload_state<>'uploaded' OR s.parse_state<>'ready' OR s.mime<>'text/plain'
       OR NOT EXISTS(SELECT 1 FROM opening_source_chunks c WHERE c.source_id=s.id AND c.source_version=s.version)))
    OR EXISTS(SELECT 1 FROM opening_exam_sprints WHERE workspace_id=${scope.workspaceId})
    OR EXISTS(SELECT 1 FROM opening_measurement_trials WHERE workspace_id=${scope.workspaceId})
    OR EXISTS(SELECT 1 FROM practice_sessions WHERE workspace_id=${scope.workspaceId})
    OR EXISTS(SELECT 1 FROM explorations WHERE workspace_id=${scope.workspaceId})
    OR EXISTS(SELECT 1 FROM opening_memories WHERE workspace_id=${scope.workspaceId})
    OR EXISTS(SELECT 1 FROM opening_problem_refs p WHERE p.workspace_id=${scope.workspaceId} AND p.stem_snapshot IS NULL)
    OR EXISTS(SELECT 1 FROM opening_help_exposures h LEFT JOIN opening_turns t ON t.id=h.turn_id AND t.workspace_id=h.workspace_id
      WHERE h.workspace_id=${scope.workspaceId} AND h.delivered=true AND h.turn_id IS NOT NULL AND t.id IS NULL)
    OR EXISTS(SELECT 1 FROM opening_learning_attempts a LEFT JOIN opening_learning_item_versions v ON v.id=a.item_version_id
      WHERE a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId} AND (v.id IS NULL OR v.stem_snapshot IS NULL))
    ) AS unknown`;
  return { surfaces: rows.map(row => {
    const key = String(row.surface);
    const inFlightTurn = key.startsWith("turn:") && (row.body?.status === "pending" || row.body?.status === "streaming");
    return { key, exact: extractCourseQuestionExposure(row.body), inFlightTurn };
  }),
    complete: gaps?.unknown === false };
}

/** Inventory previews have no write side effects. Only the issuance transaction can attest a watermark. */
export async function readCourseQuestionHistory(db: Db, scope: Scope, lock: boolean): Promise<History | null> {
  const owners = await db`SELECT id FROM workspaces WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  if (!owners.length) throw learningError("NOT_FOUND", "workspace not found");
  const [candidate] = await db`SELECT invalidated FROM opening_course_question_exposure_coverage
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND protocol=${protocol}`;
  if (!candidate || candidate.invalidated !== false) return null;
  if (lock) {
    await lockWorkspaceLearningHistory(db as TransactionSql, scope);
    const [origin] = await db`SELECT invalidated FROM opening_course_question_exposure_coverage c
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND protocol=${protocol} FOR UPDATE`;
    if (!origin || origin.invalidated !== false) return null;
  }
  const scan = await scanSurfaces(db, scope);
  if (!scan) return null;
  const [history] = await db`SELECT revision FROM opening_workspace_history_revisions
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  const revision = String(history?.revision ?? 0);
  const stored = await db`SELECT surface_key,exact_content FROM opening_course_question_exposures
    WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  const archived = stored.map(row => {
    if (!String(row.surface_key).startsWith("removed:")) return row.exact_content;
    const inputs = row.exact_content?.removedArithmeticInputs;
    return Array.isArray(inputs) && inputs.every(value => typeof value === "string")
      ? extractCourseQuestionExposure(inputs) : null;
  });
  const descriptors: Descriptor[] = [];
  let complete = scan.complete;
  for (const raw of [...archived, ...scan.surfaces.map(surface => surface.exact)]) {
    const parsed = descriptorSchema.safeParse(raw);
    if (parsed.success) descriptors.push(parsed.data);
    else complete = false;
  }
  if (lock) {
    for (const { key, exact, inFlightTurn } of scan.surfaces) {
      // An unfinished turn makes the live scan incomplete. Its trigger archives
      // any loss of evidence, while a normal completion resolves the gap.
      if (inFlightTurn) continue;
      if (stored.some(row => String(row.surface_key).startsWith(key + ":") && isDeepStrictEqual(row.exact_content, exact))) continue;
      await db`INSERT INTO opening_course_question_exposures(id,workspace_id,owner_user_id,surface_key,kind,exact_content,source_versions,history_revision)
        VALUES(${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${key + ":" + randomUUID()},'teaching',${db.json(exact)},'{}',${revision})`;
    }
    await db`UPDATE opening_course_question_exposure_coverage SET complete=${complete},history_revision=${revision},covered_surface_count=${scan.surfaces.length}
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
  }
  return complete ? { descriptors, revision } : null;
}

export async function refreshCourseQuestionExposure(tx: TransactionSql, scope: Scope): Promise<boolean> {
  return (await readCourseQuestionHistory(tx, scope, true)) !== null;
}

export function matchCourseQuestionHistory(history: History | null, text: string): OpeningReservedExposureResult {
  const exact = reservedArithmeticIdentity(text);
  if (!history || !exact) return { coverage: "unknown", exactExposed: false, familyExposed: false,
    reason: "曝光历史无可信起点、存在缺口或版本不完整" };
  return { coverage: "complete", exactExposed: history.descriptors.some(row => row.expressions.includes(exact.expression)),
    familyExposed: history.descriptors.some(row => row.families.includes(exact.familyId)), reason: null };
}

export async function readCourseQuestionExposure(db: Db, scope: Scope, input: OpeningReservedExposureInput): Promise<OpeningReservedExposureResult> {
  if ("begin" in db) return db.begin(tx => readCourseQuestionExposure(tx, scope, input));
  return matchCourseQuestionHistory(await readCourseQuestionHistory(db, scope, true), input.text);
}
