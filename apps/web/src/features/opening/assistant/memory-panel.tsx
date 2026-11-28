"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { OpeningApi } from "../client/api";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { inputClass, secondaryButtonClass, selectClass, textareaClass, ui } from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";

type BitemporalDisposition = "disputed" | "clarified" | "resolved_self_report";

const BITEMPORAL_DISPOSITIONS: readonly { value: BitemporalDisposition; label: string }[] = [
  { value: "disputed", label: "存在异议（原判定不准确）" },
  { value: "clarified", label: "补充说明（细化错因上下文）" },
  { value: "resolved_self_report", label: "自报已纠正（待后续复测核验）" },
];

function readCorrectionError(status: number, body: unknown): string {
  const record =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const message = typeof record?.message === "string" ? record.message : "";
  if (message) {
    const localized = userFacingMessage(new Error(message), "");
    if (localized) return localized;
  }
  if (status === 404) return "找不到这条待纠偏的学习记录。";
  if (status === 400) return "请填写有效的错因记录 ID（UUID）和纠偏说明。";
  if (status === 401 || status === 403) return "当前账号无权提交该错因纠偏。";
  return "提交错因纠偏失败，请稍后重试。";
}

export function memorySourceSummary(sourceTurnIds: string[], sourceIds?: string[]): string {
  const turns = `来源消息：${sourceTurnIds.length} 条`;
  return sourceIds === undefined
    ? turns
    : `${turns} · 关联资料：${sourceIds.length} 份`;
}

export function formatMemoryTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });
}

