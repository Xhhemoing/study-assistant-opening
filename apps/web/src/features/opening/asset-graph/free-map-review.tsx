"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetGraphLens, AssetGraphNode, AssetGraphNodeId, AssetGraphPage } from "@aistudy/contracts";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { ui } from "../design/ui";
import { AssetGraphRequestError, type createAssetGraphClient } from "./asset-graph-client";
import { isGraphAccessDenied } from "./asset-graph-model";

type Candidate = { node: AssetGraphNode; reason: string; rank: number };
/** Ranking is limited to server-returned requirements; it never infers a failed or successful answer. */
export function chooseFreeMapReviewCandidate(nodes: readonly AssetGraphNode[]): Candidate | null {
  const candidates: Candidate[] = [];
  for (const node of nodes) {
    if (node.kind !== "requirement" || !node.summary || (node.summary.requirementStatus === "blocked" || node.summary.requirementStatus === null)) continue;
    const { requirementStatus: status, learnerState } = node.summary;
    if (status === "needs_correction") candidates.push({ node, rank: 0, reason: "这项要求有待纠错的作答，先重做出错的一步。" });
    else if (learnerState === "retest") candidates.push({ node, rank: 1, reason: "已到复测时间，需要再次独立检验。" });
    else if (status === "assisted") candidates.push({ node, rank: 2, reason: "上次是在受助后完成，接下来需要独立检验。" });
    else if (status === "needs_verification") candidates.push({ node, rank: 2, reason: "当前要求仍待独立检验，现有记录尚不足以确认达成。" });
    else if (learnerState === "hinted") candidates.push({ node, rank: 2, reason: "上次练习使用过提示，可再检查能否独立完成。" });
    else if (status === "unobserved") candidates.push({ node, rank: 3, reason: "这项要求暂无独立作答记录，可以先做一道题。" });
  }
  return candidates.sort((a, b) => a.rank - b.rank)[0] ?? null;
}

type Props = {
  client: Pick<ReturnType<typeof createAssetGraphClient>, "roots">;
  courseId: AssetGraphNodeId;
  lens: AssetGraphLens;
  visible: boolean;
  disabled: boolean;
  refreshToken: number;
  privacySequence: number;
  onChoose: (id: AssetGraphNodeId) => void;
  onDenied?: () => void;
  selectedRequirement?: AssetGraphNode | null;
};

export function FreeMapReview(props: Props) {
  // Contact marks belong only to this course in this opening of the map.
  return <CourseReview key={`${props.courseId}:${props.privacySequence}`} {...props} />;
}

function CourseReview({ client, courseId, lens, visible, disabled, refreshToken, onChoose, onDenied, selectedRequirement }: Props) {
  const [page, setPage] = useState<AssetGraphPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [contacted, setContacted] = useState<Set<string>>(new Set());
  const controller = useRef<AbortController | null>(null);
  const denied = useRef(onDenied);
  denied.current = onDenied;
  const read = useCallback(async (cursor?: string) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true); setError(""); setNotice("");
    if (!cursor) setPage(null);
    try {
      const latest = await client.roots({ context: { kind: "course", id: courseId }, lens, kinds: ["requirement"], include: ["summary"], limit: 40, ...(cursor ? { cursor } : {}) }, current.signal);
      if (current.signal.aborted) return;
      setPage(previous => cursor && previous ? { ...latest, nodes: [...new Map([...previous.nodes, ...latest.nodes].map(node => [node.id, node])).values()] } : latest);
    } catch (reason) {
      if (current.signal.aborted) return;
      setPage(null);
      setError(userFacingMessage(reason, "复习要求暂不可读取，请重试。"));
      if (reason instanceof AssetGraphRequestError && reason.code === "CURSOR_STALE") setNotice("关联范围已经变化，请重新读取当前复习要求。");
      if (reason instanceof AssetGraphRequestError && (isGraphAccessDenied(reason.code) || reason.code === "NOT_FOUND" || reason.code === "CURSOR_STALE")) denied.current?.();
    } finally { if (!current.signal.aborted) setLoading(false); }
  }, [client, courseId, lens]);
  useEffect(() => { setNotice(""); void read(); return () => controller.current?.abort(); }, [read, refreshToken]);
  const candidate = chooseFreeMapReviewCandidate(page?.nodes ?? []);
  const contactNode = selectedRequirement?.kind === "requirement" ? selectedRequirement : candidate?.node;
  const marked = contactNode ? contacted.has(contactNode.id) : false;
  return <section className={visible ? "mx-4 mb-4 space-y-3 rounded-tile border border-line bg-surface p-4 sm:mx-6" : "hidden"} aria-label="本次考前复习" hidden={!visible}>
    <div><h2 className="text-sm font-semibold">本次先复习哪一项</h2><p className="mt-1 text-xs leading-5 text-text-3">仅当前已加载的 {page?.nodes.length ?? 0} 项课程要求参与推荐。</p></div>
    {loading ? <p role="status" className="text-sm text-text-2">正在读取课程复习要求…</p> : null}
    {notice ? <p role="status" className="text-sm text-text-2">{notice}</p> : null}
    {error ? <div role="alert" className="space-y-2 text-sm"><p>{error}</p><button type="button" className={ui.secondary} disabled={loading || disabled} onClick={() => void read()}>重试读取复习要求</button></div> : null}
    {!loading && !error && candidate ? <>
      <p className="font-medium">{candidate.node.label}</p><p className="text-sm leading-6 text-text-2">{candidate.reason}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ui.primary} disabled={disabled} onClick={() => onChoose(candidate.node.id)}>在图中定位这项要求</button>
      </div>
    </> : !loading && !error ? <p className="text-sm text-text-2">当前已加载范围内没有可推荐的复习要求。你也可以在图中选择一项自行复习。</p> : null}
    {contactNode ? <div className="space-y-2 border-t border-line pt-3"><p className="text-sm text-text-2">本轮纸上复习：{contactNode.label}</p>
      <button type="button" className={ui.secondary} disabled={disabled || loading || Boolean(error)} aria-pressed={marked} onClick={() => setContacted(previous => { const next = new Set(previous); if (next.has(contactNode.id)) next.delete(contactNode.id); else next.add(contactNode.id); return next; })}>{marked ? "撤销本轮纸上复习" : "本轮已在纸上复习"}</button>
    </div> : null}
    <p className="text-xs leading-5 text-text-3">本次地图已标记 {contacted.size} 项。纸上复习仅表示接触，关闭本页后清除。</p>
    {page?.completeness === "partial" ? <p className="text-xs text-text-3">部分关联尚不可读取，推荐仅供核对。</p> : null}
    {page?.warnings.map(warning => <p key={warning} className="text-xs text-text-3">{warning}</p>)}
    {page?.page.nextCursor ? <button type="button" className={ui.secondary} disabled={loading || disabled} onClick={() => void read(page.page.nextCursor!)}>加载更多复习要求</button> : null}
  </section>;
}
