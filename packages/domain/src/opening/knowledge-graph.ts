import {
  knowledgeSnapshotSchema,
  type KnowledgeEdge,
  type KnowledgeNode,
  type KnowledgeSnapshot,
} from "@aistudy/contracts";

export class KnowledgeGraphError extends Error {
  readonly code = "VALIDATION" as const;
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeGraphError";
  }
}

const EDGE_STATUS_RANK: Record<KnowledgeEdge["status"], number> = {
  suggested: 1,
  needs_check: 2,
  supported: 3,
};

function hasPrerequisiteCycleOrSelfLoop(
  nodes: ReadonlySet<string>,
  edges: readonly KnowledgeEdge[],
): boolean {
  const adj = new Map<string, string[]>();
  for (const id of nodes) adj.set(id, []);
  for (const edge of edges) {
    if (edge.kind !== "prerequisite") continue;
    if (edge.from === edge.to || !nodes.has(edge.from) || !nodes.has(edge.to)) return true;
    adj.get(edge.from)!.push(edge.to);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visited.has(id)) return false;
    if (visiting.has(id)) return true;
    visiting.add(id);
    for (const next of adj.get(id) ?? []) {
      if (visit(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  for (const id of nodes) {
    if (visit(id)) return true;
  }
  return false;
}

function isReachableViaAlternatePath(
  adj: ReadonlyMap<string, ReadonlySet<string>>,
  from: string,
  to: string,
): boolean {
  const direct = adj.get(from);
  if (!direct) return false;
  const visited = new Set<string>();
  const queue: string[] = [];
  for (const next of direct) {
    if (next !== to) { visited.add(next); queue.push(next); }
  }
  while (queue.length > 0) {
    for (const next of adj.get(queue.shift()!) ?? []) {
      if (next === to) return true;
      if (!visited.has(next)) { visited.add(next); queue.push(next); }
    }
  }
  return false;
}

/**
 * Deduplicate and transitively reduce prerequisite edges on an acyclic snapshot:
 * - A `supported` shortcut is dropped only if an alternate all-`supported` path exists.
 * - A `suggested` or `needs_check` shortcut is dropped if any alternate prerequisite path exists.
 * Self-loops, missing endpoints, or cyclic graphs are returned unchanged so validation still rejects them.
 */
export function reduceKnowledgePrerequisites(snapshot: KnowledgeSnapshot): KnowledgeSnapshot {
  const nodeIds = new Set(snapshot.nodes.map((node) => node.id));
  if (hasPrerequisiteCycleOrSelfLoop(nodeIds, snapshot.edges)) return snapshot;

  const dedupedPrereq = new Map<string, KnowledgeEdge>();
  const nonPrereq: KnowledgeEdge[] = [];
  for (const edge of snapshot.edges) {
    if (edge.kind !== "prerequisite") { nonPrereq.push(edge); continue; }
    const pairKey = `${edge.from}\u0000${edge.to}`;
    const existing = dedupedPrereq.get(pairKey);
    if (!existing) {
      dedupedPrereq.set(pairKey, { ...edge, evidenceChunkIds: [...new Set(edge.evidenceChunkIds)] });
      continue;
    }
    const evidenceChunkIds = [...new Set([...existing.evidenceChunkIds, ...edge.evidenceChunkIds])];
    let status = EDGE_STATUS_RANK[edge.status] >= EDGE_STATUS_RANK[existing.status] ? edge.status : existing.status;
    if (status === "supported" && evidenceChunkIds.length === 0) status = "suggested";
    dedupedPrereq.set(pairKey, { ...existing, status, evidenceChunkIds });
  }

  const prereqEdges = [...dedupedPrereq.values()];
  const allAdj = new Map<string, Set<string>>();
  const supportedAdj = new Map<string, Set<string>>();
  const addAdj = (map: Map<string, Set<string>>, from: string, to: string) => {
    const set = map.get(from) ?? new Set<string>();
    set.add(to);
    map.set(from, set);
  };
  for (const edge of prereqEdges) {
    addAdj(allAdj, edge.from, edge.to);
    if (edge.status === "supported") addAdj(supportedAdj, edge.from, edge.to);
  }

  const reducedPrereq = prereqEdges.filter(
    (edge) => !isReachableViaAlternatePath(edge.status === "supported" ? supportedAdj : allAdj, edge.from, edge.to),
  );
  return { ...snapshot, edges: [...nonPrereq, ...reducedPrereq] };
}

export type KnowledgeNeighborhoodLink = {
  node: KnowledgeNode;
  status: KnowledgeEdge["status"];
};

export type KnowledgeAncestorLink = KnowledgeNeighborhoodLink & {
  depth: number;
  viaNodeId: string;
  viaLabel: string;
};

export type KnowledgeNeighborhood = {
  node: KnowledgeNode;
  directPrerequisites: KnowledgeNeighborhoodLink[];
  ancestorPrerequisites: KnowledgeAncestorLink[];
  directDependents: KnowledgeNeighborhoodLink[];
};

function compareNeighborhoodLinks(
  a: KnowledgeNeighborhoodLink,
  b: KnowledgeNeighborhoodLink,
): number {
  const rankDiff = EDGE_STATUS_RANK[b.status] - EDGE_STATUS_RANK[a.status];
  if (rankDiff !== 0) return rankDiff;
  return a.node.label.localeCompare(b.node.label, "zh-CN");
}

/**
 * Build a focused local prerequisite view (upward 1..maxPrerequisiteDepth, downward 1 hop)
 * over transitively reduced prerequisite edges.
 */
export function buildKnowledgeNeighborhood(
  snapshot: KnowledgeSnapshot,
  nodeId: string,
  options?: { maxPrerequisiteDepth?: number },
): KnowledgeNeighborhood | null {
  const nodeById = new Map(snapshot.nodes.map((item) => [item.id, item]));
  const focus = nodeById.get(nodeId);
  if (!focus) return null;

  const maxDepth = Math.max(1, Math.min(4, Math.floor(options?.maxPrerequisiteDepth ?? 2)));
  const reduced = reduceKnowledgePrerequisites(snapshot);
  const incoming = new Map<string, Array<{ from: string; status: KnowledgeEdge["status"] }>>();
  const outgoing = new Map<string, Array<{ to: string; status: KnowledgeEdge["status"] }>>();

  for (const edge of reduced.edges) {
    if (edge.kind !== "prerequisite" || edge.from === edge.to) continue;
    if (!nodeById.has(edge.from) || !nodeById.has(edge.to)) continue;
    const inList = incoming.get(edge.to) ?? [];
    inList.push({ from: edge.from, status: edge.status });
    incoming.set(edge.to, inList);
    const outList = outgoing.get(edge.from) ?? [];
    outList.push({ to: edge.to, status: edge.status });
    outgoing.set(edge.from, outList);
  }

  const visited = new Set<string>([nodeId]);
  const directPrerequisites: KnowledgeNeighborhoodLink[] = [];
  for (const edge of incoming.get(nodeId) ?? []) {
    if (visited.has(edge.from)) continue;
    visited.add(edge.from);
    directPrerequisites.push({ node: nodeById.get(edge.from)!, status: edge.status });
  }
  directPrerequisites.sort(compareNeighborhoodLinks);

  const frontier: Array<{ id: string; depth: number }> = directPrerequisites.map((link) => ({
    id: link.node.id,
    depth: 1,
  }));
  const ancestorPrerequisites: KnowledgeAncestorLink[] = [];
  while (frontier.length > 0) {
    const current = frontier.shift()!;
    if (current.depth >= maxDepth) continue;
    const viaNode = nodeById.get(current.id)!;
    const parents = (incoming.get(current.id) ?? [])
      .map((edge) => ({ node: nodeById.get(edge.from)!, status: edge.status }))
      .sort(compareNeighborhoodLinks);
    for (const parent of parents) {
      if (visited.has(parent.node.id)) continue;
      visited.add(parent.node.id);
      ancestorPrerequisites.push({
        node: parent.node,
        status: parent.status,
        depth: current.depth + 1,
        viaNodeId: viaNode.id,
        viaLabel: viaNode.label,
      });
      frontier.push({ id: parent.node.id, depth: current.depth + 1 });
    }
  }
  ancestorPrerequisites.sort(
    (a, b) => a.depth - b.depth || compareNeighborhoodLinks(a, b),
  );

  const directDependents: KnowledgeNeighborhoodLink[] = [];
  const seenDependents = new Set<string>([nodeId]);
  for (const edge of outgoing.get(nodeId) ?? []) {
    if (seenDependents.has(edge.to)) continue;
    seenDependents.add(edge.to);
    directDependents.push({ node: nodeById.get(edge.to)!, status: edge.status });
  }
  directDependents.sort(compareNeighborhoodLinks);

  return {
    node: focus,
    directPrerequisites,
    ancestorPrerequisites,
    directDependents,
  };
}

function assertPrerequisiteDag(nodes: ReadonlySet<string>, edges: readonly KnowledgeEdge[]): void {
  const adj = new Map<string, string[]>();
  for (const id of nodes) adj.set(id, []);
  for (const edge of edges) {
    if (edge.kind !== "prerequisite") continue;
    if (edge.from === edge.to) {
      throw new KnowledgeGraphError("self prerequisite is not allowed");
    }
    adj.get(edge.from)!.push(edge.to);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new KnowledgeGraphError("prerequisite cycle is not allowed");
    }
    visiting.add(id);
    for (const next of adj.get(id) ?? []) visit(next);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of nodes) visit(id);
}

/** Structural + graph checks. Returns a parsed KnowledgeSnapshot. */
export function validateKnowledgeSnapshot(snapshot: KnowledgeSnapshot): KnowledgeSnapshot {
  const parsed = knowledgeSnapshotSchema.parse(snapshot);
  const ids = new Set<string>();
  for (const node of parsed.nodes) {
    if (ids.has(node.id)) {
      throw new KnowledgeGraphError(`duplicate node id: ${node.id}`);
    }
    ids.add(node.id);
    if (node.courseId !== parsed.courseId) {
      throw new KnowledgeGraphError("node courseId does not match snapshot courseId");
    }
    if (node.status === "supported" && node.evidenceChunkIds.length === 0) {
      throw new KnowledgeGraphError("supported nodes require evidenceChunkIds");
    }
  }
  for (const edge of parsed.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) {
      throw new KnowledgeGraphError("edge references a missing node");
    }
  }
  assertPrerequisiteDag(ids, parsed.edges);
  return parsed;
}
