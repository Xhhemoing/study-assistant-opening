import type { TransactionSql } from "postgres";
import type { SuperAgentPassage } from "@aistudy/ai";
import { createOpeningSourceChunksRepository, lockSourceProcessingPolicy, OpeningSourceError, sourceCloudProcessingRegion, type OpeningScope } from "@aistudy/database";
import { transactionClient } from "./agent-step-transaction";

export class AgentStepSourceError extends Error {
  constructor() { super("Selected material is unavailable for this step or has changed."); }
}

export type AgentStepSource = {
  id: string; version: number; label: string; policyRevision: number; region?: string;
};

export async function lockAgentStepSources(tx: TransactionSql, scope: OpeningScope, ids: string[],
  pins: Readonly<Record<string, number>>, previous: AgentStepSource[] = [], skipRestricted = false): Promise<AgentStepSource[]> {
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
      if (region === null && skipRestricted) continue;
      if (region === null || old && (old.policyRevision !== lock.policyRevision || old.region !== region)) throw new AgentStepSourceError();
      sources.push({ id, version, label: String(row.name), policyRevision: lock.policyRevision, region });
    } catch (error) {
      if (error instanceof OpeningSourceError) throw new AgentStepSourceError();
      throw error;
    }
  }
  return sources;
}

export const passageText = (text: string) => text.trim().slice(0, 1000);

function passageTokens(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{Script=Han}]|[^\p{Script=Han}\P{L}]+|\p{N}+/gu) ?? [];
}

const MAX_AGENT_STEP_PASSAGES = 32;
const GENERIC_ANALYSIS_QUERY =
  /^(?:\s*(?:请结合上传的题目或材料进行解析与讲解|一键深度分析|(?:请|帮我)?(?:深度)?(?:分析|解析|总结|梳理|提炼|解读|精读)(?:一?下)?(?:这[份篇个套本]?|上传的?|所选的?|附带的?)?(?:题目或材料|材料|资料|讲义|课件|试卷|文档|笔记|论文|pdf)?)\s*[。！!？?]?\s*)$/iu;

function pickStratified<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count || count <= 0) return [...items];
  if (count === 1) return [items[0]!];
  const picked: T[] = [];
  for (let i = 0; i < count; i++) {
    picked.push(items[Math.round((i * (items.length - 1)) / (count - 1))]!);
  }
  return picked;
}

export function rankAgentStepPassages(passages: SuperAgentPassage[], queryText: string,
  anchor?: { sourceId?: string | null; page?: number | null; chunkId?: string | null }): SuperAgentPassage[] {
  const queryTokens = [...new Set(passageTokens(queryText))];
  const scored = passages.map((passage, index) => {
    const passageTokensSet = new Set(passageTokens(passage.text));
    const overlap = queryTokens.filter(token => passageTokensSet.has(token)).length;
    const sameSource = anchor?.sourceId && passage.sourceId.toLowerCase() === anchor.sourceId.toLowerCase();
    const samePage = sameSource && anchor?.page != null && passage.page === anchor.page;
    const sameChunk = sameSource && anchor?.chunkId && passage.id.toLowerCase() === anchor.chunkId.toLowerCase();
    const priority = sameChunk ? 2 : samePage ? 1 : 0;
    return { passage, priority, overlap, index };
  });

  const pinned = Boolean(anchor?.chunkId) || anchor?.page != null;
  if (scored.length <= MAX_AGENT_STEP_PASSAGES || pinned) {
    return scored
      .sort((left, right) => right.priority - left.priority || right.overlap - left.overlap || left.index - right.index)
      .map(item => item.passage);
  }

  let maxOverlap = 0;
  let minOverlap = Infinity;
  for (const item of scored) {
    if (item.overlap > maxOverlap) maxOverlap = item.overlap;
    if (item.overlap < minOverlap) minOverlap = item.overlap;
  }
  const lowSignal = maxOverlap === 0 || maxOverlap === minOverlap || GENERIC_ANALYSIS_QUERY.test(queryText.trim());
  if (lowSignal) {
    const picked = pickStratified(scored, MAX_AGENT_STEP_PASSAGES);
    const pickedIndices = new Set(picked.map(item => item.index));
    const rest = scored.filter(item => !pickedIndices.has(item.index));
    return [...picked, ...rest].map(item => item.passage);
  }

  const weakRatio = queryTokens.length > 0 && maxOverlap / queryTokens.length < 0.35;
  const strongLimit = weakRatio ? 16 : MAX_AGENT_STEP_PASSAGES;
  const strong = scored
    .filter(item => item.overlap > minOverlap)
    .sort((left, right) => right.priority - left.priority || right.overlap - left.overlap || left.index - right.index)
    .slice(0, strongLimit);
  const strongIndices = new Set(strong.map(item => item.index));
  const fallbackPool = scored.filter(item => !strongIndices.has(item.index));
  const fillCount = Math.max(0, MAX_AGENT_STEP_PASSAGES - strong.length);
  const stratifiedFill = pickStratified(fallbackPool, fillCount);
  const selectedIndices = new Set([...strong, ...stratifiedFill].map(item => item.index));
  const remainder = scored.filter(item => !selectedIndices.has(item.index));
  return [...strong, ...stratifiedFill, ...remainder].map(item => item.passage);
}

