"use client";

import { TransitionLink } from "../../v3/motion/view-transition";
import { ArrowRight, GitBranch, Layers, Sparkles } from "lucide-react";
import {
  CONTINUUM_MASTERY_LABELS,
  type ContinuumCourseAssembly,
  type ContinuumMasteryState,
  type ContinuumScale,
} from "../types";

export type ScaleTwoPreviewProps = {
  course: ContinuumCourseAssembly | null;
  selectedNodeId: string | null;
  onZoomNode: (nodeId: string, scale: ContinuumScale) => void;
};

const MASTERY_BADGE_CLASSES: Record<ContinuumMasteryState, string> = {
  solid: "bg-vellum-jade-wash text-vellum-jade",
  usable: "bg-vellum-pine-wash text-vellum-pine",
  weak: "bg-vellum-ochre-wash text-vellum-ochre",
  untested: "bg-vellum-recess text-vellum-ink-3",
};

export function ScaleTwoPreview({ course, selectedNodeId, onZoomNode }: ScaleTwoPreviewProps) {
  if (!course) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12 text-center md:px-10">
        <GitBranch className="mx-auto size-7 text-vellum-ink-3" aria-hidden="true" />
        <h2 className="mt-3 font-serif text-lg font-semibold text-vellum-ink-1">
          请先在顶栏选择一门课程
        </h2>
        <p className="mt-1.5 text-sm text-vellum-ink-2">
          选定课程后，这里会呈现真实的知识节点脉络与前后置依赖。
        </p>
      </div>
    );
  }

  const { nodes, edges, confirmedCount, unconfirmedCount } = course.knowledge;
  const nodeLabelById = new Map(nodes.map((node) => [node.id, node.label]));

  return (
    <div className="mx-auto max-w-4xl px-5 py-7 pb-24 md:px-10">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-vellum-hairline-faint pb-5">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-vellum-pine-wash px-2.5 py-1 text-xs font-medium text-vellum-pine">
            <Sparkles className="size-3.5" aria-hidden="true" />
            脉络视图 · 实时知识图谱列表（第二阶段将升级交互画布）
          </div>
          <h1 className="mt-2.5 font-serif text-2xl font-semibold text-vellum-ink-1">
            {course.course.title} · 知识脉络
          </h1>
          <p className="mt-1 text-xs text-vellum-ink-2">
            共 {nodes.length} 个知识节点 · {edges.length} 条关联边（已确认 {confirmedCount} / 待确认 {unconfirmedCount}）
          </p>
        </div>
        <TransitionLink
          href={`/opening/courses/${course.course.id}`}
          className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-float px-3 py-1.5 text-xs font-medium text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
        >
          打开课程详情
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </TransitionLink>
      </header>

      {nodes.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-vellum-hairline-strong bg-vellum-recess/40 p-8 text-center">
          <GitBranch className="mx-auto size-6 text-vellum-ink-3" aria-hidden="true" />
          <h2 className="mt-2.5 font-serif text-base font-semibold text-vellum-ink-1">
            这门课程尚未生成知识节点
          </h2>
          <p className="mt-1.5 text-sm text-vellum-ink-2">
            为课程绑定讲义并完成解析后，知识脉络会自动出现在这里。
          </p>
          <TransitionLink
            href="/opening/library/new"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
          >
            上传课程讲义
          </TransitionLink>
        </section>
      ) : (
        <div className="space-y-6">
          <section aria-label="知识节点清单" className="grid gap-3 md:grid-cols-2">
            {nodes.map((node) => {
              const active = node.id === selectedNodeId;
              return (
                <article
                  key={node.id}
                  className={`rounded-2xl border p-4 transition ${
                    active
                      ? "border-vellum-pine bg-vellum-float shadow-xs"
                      : "border-vellum-hairline bg-vellum-paper hover:bg-vellum-hover/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="font-serif text-base font-semibold text-vellum-ink-1">
                        {node.label}
                      </h2>
                      <div className="mt-1 text-xs text-vellum-ink-3">
                        {node.kind} · {node.evidenceChunkCount} 处原文依据
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${MASTERY_BADGE_CLASSES[node.masteryState]}`}
                    >
                      {CONTINUUM_MASTERY_LABELS[node.masteryState]}
                    </span>
                  </div>

                  {node.description ? (
                    <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-vellum-ink-2">
                      {node.description}
                    </p>
                  ) : null}

                  {node.prerequisiteIds.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-vellum-ink-3">
                      <span>前置：</span>
                      {node.prerequisiteIds.map((pid) => (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onZoomNode(pid, 4)}
                          className="rounded-md bg-vellum-recess px-2 py-0.5 text-vellum-ink-2 hover:bg-vellum-hover hover:text-vellum-ink-1"
                        >
                          {nodeLabelById.get(pid) ?? pid}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="mt-3.5 flex items-center justify-end gap-2 border-t border-vellum-hairline-faint pt-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => onZoomNode(node.id, 3)}
                      className="inline-flex items-center gap-1 text-vellum-ink-2 hover:text-vellum-ink-1"
                    >
                      <Layers className="size-3.5" aria-hidden="true" />
                      骨架
                    </button>
                    <button
                      type="button"
                      onClick={() => onZoomNode(node.id, 4)}
                      className="inline-flex items-center gap-1 font-medium text-vellum-pine hover:underline"
                    >
                      深入精学
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </article>
              );
            })}
          </section>

          {edges.length > 0 ? (
            <section
              aria-label="前置与推导关系"
              className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
            >
              <h2 className="font-serif text-sm font-semibold text-vellum-ink-1">
                概念依赖边（{edges.length}）
              </h2>
              <ul className="mt-3 space-y-2 text-xs text-vellum-ink-2">
                {edges.slice(0, 24).map((edge) => (
                  <li
                    key={`${edge.from}-${edge.to}-${edge.kind}`}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-vellum-recess/60 px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => onZoomNode(edge.from, 4)}
                      className="font-medium text-vellum-ink-1 hover:text-vellum-pine"
                    >
                      {nodeLabelById.get(edge.from) ?? edge.from}
                    </button>
                    <span className="text-vellum-ink-3" aria-hidden="true">
                      →
                    </span>
                    <button
                      type="button"
                      onClick={() => onZoomNode(edge.to, 4)}
                      className="font-medium text-vellum-ink-1 hover:text-vellum-pine"
                    >
                      {nodeLabelById.get(edge.to) ?? edge.to}
                    </button>
                    <span className="ml-auto rounded-full border border-vellum-hairline bg-vellum-paper px-2 py-0.5 text-[11px] text-vellum-ink-3">
                      {edge.kind}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
