import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OPENING_AI_SETTINGS,
  type OpeningAiSettings,
} from "@aistudy/contracts";
import {
  decryptProtocolBridgeToken,
  encryptProtocolBridgeToken,
  parseProtocolBridgePat,
  setOpeningAiSettingsInTx,
  verifyTokenSecret,
} from "@aistudy/database";
import { createHash } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { NextRequest } from "next/server";
import { middleware } from "../../../middleware";
import { buildA2aAgentCard, authenticateProtocolBridgeRequest, handleInboundMcpRpc } from "./service";

const mockReadOpeningSourceContent = vi.fn();
vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  readOpeningSourceContent: (...args: unknown[]) => mockReadOpeningSourceContent(...args),
}));

const wsId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const connId = "33333333-3333-4333-8333-333333333333";

afterEach(() => vi.unstubAllEnvs());

describe("protocol-bridge service & security counterexamples", () => {
  it("encrypts connector tokens with AUTH_SECRET HKDF fallback and fails closed without keys", () => {
    vi.stubEnv("OPENING_CONNECTION_KEY", "");
    vi.stubEnv("AUTH_SECRET", "");
    expect(() => encryptProtocolBridgeToken({ workspaceId: wsId, connectorId: connId, secret: "tok" })).toThrow();

    vi.stubEnv("AUTH_SECRET", "s".repeat(40));
    const encrypted = encryptProtocolBridgeToken({ workspaceId: wsId, connectorId: connId, secret: "my-mcp-secret" });
    expect(encrypted.keyId).toBe("auth-hkdf-v1");
    expect(decryptProtocolBridgeToken({ workspaceId: wsId, connectorId: connId, token: encrypted })).toBe("my-mcp-secret");
  });

  it("validates PAT format and rejects wrong secrets in constant time", () => {
    const rawSecret = "a".repeat(43);
    const hash = createHash("sha256").update(rawSecret).digest("hex");
    const token = `asp_pat_${wsId.replaceAll("-", "")}_0123456789abcdef_${rawSecret}`;
    const parsed = parseProtocolBridgePat(token);
    expect(parsed).toEqual({ workspaceId: wsId, tokenId: "0123456789abcdef", secret: rawSecret });
    expect(verifyTokenSecret(rawSecret, hash)).toBe(true);
    expect(verifyTokenSecret("b".repeat(43), hash)).toBe(false);
  });

  it("preserves protocolBridge when setOpeningAiSettingsInTx saves ordinary model settings", async () => {
    const bridge = {
      connectors: [],
      inboundTokens: [
        {
          id: "0123456789abcdef",
          label: "Cursor",
          secretSha256: "a".repeat(64),
          scopes: ["materials:write" as const],
          createdAt: "2026-12-18T10:00:00.000Z",
        },
      ],
    };
    let saved: OpeningAiSettings | null = { ...DEFAULT_OPENING_AI_SETTINGS, protocolBridge: bridge };
    const tx = Object.assign(
      async (strings: TemplateStringsArray) => {
        const query = strings.join("?");
        if (query.startsWith("SELECT ai_settings")) return [{ ai_settings: saved }];
        return [];
      },
      { json: (v: OpeningAiSettings) => { saved = v; return v; } },
    ) as unknown as TransactionSql;

    await setOpeningAiSettingsInTx(tx, { workspaceId: wsId, ownerUserId: userId }, {
      ...DEFAULT_OPENING_AI_SETTINGS,
      mode: "manual",
      defaultModelId: "m1",
      manualModelId: "m1",
    });
    expect(saved?.protocolBridge?.inboundTokens).toHaveLength(1);
    expect(saved?.manualModelId).toBe("m1");
  });

  it("rejects revoked or wrong-secret PATs with 401", async () => {
    const rawSecret = "a".repeat(43);
    const hash = createHash("sha256").update(rawSecret).digest("hex");
    const token = `asp_pat_${wsId.replaceAll("-", "")}_0123456789abcdef_${rawSecret}`;
    const revokedSql = (async () => [{
      workspace_id: wsId,
      owner_user_id: userId,
      ai_settings: {
        ...DEFAULT_OPENING_AI_SETTINGS,
        protocolBridge: {
          connectors: [],
          inboundTokens: [{
            id: "0123456789abcdef",
            label: "Revoked",
            secretSha256: hash,
            scopes: ["status:read"],
            createdAt: "2026-12-18T10:00:00.000Z",
            revokedAt: "2026-12-18T11:00:00.000Z",
          }],
        },
      },
    }]) as unknown as Sql;
    const req = new Request("https://app.example.com/api/opening/mcp", {
      headers: { authorization: `Bearer ${token}` },
    });
    await expect(authenticateProtocolBridgeRequest(revokedSql, req)).rejects.toMatchObject({ status: 401 });
  });

  it("enforces token scopes on inbound MCP tools/call and builds A2A agent card", async () => {
    const sql = {} as Sql;
    const auth = {
      scope: { workspaceId: wsId, ownerUserId: userId },
      tokenId: "0123456789abcdef",
      label: "ReadOnly",
      scopes: ["status:read" as const],
    };
    const principal = { userId, workspaceId: wsId, sessionId: "pat:0123456789abcdef" };
    const init = await handleInboundMcpRpc(sql, auth, principal, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(init.status).toBe(200);
    expect((init.body?.result as { protocolVersion: string }).protocolVersion).toBe("2025-06-18");

    const denied = await handleInboundMcpRpc(sql, auth, principal, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "import_study_material", arguments: { content: "x" } },
    });
    expect(denied.body?.error).toBeDefined();

    const card = buildA2aAgentCard("https://app.example.com");
    expect(card.url).toBe("https://app.example.com/api/opening/a2a");
    expect(card.securitySchemes.bearer.type).toBe("http");
  });

  it("allows Origin-less Bearer POST on /api/opening/{mcp,a2a} while stripping cookies, and concatenates multi-page MCP reads", async () => {
    for (const path of ["/api/opening/mcp", "/api/opening/a2a"]) {
      const res = middleware(new NextRequest(`https://app.example.com${path}`, {
        method: "POST",
        headers: { authorization: "Bearer asp_pat_test", cookie: "session=secret" },
      }));
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expect(res.headers.get("x-middleware-override-headers")?.split(",")).toContain("authorization");
      expect(res.headers.get("x-middleware-override-headers")?.split(",")).not.toContain("cookie");
      expect(res.headers.get("x-middleware-request-authorization")).toBe("Bearer asp_pat_test");
      expect(res.headers.get("x-middleware-request-cookie")).toBeNull();
    }
    const regularDenied = middleware(new NextRequest("https://app.example.com/api/opening/protocol-bridge", { method: "POST" }));
    expect(regularDenied.status).toBe(403);

    const srcId = "44444444-4444-4444-8444-444444444444";
    const guardSql = (async () => [{ id: srcId, name: "MultiPage.pdf" }]) as unknown as Sql;
    const auth = { scope: { workspaceId: wsId, ownerUserId: userId }, tokenId: "0123456789abcdef", label: "Reader", scopes: ["materials:read" as const] };
    const principal = { userId, workspaceId: wsId, sessionId: "pat:0123456789abcdef" };

    mockReadOpeningSourceContent
      .mockResolvedValueOnce({ sourceId: srcId, version: 3, currentVersion: 3, page: 1, pages: [1, 2], pageKind: "physical", readablePages: 2, characters: 12, text: "PAGE1", truncated: false })
      .mockResolvedValueOnce({ sourceId: srcId, version: 3, currentVersion: 3, page: 2, pages: [1, 2], pageKind: "physical", readablePages: 2, characters: 12, text: "PAGE2", truncated: false });
    const full = await handleInboundMcpRpc(guardSql, auth, principal, {
      jsonrpc: "2.0", id: 10, method: "resources/read", params: { uri: `aistudy://materials/${srcId}` },
    });
    expect((full.body?.result as { contents: Array<{ text: string }> }).contents[0]?.text).toBe("PAGE1\n\nPAGE2");
    expect(mockReadOpeningSourceContent).toHaveBeenLastCalledWith(guardSql, auth.scope, srcId, { version: 3, page: 2 });

    mockReadOpeningSourceContent.mockResolvedValueOnce({
      sourceId: srcId, version: 3, currentVersion: 3, page: 1, pages: [1, 2], pageKind: "physical", readablePages: 2, characters: 25000, text: "X".repeat(20000), truncated: true,
    });
    const truncatedRes = await handleInboundMcpRpc(guardSql, auth, principal, {
      jsonrpc: "2.0", id: 11, method: "resources/read", params: { uri: `aistudy://materials/${srcId}` },
    });
    expect(truncatedRes.body?.error).toBeDefined();
  });
});
