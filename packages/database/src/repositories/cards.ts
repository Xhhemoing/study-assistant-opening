import { captureOpeningObservationCardOrigin } from "./opening-card-drafts";
import { admitLearningSources, lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { parseNoteContextSourceRefs } from "./opening-context-provenance";
import { createInitialState } from "@aistudy/domain";
import {
  REVIEW_STAGING_TAG,
  buildAdmittedDayTag,
  isReservedStagingSystemTag,
  type AdmitStagingCardsResponse,
  type StagingDiscipline,
  type StagingInboxSummary,
} from "@aistudy/domain/srs/offline-lease-bridge";
import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import * as cardsOps from "./cards-ops";
import {
  assertWorkspaceOwner,
  listCardQueue,
  listWorkspaceCards,
  loadCard,
  writeState,
} from "./cards-ops";
import { gradeCard } from "./cards-grade";
import { CardRepositoryError, mapCard, mapState, type CardRecord, type CardRepository, type Row } from "./cards-types";

export {
  CardRepositoryError,
  type CardErrorCode,
  type CardQueueEntry,
  type CardRecord,
  type CardRepository,
  type CardStateRecord,
} from "./cards-types";

export type CardStagingCreateOptions = {
  stageInInbox?: boolean;
  enforceDailyCap?: boolean;
  discipline?: StagingDiscipline;
  now?: Date;
  timeZone?: string | null;
};

export type CardStagingRepository = Omit<CardRepository, "createCard"> & {
  createCard(input: Parameters<CardRepository["createCard"]>[0] & CardStagingCreateOptions): Promise<CardRecord>;
  getStagingSummary(input: {
    workspaceId: string;
    ownerUserId: string;
    discipline?: StagingDiscipline;
    now?: Date;
    timeZone?: string | null;
  }): Promise<StagingInboxSummary>;
  admitStagingCards(input: {
    workspaceId: string;
    ownerUserId: string;
    clientKey: string;
    discipline?: StagingDiscipline;
    maxCards?: number;
    now?: Date;
    timeZone?: string | null;
  }): Promise<AdmitStagingCardsResponse>;
};

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

export function createCardRepository(sql: Sql): CardStagingRepository {
  return {
    async createCard(input) {
      await assertWorkspaceOwner(sql, input.workspaceId, input.ownerUserId);
      const cardId = input.cardId ?? randomUUID();
      const createdNow = input.now ?? new Date();
      try {
        return await sql.begin(async (tx) => {
          const client = tx as Sql;
          const scope = { workspaceId: input.workspaceId, ownerUserId: input.ownerUserId };
          await lockWorkspaceLearningHistory(tx, scope);
          let sourceIds = input.observationId ? (await captureOpeningObservationCardOrigin(tx, scope, input.observationId)).sourceIds : [];
          if (input.sourceDocumentId) {
            const [document] = await tx`SELECT d.id,np.document_id AS provenance_id,np.context_source_refs FROM library_documents d
              LEFT JOIN opening_note_provenance np ON np.document_id=d.id AND np.workspace_id=d.workspace_id
              WHERE d.id=${input.sourceDocumentId} AND d.workspace_id=${input.workspaceId} AND d.deleted_at IS NULL FOR SHARE OF d`;
            if (!document) throw new CardRepositoryError("NOT_FOUND", "source note not found");
            if (document.provenance_id) {
              const refs = parseNoteContextSourceRefs(document.context_source_refs);
              if (!refs) throw new CardRepositoryError("VALIDATION", "source note provenance unavailable");
              sourceIds = [...new Set([...sourceIds, ...refs.map(ref => ref.sourceId)])].sort();
            }
          }
          if (sourceIds.length > 32) throw new CardRepositoryError("VALIDATION", "card source lineage exceeds 32 materials");
          await admitLearningSources(tx, scope, sourceIds);
          if (input.courseId) {
            const courses = await client`SELECT id FROM courses WHERE id=${input.courseId}
              AND workspace_id=${input.workspaceId} AND archived_at IS NULL FOR SHARE`;
            if (!courses.length) throw new CardRepositoryError("NOT_FOUND", "course not found");
          }
          const stagingSystemTags: string[] = [];
          if (input.stageInInbox === true) {
            stagingSystemTags.push(REVIEW_STAGING_TAG);
          } else if (input.enforceDailyCap === true) {
            const current = await cardsOps.readWorkspaceStagingState(client, {
              workspaceId: input.workspaceId,
              ownerUserId: input.ownerUserId,
              discipline: input.discipline,
              now: createdNow,
              timeZone: input.timeZone,
            });
            if (current.summary.canAdmitNewCards && current.summary.remainingDailyAllowance > 0) {
              stagingSystemTags.push(buildAdmittedDayTag(current.summary.localDate));
            } else {
              stagingSystemTags.push(REVIEW_STAGING_TAG);
            }
          }
          const rows = await client`
            INSERT INTO cards (
              id, workspace_id, owner_user_id, front, back, source_document_id,
              syllabus_point_id, tags, course_id, skill_label, source_ids
            ) VALUES (
              ${cardId}, ${input.workspaceId}, ${input.ownerUserId}, ${input.front.trim()},
              ${input.back.trim()}, ${input.sourceDocumentId ?? null},
              ${input.syllabusPointId ?? null}, ${[
                ...(input.tags ?? []).filter(tag => !tag.startsWith("review:") && !isReservedStagingSystemTag(tag)),
                ...(input.observationId ? ["错题"] : []),
                ...(input.observationId || input.reviewKind === "question" ? ["review:question"] : input.reviewKind === "concept" ? ["review:concept"] : []),
                ...stagingSystemTags,
              ]},
              ${input.courseId ?? null}, ${input.skillLabel?.trim() || null}, ${sourceIds}
            )
            RETURNING *
          `;
          const card = mapCard(rows[0] as Row);
          await writeState(
            client,
            input.workspaceId,
            input.ownerUserId,
            createInitialState(card.id, createdNow),
          );
          return card;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          try {
            return await loadCard(sql, input.workspaceId, cardId);
          } catch (loadError) {
            if (loadError instanceof CardRepositoryError && loadError.code === "NOT_FOUND") {
              throw new CardRepositoryError(
                "CONFLICT",
                `Card ${cardId} already exists in another workspace`,
              );
            }
            throw loadError;
          }
        }
        throw error;
      }
    },

    async getCard(input) {
      return loadCard(sql, input.workspaceId, input.cardId);
    },

    async updateControls(input) {
      // Preserve the original lookup/readability/mapping error before history ensure.
      const observed = await loadCard(sql, input.workspaceId, input.cardId);
      const notFound = () => new CardRepositoryError("NOT_FOUND", `Card not found: ${input.cardId}`);
      // This is an internal lock key, not a caller-supplied ownership assertion.
      const [canonical] = await sql`SELECT owner_user_id FROM workspaces WHERE id=${input.workspaceId} LIMIT 1`;
      if (!canonical) throw notFound();
      return sql.begin(async tx => {
        const client = tx as Sql;
        try {
          await lockWorkspaceLearningHistory(tx, { workspaceId: input.workspaceId, ownerUserId: canonical.owner_user_id as string });
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "NOT_FOUND" && error.message === "workspace not found") {
            const [current] = await tx`SELECT owner_user_id FROM workspaces WHERE id=${input.workspaceId} LIMIT 1`;
            if (!current || current.owner_user_id !== canonical.owner_user_id) throw notFound();
          }
          throw error;
        }
        const [workspace] = await tx`SELECT owner_user_id FROM workspaces WHERE id=${input.workspaceId} FOR SHARE`;
        if (!workspace || workspace.owner_user_id !== canonical.owner_user_id) throw notFound();
        const current = await loadCard(client, input.workspaceId, input.cardId);
        // Compare with the observed card, not the canonical workspace owner: a
        // static mismatch must still reach the existing SQL ownership guard.
        if (current.id !== observed.id || current.ownerUserId !== observed.ownerUserId) throw notFound();
        const keepPause = input.pausedUntil === undefined;
        const keepMaintain = input.maintainUntil === undefined;
        const rows = await tx`
          UPDATE cards SET
            archived = COALESCE(${input.archived ?? null}, archived),
            paused_until = CASE WHEN ${keepPause} THEN paused_until ELSE ${input.pausedUntil ?? null} END,
            maintain_until = CASE WHEN ${keepMaintain} THEN maintain_until ELSE ${input.maintainUntil ?? null} END,
            exclude_from_assessment = COALESCE(
              ${input.excludeFromAssessment ?? null},
              exclude_from_assessment
            ),
            updated_at = now()
          WHERE id = ${input.cardId} AND workspace_id = ${input.workspaceId}
          RETURNING *
        `;
        // UPDATE itself locks the card. A move/delete since reread, or an owner
        // change in the same scope, must roll back rather than map undefined.
        if (!rows[0] || rows[0].owner_user_id !== observed.ownerUserId) throw notFound();
        return mapCard(rows[0] as Row);
      });
    },

    async getState(input) {
      const rows = await sql`
        SELECT * FROM card_review_states
        WHERE workspace_id = ${input.workspaceId}
          AND owner_user_id = ${input.ownerUserId}
          AND card_id = ${input.cardId}
        LIMIT 1
      `;
      return rows[0] ? mapState(rows[0] as Row) : null;
    },

    async upsertState(input) {
      await assertWorkspaceOwner(sql, input.workspaceId, input.ownerUserId);
      await loadCard(sql, input.workspaceId, input.state.cardId);
      return writeState(sql, input.workspaceId, input.ownerUserId, input.state);
    },

    async grade(input) {
      return gradeCard(sql, input);
    },

    async listQueue(input) {
      return listCardQueue(sql, input);
    },

    async listCards(input) {
      return listWorkspaceCards(sql, input);
    },

    async getStagingSummary(input) {
      return cardsOps.readWorkspaceStagingInboxSummary(sql, input);
    },

    async admitStagingCards(input) {
      await assertWorkspaceOwner(sql, input.workspaceId, input.ownerUserId);
      return sql.begin(async (tx) => {
        await lockWorkspaceLearningHistory(tx, {
          workspaceId: input.workspaceId,
          ownerUserId: input.ownerUserId,
        });
        return cardsOps.admitWorkspaceStagingCardsInTx(tx as Sql, input);
      });
    },
  };
}