export function MemoryPanel({ api }: { api: OpeningApi }) {
  const [memories, setMemories] = useState<Awaited<ReturnType<OpeningApi["listMemory"]>>["items"]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [edgeId, setEdgeId] = useState("");
  const [disposition, setDisposition] = useState<BitemporalDisposition>("disputed");
  const [summary, setSummary] = useState("");
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionError, setCorrectionError] = useState("");
  const [correctionNotice, setCorrectionNotice] = useState("");

  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const memoryState = await api.listMemory();
    if (request !== requestId.current) return;
    setMemories(memoryState.items.filter((item) => item.status === "active" && item.kind !== "candidate"));
  }, [api]);

  useEffect(() => {
    let active = true;
    void refresh()
      .catch((error) => { if (active) setMessage(userFacingMessage(error, "记忆暂时无法读取")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  async function removeMemory(memory: (typeof memories)[number]) {
    if (!window.confirm("删除这条已确认记忆？这不会自动删除来源对话文本。")) return;
    const deleteSourceText = window.confirm("同时删除来源对话文本？此操作不可恢复。点击“确定”将删除来源文本，点击“取消”只删除记忆。\n\n注意：原始上传材料不会被删除。\n");
    setBusyId(memory.id);
    setMessage("");
    try {
      await api.decideMemory({
        id: memory.id,
        expectedVersion: memory.version,
        action: "delete",
        deleteSourceText,
        clientKey: `memory-delete-${memory.id}-${memory.version}-${deleteSourceText ? "text" : "memory"}`,
      });
      await refresh();
    } catch (error) {
      setMessage(userFacingMessage(error, "记忆删除失败；请刷新后重试"));
    } finally {
      setBusyId(null);
    }
  }

  async function submitBitemporalCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEdgeId = edgeId.trim();
    const trimmedSummary = summary.trim();
    if (!trimmedEdgeId || !trimmedSummary) {
      setCorrectionNotice("");
      setCorrectionError("请填写错因记录 ID 与纠偏说明。");
      return;
    }

    setCorrectionBusy(true);
    setCorrectionError("");
    setCorrectionNotice("");
    try {
      const response = await fetch("/api/opening/memory/bitemporal-correction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          edgeId: trimmedEdgeId,
          disposition,
          summary: trimmedSummary,
        }),
      });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        setCorrectionError(readCorrectionError(response.status, body));
        return;
      }

      const record =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : null;
      if (record?.status !== "learner_reported") {
        setCorrectionError("服务器返回状态异常，请稍后重试。");
        return;
      }

      setEdgeId("");
      setSummary("");
      setCorrectionNotice("已提交错因记忆纠偏（已标记为学习者自报，待后续练习核验）。");
    } catch {
      setCorrectionError("网络异常，错因记忆纠偏未提交，请稍后重试。");
    } finally {
      setCorrectionBusy(false);
    }
  }

  return (
    <section className="space-y-3 pt-3" aria-label="记忆管理">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-text">记忆管理</h2>
        <span className="text-xs text-text-2">记下的内容由你决定是否保留</span>
      </div>
      {message ? <div className="space-y-2"><p className="text-xs leading-5 text-danger" role="alert">{message}</p><button type="button" className={secondaryButtonClass} disabled={loading || Boolean(busyId)} onClick={() => { setLoading(true); setMessage(""); void refresh().catch((error) => setMessage(userFacingMessage(error, "记忆暂时无法读取"))).finally(() => setLoading(false)); }}>重新读取记忆</button></div> : null}
      {loading ? <p role="status" className="text-xs text-text-2">正在读取记忆…</p> : !message && !memories.length ? <p className="text-xs leading-5 text-text-2">暂无已确认记忆。</p> : null}
      {memories.length > 0 ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs font-medium text-text-2">已确认记忆</p>
          {memories.map((memory) => (
            <div key={memory.id} className="border-b border-line py-3">
              <p className="text-sm text-text">{memory.text}</p>
              <p className="mt-1 break-all text-xs text-text-2">{memory.kind === "temporary" ? "临时记忆" : "确认记忆"} · {memorySourceSummary(memory.sourceTurnIds)} · 创建于 <time dateTime={memory.createdAt}>{formatMemoryTime(memory.createdAt)}</time></p>
              <button type="button" disabled={busyId === memory.id} onClick={() => void removeMemory(memory)} className={`${secondaryButtonClass} mt-2 text-danger`}>删除记忆</button>
            </div>
          ))}
          <p className="text-xs text-text-2">删除的是记忆条目；原始学习材料不会因此删除。</p>
        </div>
      ) : null}
      <div className="rounded-xl border border-line bg-surface">
        <button
          type="button"
          aria-expanded={correctionOpen}
          onClick={() => setCorrectionOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-text hover:bg-surface-2"
        >
          <span>错因记忆纠偏</span>
          {correctionOpen ? (
            <ChevronDown size={14} aria-hidden="true" className="text-text-3" />
          ) : (
            <ChevronRight size={14} aria-hidden="true" className="text-text-3" />
          )}
        </button>

        {correctionOpen ? (
          <form
            aria-label="错因记忆纠偏表单"
            onSubmit={(event) => void submitBitemporalCorrection(event)}
            className="space-y-2.5 border-t border-line px-3.5 py-3"
          >
            <label className="block space-y-1 text-xs text-text-2">
              <span>错因记录 ID</span>
              <input
                type="text"
                aria-label="错因记录 ID"
                value={edgeId}
                disabled={correctionBusy}
                onChange={(event) => setEdgeId(event.target.value)}
                placeholder="例如：123e4567-e89b-42d3-a456-426614174000"
                className={`${inputClass} font-mono text-xs`}
              />
            </label>

            <label className="block space-y-1 text-xs text-text-2">
              <span>纠偏类型</span>
              <select
                aria-label="纠偏类型"
                value={disposition}
                disabled={correctionBusy}
                onChange={(event) => setDisposition(event.target.value as BitemporalDisposition)}
                className={`${selectClass} text-xs`}
              >
                {BITEMPORAL_DISPOSITIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs text-text-2">
              <span>纠偏说明</span>
              <textarea
                aria-label="纠偏说明"
                rows={3}
                maxLength={4096}
                value={summary}
                disabled={correctionBusy}
                onChange={(event) => setSummary(event.target.value)}
                placeholder="说明原判定哪里有误，或你已如何修正该错因…"
                className={`${textareaClass} min-h-20 text-xs leading-5`}
              />
            </label>

            {correctionError ? (
              <p role="alert" className="text-xs leading-5 text-danger">
                {correctionError}
              </p>
            ) : null}

            {correctionNotice ? (
              <p role="status" className="text-xs leading-5 text-text-2">
                {correctionNotice}
              </p>
            ) : null}

            <button type="submit" disabled={correctionBusy} className={ui.primary}>
              {correctionBusy ? "提交中…" : "提交纠偏"}
            </button>
          </form>
        ) : null}
      </div>
      <Link href="/opening/suggestions" className={`${secondaryButtonClass} w-full`}>前往建议收件箱确认记忆</Link>
    </section>
  );
}
