import type { KnowledgeSnapshot, LearningObservation, Scope } from "@aistudy/contracts";
import { readOpeningCourseEvidence, readOpeningCourseObservationHeads } from "@aistudy/database";
import { evaluateEvidenceEligibility, resolveEvidenceAssistance, type EvidenceEligibility } from "@aistudy/domain";
import type { Sql } from "postgres";
import {
  CONTINUUM_MASTERY_LABELS,
  type ContinuumMasteryState,
  type ContinuumNodeEvidenceSnippet,
  type ContinuumNodeSummary,
} from "../types";

type NodeFact = {
  observation: LearningObservation;
  eligibility?: EvidenceEligibility;
  assisted: boolean;
  unseenDelayedPass: boolean;
};

function projectMastery(facts: NodeFact[]) {
  const current = facts.filter(({ observation }) => observation.revisionKind !== "retract");
  const attemptedAt = (fact: NodeFact) => fact.observation.submittedAt ?? fact.observation.occurredAt;
  const independent = current.filter(({ eligibility }) =>
    eligibility?.independentAttempt === "yes" && eligibility.usableForCurrentVersion === "yes");
  const independentPassCount = independent.filter(({ eligibility }) => eligibility?.verifiedCorrect === "yes").length;
  const assistedPassCount = current.filter(({ eligibility, assisted }) => assisted && eligibility?.verifiedCorrect === "yes").length;
  const lastFailure = independent.filter(({ eligibility }) => eligibility?.verifiedCorrect === "no")
    .map(attemptedAt).sort().at(-1);
  const passesSinceFailure = independent.filter(fact =>
    fact.eligibility?.verifiedCorrect === "yes" && (!lastFailure || attemptedAt(fact) > lastFailure));
  let masteryState: ContinuumMasteryState = "untested";
  if (passesSinceFailure.some(fact => fact.unseenDelayedPass)) masteryState = "solid";
  else if (passesSinceFailure.length) masteryState = "usable";
  else if (lastFailure) masteryState = "weak";

  const whyReasons: string[] = [];
  if (masteryState === "solid") whyReasons.push("已通过符合条件的延迟未见复测。");
  if (masteryState === "usable") whyReasons.push("已有独立通过记录，尚缺当前的延迟未见复测证据。");
  if (masteryState === "weak") whyReasons.push("最近一次经验证的独立作答未通过。");
  if (assistedPassCount) whyReasons.push(`${assistedPassCount} 次受助做对，仅计入练习记录。`);
  const unqualifiedCount = current.filter(({ eligibility }) =>
    !eligibility || eligibility.verifiedCorrect === "unknown" || eligibility.usableForCurrentVersion !== "yes").length;
  if (unqualifiedCount) whyReasons.push(`${unqualifiedCount} 次记录的正确性或当前版本适用性尚未确认。`);
  if (facts.length > current.length) whyReasons.push("有已撤回的记录，已从掌握证据中移除。");
  if (masteryState === "untested") whyReasons.push("暂无当前可用的独立测评证据。");
  return {
    masteryState, masteryLabel: CONTINUUM_MASTERY_LABELS[masteryState], independentPassCount, assistedPassCount,
    totalObservations: current.length, lastPracticedAt: current.map(attemptedAt).sort().at(-1) ?? null, whyReasons,
  };
}

