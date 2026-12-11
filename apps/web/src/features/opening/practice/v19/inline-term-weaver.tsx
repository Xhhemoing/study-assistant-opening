"use client";

import type { ReactNode } from "react";
import type { FreeExploreConcept } from "../free-explore-curriculum";

export type InlineTermWeaverProps = {
  text: string;
  concepts: readonly FreeExploreConcept[];
  openTermId: string | null;
  onToggleTerm: (conceptId: string) => void;
};

function candidateLabelsForConcept(c: FreeExploreConcept): string[] {
  const short = c.term.split(/[（(·]/)[0]?.trim() ?? "";
  return [...new Set([c.term, short].filter(s => s.length >= 2))].sort((a, b) => b.length - a.length);
}

/**
 * V21 Inline Dashed Term Weaver (<=65 LOC):
 * - Replaces noisy pill rows above textbook prose by weaving subtle dashed links directly into the
 *   first occurrence of matched curriculum terms right inside the paragraph.
 * - Returns both the woven React nodes and the IDs matched so unmatched terms can render quietly if needed.
 */
export function weaveInlineTerms(
  text: string,
  concepts: readonly FreeExploreConcept[],
  openTermId: string | null,
  onToggleTerm: (conceptId: string) => void,
): { nodes: ReactNode[]; matchedIds: Set<string> } {
  const matchedIds = new Set<string>();
  const matches: Array<{ start: number; end: number; concept: FreeExploreConcept; label: string }> = [];

  for (const concept of concepts) {
    for (const label of candidateLabelsForConcept(concept)) {
      const idx = text.indexOf(label);
      if (idx >= 0) {
        const overlaps = matches.some(m => idx < m.end && idx + label.length > m.start);
        if (!overlaps) {
          matches.push({ start: idx, end: idx + label.length, concept, label });
          matchedIds.add(concept.id);
          break;
        }
      }
    }
  }

  if (matches.length === 0) return { nodes: [text], matchedIds };
  matches.sort((a, b) => a.start - b.start);

  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) nodes.push(text.slice(cursor, m.start));
    nodes.push(
      <button
        key={m.concept.id}
        type="button"
        data-testid={`fractal-term-${m.concept.id}`}
        aria-expanded={openTermId === m.concept.id}
        onClick={() => onToggleTerm(m.concept.id)}
        className="v19-term-link mx-0.5 inline font-medium"
      >
        {m.label}
      </button>,
    );
    cursor = m.end;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return { nodes, matchedIds };
}

export function InlineTermWeaver({ text, concepts, openTermId, onToggleTerm }: InlineTermWeaverProps) {
  const { nodes } = weaveInlineTerms(text, concepts, openTermId, onToggleTerm);
  return <>{nodes}</>;
}
