"use client";

import {
  PROTOCOL_BRIDGE_SCOPES,
  isLocalhostEndpointUrl,
  type ProtocolBridgeConnectorView,
  type ProtocolBridgeInboundTokenView,
  type ProtocolBridgeKind,
  type ProtocolBridgeScope,
} from "@aistudy/contracts";
import { ArrowUpRight, Check, Copy, Link2, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ui } from "../design/ui";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { userFacingMessage } from "../../../lib/user-facing-error";

type DiscoveredResource = { uri: string; name: string; description?: string; mimeType?: string };
type DiscoveredTool = { name: string; description?: string };
type DiscoveredA2aCard = { name: string; description?: string; serviceUrl: string; skills: string[] };

type ProbeState =
  | { protocol: "mcp"; resources: DiscoveredResource[]; tools: DiscoveredTool[] }
  | { protocol: "a2a"; agentCard: DiscoveredA2aCard };

type ImportedReceipt = { sourceId: string; name: string; bytes: number; parseState?: string };

const SCOPE_LABELS: Record<ProtocolBridgeScope, string> = {
  "materials:read": "读取学习资料",
  "materials:write": "导入学习资料",
  "notes:write": "保存学习笔记",
  "cards:write": "生成复习卡片",
  "status:read": "查看学习进度",
};

const DEFAULT_SCOPES: ProtocolBridgeScope[] = ["materials:write", "notes:write", "cards:write", "status:read"];

