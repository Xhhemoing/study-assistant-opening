"use client";

import { useState } from "react";
import { Eye, FileText } from "lucide-react";
import type { TeachingSourceRef } from "@aistudy/contracts";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import {
  citationCapsuleIconClass,
  citationCapsuleToneClass,
  collapseCitationsBySource,
  sourceViewerHref,
} from "../inbox/source-viewer";

type ResolvedRef = {
  key: string;
  sourceId: string;
  version: number;
  page?: number | null;
  href: string;
  label: string;
  capsuleLabel: string;
};

type UnresolvedItem = {
  key: string;
  text: string;
};

function parseVersion(raw: TeachingSourceRef["version"]): number | null {
  const numeric = raw == null || (typeof raw === "string" && !/^\d+$/.test(raw.trim()))
    ? null
    : Number(raw);
  return numeric != null && Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
}

function TeachingSourceCapsule({ item }: { item: ResolvedRef }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <a
        href={item.href}
        title={item.label}
        aria-label={item.label}
        data-citation-capsule="true"
        data-citation-kind="document"
        data-citation-label={item.capsuleLabel}
        className={`inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-pill border px-2 py-0.5 text-xs font-medium tabular-nums no-underline transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 motion-reduce:transition-none ${citationCapsuleToneClass("document")}`}
      >
        <FileText size={12} className={`shrink-0 ${citationCapsuleIconClass("document")}`} aria-hidden="true" />
        <span className="min-w-0 truncate">{item.capsuleLabel}</span>
      </a>
      <button
        type="button"
        data-citation-peek-trigger="true"
        data-citation-target={item.href}
        data-citation-label={item.label}
        aria-label={`暂看 ${item.label}`}
        title="暂看原文（或聚焦胶囊按住 Space）"
        className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-pill border border-transparent text-text-2 transition-colors hover:border-line hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
      >
        <Eye size={12} aria-hidden="true" />
        <span className="sr-only">暂看</span>
      </button>
    </span>
  );
}

/** Only the exact cited chunks belong to this explanation, not the whole lesson. */
export function TeachingBlockSources({ citedChunkIds, sourceRefs = [] }: {
  citedChunkIds: unknown;
  sourceRefs?: TeachingSourceRef[];
}) {
  const { teachingLoop } = useOpeningCapabilities();
  const interactive = Boolean(teachingLoop.ui);
  const [expandedSources, setExpandedSources] = useState<ReadonlySet<string>>(() => new Set());
  const ids = Array.isArray(citedChunkIds)
    ? [...new Set(citedChunkIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
    : [];
  if (!ids.length) return null;

  const resolved: ResolvedRef[] = [];
  const unresolved: UnresolvedItem[] = [];

  for (const id of ids) {
    const refs = sourceRefs.filter(ref => ref.chunkId === id);
    if (!refs.length) {
      unresolved.push({ key: `missing:${id}`, text: `片段 ${id} · 无法定位` });
      continue;
    }
    refs.forEach((ref, index) => {
      const version = parseVersion(ref.version);
      const label = `资料 ${ref.sourceId} · 版本 ${ref.version ?? "未知"}${ref.page != null ? ` · 第 ${ref.page} 页` : ""}`;
      if (version == null) {
        unresolved.push({ key: `unversioned:${id}:${index}`, text: `${label} · 版本未确认` });
        return;
      }
      const shortSource = `资料 ${ref.sourceId.slice(0, 6)}`;
      const capsuleLabel = ref.page != null ? `${shortSource} p.${ref.page}` : `${shortSource} v${version}`;
      resolved.push({
        key: `resolved:${id}:${index}`,
        sourceId: ref.sourceId,
        version,
        page: ref.page,
        href: sourceViewerHref(ref.sourceId, version, { page: ref.page }),
        label,
        capsuleLabel,
      });
    });
  }

  if (!interactive) {
    return (
      <details className="pt-1 text-xs leading-6 text-text-2">
        <summary className="cursor-pointer text-text-3">本段依据</summary>
        <ul className="space-y-1 pl-2">
          {resolved.map(item => (
            <li key={item.key}>
              <a
                className="break-words text-accent underline underline-offset-4"
                href={item.href}
                data-citation-capsule="true"
                data-citation-kind="document"
              >
                {item.label}
              </a>
            </li>
          ))}
          {unresolved.map(item => (
            <li key={item.key}>
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      </details>
    );
  }

  const groups = collapseCitationsBySource(resolved);

  function toggleSource(sourceId: string) {
    setExpandedSources(previous => {
      const next = new Set(previous);
      if (next.has(sourceId)) next.delete(sourceId);
      else next.add(sourceId);
      return next;
    });
  }

  return (
    <details className="pt-1 text-xs leading-6 text-text-2">
      <summary className="cursor-pointer text-text-3">本段依据</summary>
      <div className="mt-1.5 space-y-1.5 pl-2">
        {groups.length > 0 ? (
          <ul className="flex flex-wrap items-center gap-1.5">
            {groups.map(group => {
              const collapsible = group.rest.length > 0;
              const expanded = !collapsible || expandedSources.has(group.sourceId);
              return (
                <li
                  key={group.sourceId}
                  className="inline-flex max-w-full flex-wrap items-center gap-1"
                  data-citation-source-group={group.sourceId}
                >
                  <TeachingSourceCapsule item={group.primary} />
                  {expanded ? group.rest.map(item => <TeachingSourceCapsule key={item.key} item={item} />) : null}
                  {collapsible ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      data-citation-source-toggle={group.sourceId}
                      aria-label={expanded ? "收起同源出处" : `展开同源其余 ${group.rest.length} 处`}
                      onClick={() => toggleSource(group.sourceId)}
                      className="inline-flex min-h-7 items-center rounded-pill border border-line bg-surface-2 px-2 text-xs font-medium tabular-nums text-text-2 transition-colors hover:border-line-strong hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
                    >
                      {expanded ? "收起" : `+${group.rest.length}`}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {unresolved.length > 0 ? (
          <ul className="space-y-0.5 text-text-3">
            {unresolved.map(item => (
              <li key={item.key}>{item.text}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}