export async function readContinuumNodes(sql: Sql, scope: Scope, snapshot: KnowledgeSnapshot): Promise<ContinuumNodeSummary[]> {
  if (!snapshot.nodes.length) return [];
  const courseId = snapshot.courseId;
  const allChunkIds = [...new Set(snapshot.nodes.flatMap(node => node.evidenceChunkIds))];
  const [evidence, heads, links, requirements, evidenceChunks] = await Promise.all([
    readOpeningCourseEvidence(sql, scope, courseId),
    readOpeningCourseObservationHeads(sql, scope, courseId),
    sql<{ node_id: string; root_id: string }[]>`
      SELECT DISTINCT e.node_id, COALESCE(o.root_observation_id, o.id) AS root_id
      FROM opening_skill_evidence e
      JOIN opening_learning_observations o ON o.id = e.observation_id
        AND o.workspace_id = e.workspace_id AND o.owner_user_id = e.owner_user_id AND o.course_id = e.course_id
      WHERE e.workspace_id = ${scope.workspaceId} AND e.owner_user_id = ${scope.ownerUserId} AND e.course_id = ${courseId}`,
    sql<{ requirement_key: string; knowledge_node_id: string | null }[]>`
      SELECT requirement_key, knowledge_node_id FROM course_requirements
      WHERE workspace_id = ${scope.workspaceId} AND owner_user_id = ${scope.ownerUserId} AND course_id = ${courseId}
        AND lifecycle = 'active'`,
    allChunkIds.length > 0
      ? sql<{
          chunk_id: string;
          source_id: string;
          source_name: string;
          page: number | null;
          slide_label: string | null;
          text: string;
        }[]>`
          SELECT c.id AS chunk_id, s.id AS source_id, s.name AS source_name,
            c.page, c.slide_label, c.text
          FROM opening_source_chunks c
          JOIN opening_sources s ON s.id = c.source_id AND c.source_version = s.version
          WHERE s.workspace_id = ${scope.workspaceId}
            AND c.id = ANY(${allChunkIds}::uuid[])
            AND NOT EXISTS (
              SELECT 1 FROM opening_privacy_exclusions e
              WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
            )
            AND NOT EXISTS (
              SELECT 1 FROM opening_pdf_parse_segments ps
              WHERE ps.workspace_id = s.workspace_id
                AND ps.source_id = s.id
                AND ps.source_version = s.version
                AND ps.parser_profile = 'pdf-publication-page-seal-v1'
                AND c.page IS NOT NULL
                AND c.page BETWEEN ps.page_start AND ps.page_end
            )`
      : Promise.resolve([]),
  ]);

  const chunkById = new Map(evidenceChunks.map(row => [row.chunk_id, row]));

  const nodesByRoot = new Map<string, string[]>();
  for (const { root_id, node_id } of links) {
    const nodes = nodesByRoot.get(root_id) ?? [];
    nodes.push(node_id);
    nodesByRoot.set(root_id, nodes);
  }
  const nodesByRequirement = new Map(requirements.map(row => [row.requirement_key, row.knowledge_node_id]));
  const uniqueNodeByLabel = new Map<string, string | null>();
  for (const node of snapshot.nodes) {
    const label = node.label.trim();
    uniqueNodeByLabel.set(label, uniqueNodeByLabel.has(label) ? null : node.id);
  }

  const factsByNode = new Map<string, NodeFact[]>();
  // Use the visible head as the identity and the non-retracted evidence read as the qualification source.
  for (const observation of heads) {
    const input = evidence.evidenceContexts[observation.id];
    const eligibility = input && evaluateEvidenceEligibility(input.observation, input.context);
    const assistance = input && resolveEvidenceAssistance(input.observation, input.context);
    const requirementKey = input?.observation.requirementKey ?? observation.requirementKey;
    const mappedNode = requirementKey && nodesByRequirement.get(requirementKey);
    const fallbackNode = mappedNode || uniqueNodeByLabel.get(observation.skillLabel.trim());
    const nodeIds = nodesByRoot.get(observation.rootObservationId ?? observation.id) ?? (fallbackNode ? [fallbackNode] : []);
    for (const nodeId of nodeIds) {
      const facts = factsByNode.get(nodeId) ?? [];
      facts.push({
        observation, eligibility,
        assisted: assistance === "hinted" || assistance === "revealed" ||
          observation.assistance === "hinted" || observation.assistance === "revealed",
        unseenDelayedPass: eligibility?.usableForDelayedCheck === "yes" &&
          input?.context.delayedCheck?.priorAnswerPolicy === "require_unseen_problem",
      });
      factsByNode.set(nodeId, facts);
    }
  }

  const prerequisites = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();
  for (const edge of snapshot.edges) {
    if (edge.kind !== "prerequisite") continue;
    prerequisites.set(edge.to, [...new Set([...(prerequisites.get(edge.to) ?? []), edge.from])]);
    dependents.set(edge.from, [...new Set([...(dependents.get(edge.from) ?? []), edge.to])]);
  }
  return snapshot.nodes.map(node => {
    const snippets: ContinuumNodeEvidenceSnippet[] = [];
    const seenChunkIds = new Set<string>();
    for (const chunkId of node.evidenceChunkIds) {
      if (seenChunkIds.has(chunkId)) continue;
      seenChunkIds.add(chunkId);
      const row = chunkById.get(chunkId);
      if (!row) continue;
      snippets.push({
        chunkId: row.chunk_id,
        sourceId: row.source_id,
        sourceName: row.source_name,
        page: row.page,
        slideLabel: row.slide_label,
        text: row.text,
      });
    }
    const combinedProse = snippets
      .map(item => item.text.trim())
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 3600);
    return {
      id: node.id,
      label: node.label,
      kind: node.kind,
      status: node.status,
      description: combinedProse || null,
      evidenceChunkCount: seenChunkIds.size,
      ...(snippets.length > 0 ? { evidenceSnippets: snippets.slice(0, 4) } : {}),
      prerequisiteIds: prerequisites.get(node.id) ?? [],
      dependentIds: dependents.get(node.id) ?? [],
      ...projectMastery(factsByNode.get(node.id) ?? []),
    };
  });
}

export function countContinuumMastery(nodes: ContinuumNodeSummary[]): Record<ContinuumMasteryState, number> {
  const counts = { solid: 0, usable: 0, weak: 0, untested: 0 };
  for (const { masteryState } of nodes) counts[masteryState]++;
  return counts;
}