export function ProtocolBridgePanel() {
  const [connectors, setConnectors] = useState<ProtocolBridgeConnectorView[]>([]);
  const [tokens, setTokens] = useState<ProtocolBridgeInboundTokenView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Outbound form
  const [protocol, setProtocol] = useState<ProtocolBridgeKind>("mcp");
  const [label, setLabel] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [probeMap, setProbeMap] = useState<Record<string, ProbeState>>({});
  const [promptMap, setPromptMap] = useState<Record<string, string>>({});
  const [imported, setImported] = useState<ImportedReceipt | null>(null);

  // Inbound PAT form
  const [tokenLabel, setTokenLabel] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ProtocolBridgeScope[]>(DEFAULT_SCOPES);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = useMemo(
    () => (typeof window !== "undefined" ? window.location.origin : "https://your-aistudy-host"),
    [],
  );
  const mcpEndpointUrl = `${origin}/api/opening/mcp`;
  const a2aCardUrl = `${origin}/api/opening/a2a/agent-card`;
  const showLocalGuide = isLocalhostEndpointUrl(endpointUrl);

  const mcpSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            aistudy: {
              url: mcpEndpointUrl,
              headers: {
                Authorization: `Bearer ${mintedToken ?? "asp_pat_你的访问令牌"}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpointUrl, mintedToken],
  );

  const load = useCallback(async (signal?: AbortSignal) => {
    if (typeof fetch !== "function") return;
    setLoading(true);
    try {
      const res = await fetch("/api/opening/protocol-bridge", { cache: "no-store", signal });
      const data = (await res.json().catch(() => null)) as {
        connectors?: ProtocolBridgeConnectorView[];
        inboundTokens?: ProtocolBridgeInboundTokenView[];
        error?: { message?: string };
      } | null;
      if (signal?.aborted) return;
      if (!res.ok) {
        setError(data?.error?.message ?? "外部连接信息暂时无法读取。");
        return;
      }
      setConnectors(Array.isArray(data?.connectors) ? data.connectors : []);
      setTokens(Array.isArray(data?.inboundTokens) ? data.inboundTokens : []);
      setError("");
    } catch (failure) {
      if (!signal?.aborted) {
        setError(userFacingMessage(failure, "外部连接信息暂时无法读取。"));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
    } catch {
      setError("复制失败，请手动选中复制。");
    }
  }

  async function handleAddConnector() {
    if (!label.trim() || !endpointUrl.trim() || showLocalGuide || busyKey) return;
    setBusyKey("add-connector");
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/opening/protocol-bridge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "connector",
          protocol,
          label: label.trim(),
          endpointUrl: endpointUrl.trim(),
          ...(bearerToken.trim() ? { bearerToken: bearerToken.trim() } : {}),
          enabled: true,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        setError(data?.error?.message ?? "添加外部资料源失败。");
        return;
      }
      setLabel("");
      setEndpointUrl("");
      setBearerToken("");
      setNotice("已保存外部资料源，点击「探测内容」即可浏览可导入资料。");
      await load();
    } catch (failure) {
      setError(userFacingMessage(failure, "添加外部资料源失败。"));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleProbe(connector: ProtocolBridgeConnectorView) {
    if (busyKey) return;
    setBusyKey(`probe:${connector.id}`);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/opening/protocol-bridge/${encodeURIComponent(connector.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "probe" }),
      });
      const data = (await res.json().catch(() => null)) as (ProbeState & { error?: { message?: string } }) | null;
      if (!res.ok) {
        setError(data?.error?.message ?? "探测失败，请检查地址与令牌。");
        return;
      }
      if (data?.protocol === "mcp") {
        setProbeMap((prev) => ({ ...prev, [connector.id]: { protocol: "mcp", resources: data.resources, tools: data.tools } }));
        setNotice(`已连接 ${connector.label}：发现 ${data.resources.length} 项资料、${data.tools.length} 个工具。`);
      } else if (data?.protocol === "a2a") {
        setProbeMap((prev) => ({ ...prev, [connector.id]: { protocol: "a2a", agentCard: data.agentCard } }));
        setNotice(`已连接 ${data.agentCard.name}：发现 ${data.agentCard.skills.length} 项能力。`);
      }
      await load();
    } catch (failure) {
      setError(userFacingMessage(failure, "探测失败，请重试。"));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleImportMcp(connector: ProtocolBridgeConnectorView, payload: { mode: "resource"; uri: string; title: string } | { mode: "tool"; toolName: string; title: string }) {
    if (busyKey) return;
    setBusyKey(`import:${connector.id}:${payload.title}`);
    setError("");
    setNotice("");
    setImported(null);
    try {
      const res = await fetch(`/api/opening/protocol-bridge/${encodeURIComponent(connector.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "import", ...payload }),
      });
      const data = (await res.json().catch(() => null)) as (ImportedReceipt & { error?: { message?: string } }) | null;
      if (!res.ok || !data?.sourceId) {
        setError(data?.error?.message ?? "资料导入失败。");
        return;
      }
      setImported(data);
      setNotice(`已导入「${data.name}」，现在可以一键进入深度分析。`);
    } catch (failure) {
      setError(userFacingMessage(failure, "资料导入失败。"));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDelegateA2a(connector: ProtocolBridgeConnectorView) {
    const prompt = (promptMap[connector.id] ?? "").trim();
    if (!prompt || busyKey) return;
    setBusyKey(`delegate:${connector.id}`);
    setError("");
    setNotice("");
    setImported(null);
    try {
      const res = await fetch(`/api/opening/protocol-bridge/${encodeURIComponent(connector.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "delegate", prompt }),
      });
      const data = (await res.json().catch(() => null)) as (ImportedReceipt & { error?: { message?: string } }) | null;
      if (!res.ok || !data?.sourceId) {
        setError(data?.error?.message ?? "委派研究助手失败。");
        return;
      }
      setImported(data);
      setPromptMap((prev) => ({ ...prev, [connector.id]: "" }));
      setNotice(`已收下研究结果「${data.name}」，可立即开始学习分析。`);
    } catch (failure) {
      setError(userFacingMessage(failure, "委派研究助手失败。"));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDelete(id: string) {
    if (busyKey) return;
    setBusyKey(`del:${id}`);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/opening/protocol-bridge/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(data?.error?.message ?? "操作失败，请重试。");
        return;
      }
      setNotice("已移除或撤销。");
      await load();
    } catch (failure) {
      setError(userFacingMessage(failure, "操作失败，请重试。"));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMintToken() {
    if (!tokenLabel.trim() || selectedScopes.length === 0 || busyKey) return;
    setBusyKey("mint-token");
    setError("");
    setNotice("");
    setMintedToken(null);
    try {
      const res = await fetch("/api/opening/protocol-bridge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "token",
          label: tokenLabel.trim(),
          scopes: selectedScopes,
        }),
      });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: { message?: string } } | null;
      if (!res.ok || !data?.token) {
        setError(data?.error?.message ?? "生成访问令牌失败。");
        return;
      }
      setMintedToken(data.token);
      setTokenLabel("");
      setNotice("访问令牌已生成。完整令牌仅显示这一次，请立即复制保存。");
      await load();
    } catch (failure) {
      setError(userFacingMessage(failure, "生成访问令牌失败。"));
    } finally {
      setBusyKey(null);
    }
  }

  function toggleScope(scope: ProtocolBridgeScope) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  }

  return (
    <div className="space-y-6" data-testid="protocol-bridge-panel">
      {error ? (
        <div className="rounded-card border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs leading-6 text-danger" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-card border border-line bg-surface-2 px-3.5 py-2.5 text-xs leading-6 text-text" role="status">
          {notice}
        </div>
      ) : null}
      {imported ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line-strong bg-surface p-3.5 shadow-card">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-text">{imported.name}</p>
            <p className="mt-0.5 text-xs text-text-3">已导入 {imported.bytes} 字节 · 可直接发起拆解与提问</p>
          </div>
          <Link className={ui.primary} href={`/opening/agent?sourceId=${encodeURIComponent(imported.sourceId)}&analyze=1`}>
            导入并深度分析
            <ArrowUpRight aria-hidden="true" size={14} />
          </Link>
        </div>
      ) : null}

      <section className="space-y-4 rounded-card border border-line bg-surface p-4 shadow-card" aria-labelledby="pb-outbound-heading">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="pb-outbound-heading" className="flex items-center gap-2 text-sm font-semibold text-text">
              <Link2 aria-hidden="true" size={15} className="text-accent" />
              连接外部学习资料源（支持 MCP 资料库与 A2A 研究助手）
            </h2>
            <p className="mt-1 text-xs leading-6 text-text-2">
              绑定公网 HTTPS 的 Notion、GitHub、文档库或外部研究助手，一键拉取资料进入工作台分析。
            </p>
          </div>
          <button type="button" className={ui.quiet} disabled={loading} onClick={() => void load()}>
            <RefreshCw aria-hidden="true" size={14} />
            刷新
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="space-y-1 text-xs text-text-2">
            <span>连接类型</span>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as ProtocolBridgeKind)}
              className="min-h-10 w-full rounded-ctl border border-line-strong bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            >
              <option value="mcp">MCP 资料库</option>
              <option value="a2a">A2A 研究助手</option>
            </select>
          </label>
          <label className="space-y-1 text-xs text-text-2">
            <span>显示名称</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如：高数 Notion 笔记本"
              maxLength={120}
              className="min-h-10 w-full rounded-ctl border border-line-strong bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-xs text-text-2 sm:col-span-2">
            <span>HTTPS 地址</span>
            <input
              type="url"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder={protocol === "mcp" ? "https://docs.example.com/mcp" : "https://research.example.com"}
              className="min-h-10 w-full rounded-ctl border border-line-strong bg-surface px-3 font-mono text-sm text-text focus:border-accent focus:outline-none"
            />
          </label>
          {showLocalGuide ? (
            <div className="rounded-ctl border border-line-strong bg-surface-2 px-3 py-2.5 text-xs leading-6 text-text sm:col-span-2" role="note">
              检测到本地地址（localhost / 127.0.0.1）。云端工作台无法直接访问你电脑上的本地服务。
              如果你用的是 Cursor、Claude Desktop、Obsidian 或 DeepStudent，请直接在下方「让外部 AI 助手连入本账户」生成访问令牌，让本地助手主动把资料推过来。
            </div>
          ) : null}
          <label className="space-y-1 text-xs text-text-2 sm:col-span-2">
            <span>访问令牌（可选，保存后加密存储不回显）</span>
            <input
              type="password"
              value={bearerToken}
              onChange={(e) => setBearerToken(e.target.value)}
              autoComplete="off"
              placeholder="如目标服务需要 Bearer Token 请在此填写"
              className="min-h-10 w-full rounded-ctl border border-line-strong bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </label>
        </div>

        <div>
          <button
            type="button"
            className={ui.primary}
            disabled={busyKey === "add-connector" || !label.trim() || !endpointUrl.trim() || showLocalGuide}
            onClick={() => void handleAddConnector()}
          >
            {busyKey === "add-connector" ? <LoaderCircle aria-hidden="true" size={14} className="animate-spin" /> : <Plus aria-hidden="true" size={14} />}
            添加外部资料源
          </button>
        </div>

        <div className="space-y-3 border-t border-line pt-4">
          {loading ? <p className="text-xs text-text-3">正在读取已连接资料源…</p> : null}
          {!loading && connectors.length === 0 ? (
            <p className="text-xs text-text-3">还没有外部资料源。上方填写 HTTPS 地址即可添加。</p>
          ) : null}
          {connectors.map((connector) => {
            const probe = probeMap[connector.id];
            return (
              <div key={connector.id} className="space-y-3 rounded-ctl border border-line bg-surface-2/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text">
                      {connector.label}
                      <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] font-normal text-text-2">
                        {connector.protocol.toUpperCase()}
                      </span>
                    </p>
                    <p className="truncate font-mono text-xs text-text-3">{connector.endpointUrl}</p>
                    {connector.lastError ? <p className="mt-1 text-xs text-danger">{connector.lastError}</p> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className={ui.secondary}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleProbe(connector)}
                    >
                      {busyKey === `probe:${connector.id}` ? <LoaderCircle aria-hidden="true" size={14} className="animate-spin" /> : null}
                      探测内容
                    </button>
                    <button
                      type="button"
                      aria-label={`移除 ${connector.label}`}
                      className={ui.quiet}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleDelete(connector.id)}
                    >
                      <Trash2 aria-hidden="true" size={14} />
                    </button>
                  </div>
                </div>

                {probe?.protocol === "mcp" ? (
                  <div className="space-y-2 border-t border-line pt-2.5">
                    {probe.resources.map((res) => (
                      <div key={res.uri} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-text">{res.name}</span>
                        <button
                          type="button"
                          className={ui.secondary}
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleImportMcp(connector, { mode: "resource", uri: res.uri, title: res.name })}
                        >
                          导入并深度分析
                        </button>
                      </div>
                    ))}
                    {probe.tools.map((tool) => (
                      <div key={tool.name} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-text-2">工具：{tool.name}</span>
                        <button
                          type="button"
                          className={ui.quiet}
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleImportMcp(connector, { mode: "tool", toolName: tool.name, title: tool.name })}
                        >
                          拉取结果并导入
                        </button>
                      </div>
                    ))}
                    {probe.resources.length === 0 && probe.tools.length === 0 ? (
                      <p className="text-xs text-text-3">连接成功，但对方暂未列出可读取的资料或工具。</p>
                    ) : null}
                  </div>
                ) : null}

                {probe?.protocol === "a2a" ? (
                  <div className="space-y-2 border-t border-line pt-2.5">
                    <p className="text-xs text-text-2">
                      已发现：{probe.agentCard.name}
                      {probe.agentCard.skills.length ? ` · 能力：${probe.agentCard.skills.join("、")}` : ""}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={promptMap[connector.id] ?? ""}
                        onChange={(e) => setPromptMap((prev) => ({ ...prev, [connector.id]: e.target.value }))}
                        placeholder="告诉研究助手要整理什么资料（例如：梳理泰勒展开易错点）"
                        className="min-h-10 min-w-[14rem] flex-1 rounded-ctl border border-line-strong bg-surface px-3 text-xs text-text focus:border-accent focus:outline-none"
                      />
                      <button
                        type="button"
                        className={ui.primary}
                        disabled={Boolean(busyKey) || !(promptMap[connector.id] ?? "").trim()}
                        onClick={() => void handleDelegateA2a(connector)}
                      >
                        {busyKey === `delegate:${connector.id}` ? <LoaderCircle aria-hidden="true" size={14} className="animate-spin" /> : null}
                        委派并导入分析
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-4 rounded-card border border-line bg-surface p-4 shadow-card" aria-labelledby="pb-inbound-heading">
        <div>
          <h2 id="pb-inbound-heading" className="flex items-center gap-2 text-sm font-semibold text-text">
            <ShieldCheck aria-hidden="true" size={15} className="text-accent" />
            让外部 AI 助手连入本账户（Claude / Cursor / DeepStudent 一键导入资料）
          </h2>
          <p className="mt-1 text-xs leading-6 text-text-2">
            生成一个按需授权的访问令牌，把下面配置粘贴到你的本地助手里，就能直接导入资料、创建笔记或生成复习卡片。
          </p>
        </div>

        <div className="space-y-3">
          <label className="block space-y-1 text-xs text-text-2">
            <span>令牌备注名</span>
            <input
              type="text"
              value={tokenLabel}
              onChange={(e) => setTokenLabel(e.target.value)}
              placeholder="例如：我的 Cursor 笔记本"
              maxLength={120}
              className="min-h-10 w-full rounded-ctl border border-line-strong bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none sm:max-w-sm"
            />
          </label>
          <div className="flex flex-wrap gap-3">
            {PROTOCOL_BRIDGE_SCOPES.map((scope) => (
              <label key={scope} className="inline-flex cursor-pointer items-center gap-2 text-xs text-text">
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                  className="size-4 rounded accent-accent"
                />
                <span>{SCOPE_LABELS[scope]}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            className={ui.primary}
            disabled={busyKey === "mint-token" || !tokenLabel.trim() || selectedScopes.length === 0}
            onClick={() => void handleMintToken()}
          >
            {busyKey === "mint-token" ? <LoaderCircle aria-hidden="true" size={14} className="animate-spin" /> : <Plus aria-hidden="true" size={14} />}
            生成访问令牌
          </button>
        </div>

        {mintedToken ? (
          <div className="space-y-2 rounded-ctl border border-line-strong bg-surface-2 p-3">
            <p className="text-xs font-medium text-text">新生成的访问令牌（仅本次展示，关闭页面后不可再次查看）</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-text">
                {mintedToken}
              </code>
              <button type="button" className={ui.secondary} onClick={() => void copyText("pat", mintedToken)}>
                {copiedKey === "pat" ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
                {copiedKey === "pat" ? "已复制" : "复制令牌"}
              </button>
            </div>
          </div>
        ) : null}

        <div className="space-y-2 border-t border-line pt-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-text">MCP 接入配置（mcpServers JSON）</p>
            <button type="button" className={ui.quiet} onClick={() => void copyText("mcp-json", mcpSnippet)}>
              {copiedKey === "mcp-json" ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
              {copiedKey === "mcp-json" ? "已复制" : "复制配置"}
            </button>
          </div>
          <pre
            tabIndex={0}
            role="region"
            aria-label="MCP 接入配置 JSON"
            className="overflow-x-auto rounded-ctl border border-line bg-surface-2 p-3 font-mono text-xs leading-5 text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {mcpSnippet}
          </pre>
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-3">
            <span>A2A Agent Card 地址：</span>
            <code className="break-all font-mono text-text-2">{a2aCardUrl}</code>
            <button type="button" className={ui.quiet} onClick={() => void copyText("a2a-card", a2aCardUrl)}>
              {copiedKey === "a2a-card" ? "已复制" : "复制"}
            </button>
          </div>
        </div>

        <div className="space-y-2 border-t border-line pt-4">
          <p className="text-xs font-medium text-text">已签发的访问令牌</p>
          {tokens.length === 0 ? (
            <p className="text-xs text-text-3">暂无访问令牌。</p>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-ctl border border-line">
              {tokens.map((token) => (
                <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-text">
                      {token.label}
                      {token.revokedAt ? <span className="ml-2 text-danger">已撤销</span> : null}
                    </p>
                    <p className="mt-0.5 text-text-3">
                      权限：{token.scopes.map((s) => SCOPE_LABELS[s]).join("、")}
                    </p>
                  </div>
                  {!token.revokedAt ? (
                    <button
                      type="button"
                      className={ui.secondary}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleDelete(token.id)}
                    >
                      撤销
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
