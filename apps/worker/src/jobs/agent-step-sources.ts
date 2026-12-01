import type { TransactionSql } from "postgres";
import type { SuperAgentPassage } from "@aistudy/ai";
import { lockSourceProcessingPolicy, OpeningSourceError, sourceCloudProcessingRegion, type OpeningScope } from "@aistudy/database";

export class AgentStepSourceError extends Error {
  constructor() { super("Selected material is unavailable for this step or has changed."); }
}

export type AgentStepSource = {
  id: string; version: number; label: string; policyRevision: number; region?: string;
};

export async function lockAgentStepSources(tx: TransactionSql, scope: OpeningScope, ids: string[],
  pins: Readonly<Record<string, number>>, previous: AgentStepSource[] = []): Promise<AgentStepSource[]> {
  const sources: AgentStepSource[] = [];
  for (const id of ids) {
    const [row] = await tx`SELECT s.version,s.name,s.parse_state,
      EXISTS(SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id) AS excluded
      FROM opening_sources s WHERE s.workspace_id=${scope.workspaceId} AND s.id=${id} FOR UPDATE OF s`;
    if (!row || row.excluded || row.parse_state !== "ready") throw new AgentStepSourceError();
    const old = previous.find(source => source.id === id);
    const version = pins[id] ?? old?.version ?? Number(row.version);
    try {
      const lock = await lockSourceProcessingPolicy(tx, scope, { sourceId: id, sourceVersion: version });
      const region = sourceCloudProcessingRegion({ processingPolicy: lock.policy,
        policyRevision: lock.policyRevision, processingRegion: lock.processingRegion });
      if (region === null || old && (old.policyRevision !== lock.policyRevision || old.region !== region)) throw new AgentStepSourceError();
      sources.push({ id, version, label: String(row.name), policyRevision: lock.policyRevision, region });
    } catch (error) {
      if (error instanceof OpeningSourceError) throw new AgentStepSourceError();
      throw error;
    }
  }
  return sources;
}

export async function readAgentStepPassages(tx: TransactionSql, sources: AgentStepSource[], pageOnly: boolean,
  anchor?: { sourceId?: string | null; page?: number | null; chunkId?: string | null }): Promise<SuperAgentPassage[]> {
  const batches = await Promise.all(sources.map(async source => {
    const selected = source.id === anchor?.sourceId;
    const rows = await tx`SELECT id,page,text FROM opening_source_chunks WHERE source_id=${source.id} AND source_version=${source.version}
      AND trim(text) <> '' AND (${!pageOnly} OR page IS NOT NULL)
      AND (${!selected || !anchor?.page} OR page=${anchor?.page ?? null})
      AND (${!selected || !anchor?.chunkId} OR id=${anchor?.chunkId ?? null}::uuid)
      ORDER BY page NULLS LAST,id LIMIT 3`;
    return rows.map(row => ({ id: String(row.id), sourceId: source.id, sourceVersion: source.version, label: source.label,
      page: row.page == null ? null : Number(row.page), text: String(row.text).trim().slice(0, 1000) }));
  }));
  // Share the prompt allowance across selected sources.
  if (batches.some(batch => !batch.length)) throw new AgentStepSourceError();
  return [0, 1, 2].flatMap(index => batches.flatMap(batch => batch[index] ? [batch[index]] : [])).slice(0, 32);
}