export async function resolveAgentStepSourceIds(
  explicitSourceIds: readonly string[], courseId: string | null | undefined,
  listReady: (courseId: string) => Promise<string[]>,
): Promise<string[]> {
  if (explicitSourceIds.length || !courseId) return [...explicitSourceIds];
  return listReady(courseId);
}

export async function readAgentStepPassages(tx: TransactionSql, scope: OpeningScope, sources: AgentStepSource[], queryText: string, pageOnly: boolean,
  anchor?: { sourceId?: string | null; page?: number | null; chunkId?: string | null }, allowEmptySources = false): Promise<SuperAgentPassage[]> {
  const chunks = createOpeningSourceChunksRepository(transactionClient(tx));
  const batches = await Promise.all(sources.map(async source => {
    const anchored = source.id.toLowerCase() === anchor?.sourceId?.toLowerCase();
    // Explicit chunkId pins a single targeted passage (e.g. a selected exercise), whereas
    // page-level or source-level anchors rank across the full document with anchor priority.
    const rows = await chunks.listChunksAtVersion(scope, source.id, source.version,
      anchored && anchor?.chunkId && anchor?.page != null ? [anchor.page] : undefined);
    const usable = rows.filter(row => row.text.trim() && (!pageOnly || row.page !== null));
    if (anchored && anchor?.chunkId) {
      return usable
        .filter(row => row.id.toLowerCase() === anchor.chunkId!.toLowerCase())
        .map(row => ({ id: row.id, sourceId: source.id, sourceVersion: source.version, label: source.label, page: row.page, text: row.text }));
    }
    if (anchored && anchor?.page != null && !usable.some(row => row.page === anchor.page)) return [];
    return usable.map(row => ({ id: row.id, sourceId: source.id, sourceVersion: source.version, label: source.label, page: row.page, text: row.text }));
  }));
  if (!allowEmptySources && batches.some(batch => !batch.length)) throw new AgentStepSourceError();
  return rankAgentStepPassages(batches.flat(), queryText, anchor).slice(0, 32)
    .map(passage => ({ ...passage, text: passageText(passage.text) }));
}

export async function assertAgentStepPassagesCurrent(tx: TransactionSql, scope: OpeningScope,
  sources: AgentStepSource[], passages: SuperAgentPassage[]): Promise<void> {
  const chunks = createOpeningSourceChunksRepository(transactionClient(tx));
  for (const source of sources) {
    const captured = passages.filter(passage => passage.sourceId === source.id);
    if (!captured.length) continue;
    const current = new Map((await chunks.listChunksAtVersion(scope, source.id, source.version)).map(row => [row.id, row]));
    if (captured.some(passage => {
      const row = current.get(passage.id);
      return !row || row.page !== passage.page || passageText(row.text) !== passage.text;
    })) throw new AgentStepSourceError();
  }
}
