import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  DEFAULT_OPENING_AI_SETTINGS,
  EMPTY_PROTOCOL_BRIDGE_CONFIG,
  PROTOCOL_BRIDGE_MAX_CONNECTORS,
  PROTOCOL_BRIDGE_MAX_TOKENS,
  openingAiSettingsSchema,
  parseStoredOpeningAiSettings,
  protocolBridgeConfigSchema,
  toConnectorView,
  toInboundTokenView,
  type ProtocolBridgeCapabilities,
  type ProtocolBridgeConfig,
  type ProtocolBridgeConnector,
  type ProtocolBridgeConnectorView,
  type ProtocolBridgeEncryptedToken,
  type ProtocolBridgeInboundToken,
  type ProtocolBridgeInboundTokenView,
  type ProtocolBridgeKind,
  type ProtocolBridgeScope,
  type Scope,
} from "@aistudy/contracts";
import type { Sql } from "postgres";
import {
  CredentialVaultError,
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} from "../storage/opening-credential-vault";
import { WorkspacePreferencesError } from "./preferences";

const AUTH_HKDF_KEY_ID = "auth-hkdf-v1" as const;
const AUTH_TAG_LENGTH = 16;
const PAT_FORMAT_RE = /^asp_pat_([0-9a-f]{32})_([0-9a-f]{16})_([A-Za-z0-9_-]{32,128})$/;

export class ProtocolBridgeRepoError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "CONFLICT" | "LIMIT_EXCEEDED" | "VAULT_CONFIG",
    message: string,
  ) {
    super(message);
    this.name = "ProtocolBridgeRepoError";
  }
}

function deriveAuthFallbackKey(): Buffer {
  const secret = process.env.AUTH_SECRET?.trim() ?? "";
  if (secret.length < 32) {
    throw new CredentialVaultError(
      "Neither OPENING_CONNECTION_KEY nor AUTH_SECRET (>=32 chars) is configured for protocol bridge encryption",
    );
  }
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(secret, "utf8"), "aistudy-protocol-bridge-v1", "aes-256-gcm-key", 32),
  );
}

export function encryptProtocolBridgeToken(input: {
  workspaceId: string;
  connectorId: string;
  secret: string;
}): ProtocolBridgeEncryptedToken {
  if (process.env.OPENING_CONNECTION_KEY?.trim()) {
    const encrypted = encryptWorkspaceSecret({
      workspaceId: input.workspaceId,
      providerId: input.connectorId,
      secret: input.secret,
    });
    return {
      keyId: encrypted.keyId,
      nonceBase64: encrypted.nonce.toString("base64"),
      ciphertextBase64: encrypted.ciphertext.toString("base64"),
      authTagBase64: encrypted.authTag.toString("base64"),
    };
  }
  const key = deriveAuthFallbackKey();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: AUTH_TAG_LENGTH });
  cipher.setAAD(Buffer.from(JSON.stringify(["opening-protocol-bridge", input.workspaceId, input.connectorId, AUTH_HKDF_KEY_ID])));
  const ciphertext = Buffer.concat([cipher.update(input.secret, "utf8"), cipher.final()]);
  return {
    keyId: AUTH_HKDF_KEY_ID,
    nonceBase64: nonce.toString("base64"),
    ciphertextBase64: ciphertext.toString("base64"),
    authTagBase64: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptProtocolBridgeToken(input: {
  workspaceId: string;
  connectorId: string;
  token: ProtocolBridgeEncryptedToken;
}): string {
  const nonce = Buffer.from(input.token.nonceBase64, "base64");
  const ciphertext = Buffer.from(input.token.ciphertextBase64, "base64");
  const authTag = Buffer.from(input.token.authTagBase64, "base64");
  if (input.token.keyId === AUTH_HKDF_KEY_ID) {
    const key = deriveAuthFallbackKey();
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAAD(Buffer.from(JSON.stringify(["opening-protocol-bridge", input.workspaceId, input.connectorId, AUTH_HKDF_KEY_ID])));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }
  return decryptWorkspaceSecret({
    workspaceId: input.workspaceId,
    providerId: input.connectorId,
    keyId: input.token.keyId,
    nonce,
    ciphertext,
    authTag,
  });
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function formatUuidFromHex32(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export type ParsedProtocolBridgePat = {
  workspaceId: string;
  tokenId: string;
  secret: string;
};

export function parseProtocolBridgePat(rawToken: string): ParsedProtocolBridgePat | null {
  const match = PAT_FORMAT_RE.exec(rawToken.trim());
  if (!match) return null;
  return {
    workspaceId: formatUuidFromHex32(match[1]!),
    tokenId: match[2]!,
    secret: match[3]!,
  };
}

export type VerifiedProtocolBridgeToken = {
  scope: Scope;
  tokenId: string;
  label: string;
  scopes: ProtocolBridgeScope[];
  allowedCourseIds?: string[];
};

export function verifyTokenSecret(secret: string, storedSha256Hex: string): boolean {
  const actual = Buffer.from(sha256Hex(secret), "hex");
  const expected = Buffer.from(storedSha256Hex, "hex");
  if (actual.length !== 32 || expected.length !== 32) return false;
  return timingSafeEqual(actual, expected);
}

export function createOpeningProtocolBridgeRepository(sql: Sql) {
  async function readConfig(scope: Scope): Promise<ProtocolBridgeConfig> {
    const rows = await sql`SELECT p.ai_settings FROM workspaces w
      LEFT JOIN workspace_preferences p ON p.workspace_id=w.id
      WHERE w.id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}`;
    if (!rows.length) throw new WorkspacePreferencesError("NOT_FOUND", "Workspace not found");
    const parsed = parseStoredOpeningAiSettings(rows[0]!.ai_settings);
    return parsed.settings.protocolBridge ?? EMPTY_PROTOCOL_BRIDGE_CONFIG;
  }

  async function mutateConfig<T>(
    scope: Scope,
    mutator: (prev: ProtocolBridgeConfig) => { next: ProtocolBridgeConfig; result: T },
  ): Promise<T> {
    return (await sql.begin(async (tx) => {
      const owner = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
        AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
      if (!owner.length) throw new WorkspacePreferencesError("NOT_FOUND", "Workspace not found");
      const existingRows = await tx`SELECT ai_settings FROM workspace_preferences WHERE workspace_id=${scope.workspaceId} FOR UPDATE`;
      const current = parseStoredOpeningAiSettings(existingRows[0]?.ai_settings ?? null);
      const prevConfig = current.settings.protocolBridge ?? EMPTY_PROTOCOL_BRIDGE_CONFIG;
      const { next, result } = mutator(prevConfig);
      const validatedBridge = protocolBridgeConfigSchema.parse(next);
      const { protocolBridge: _prevBridge, ...baseSettings } = current.settings;
      const merged = openingAiSettingsSchema.parse({
        ...(current.saved ? baseSettings : DEFAULT_OPENING_AI_SETTINGS),
        protocolBridge: validatedBridge,
      });
      await tx`INSERT INTO workspace_preferences (workspace_id,ai_settings)
        VALUES (${scope.workspaceId},${tx.json(merged)})
        ON CONFLICT(workspace_id) DO UPDATE SET ai_settings=EXCLUDED.ai_settings,updated_at=now()`;
      return result;
    })) as T;
  }

  return {
    async listViews(scope: Scope): Promise<{
      connectors: ProtocolBridgeConnectorView[];
      inboundTokens: ProtocolBridgeInboundTokenView[];
    }> {
      const config = await readConfig(scope);
      return {
        connectors: config.connectors.map(toConnectorView),
        inboundTokens: config.inboundTokens.map(toInboundTokenView),
      };
    },

    async getConnectorWithSecret(scope: Scope, connectorId: string): Promise<{
      connector: ProtocolBridgeConnector;
      bearerToken?: string;
    }> {
      const config = await readConfig(scope);
      const connector = config.connectors.find((item) => item.id === connectorId);
      if (!connector) throw new ProtocolBridgeRepoError("NOT_FOUND", "连接器不存在");
      const bearerToken = connector.encryptedToken
        ? decryptProtocolBridgeToken({
            workspaceId: scope.workspaceId,
            connectorId: connector.id,
            token: connector.encryptedToken,
          })
        : undefined;
      return { connector, bearerToken };
    },

    async createConnector(
      scope: Scope,
      input: {
        protocol: ProtocolBridgeKind;
        label: string;
        endpointUrl: string;
        bearerToken?: string;
        enabled: boolean;
      },
    ): Promise<ProtocolBridgeConnectorView> {
      const connectorId = randomUUID();
      const encryptedToken = input.bearerToken
        ? encryptProtocolBridgeToken({
            workspaceId: scope.workspaceId,
            connectorId,
            secret: input.bearerToken,
          })
        : undefined;
      return mutateConfig(scope, (prev) => {
        if (prev.connectors.length >= PROTOCOL_BRIDGE_MAX_CONNECTORS) {
          throw new ProtocolBridgeRepoError("LIMIT_EXCEEDED", `最多支持 ${PROTOCOL_BRIDGE_MAX_CONNECTORS} 个外部连接器`);
        }
        const record: ProtocolBridgeConnector = {
          id: connectorId,
          protocol: input.protocol,
          label: input.label,
          endpointUrl: input.endpointUrl,
          enabled: input.enabled,
          ...(encryptedToken ? { encryptedToken } : {}),
          createdAt: new Date().toISOString(),
        };
        return {
          next: { ...prev, connectors: [...prev.connectors, record] },
          result: toConnectorView(record),
        };
      });
    },

    async recordConnectorCheck(
      scope: Scope,
      connectorId: string,
      patch: {
        cachedCapabilities?: ProtocolBridgeCapabilities;
        lastError?: string | null;
      },
    ): Promise<ProtocolBridgeConnectorView> {
      return mutateConfig(scope, (prev) => {
        const idx = prev.connectors.findIndex((item) => item.id === connectorId);
        if (idx === -1) throw new ProtocolBridgeRepoError("NOT_FOUND", "连接器不存在");
        const existing = prev.connectors[idx]!;
        const updated: ProtocolBridgeConnector = {
          ...existing,
          ...(patch.cachedCapabilities !== undefined ? { cachedCapabilities: patch.cachedCapabilities } : {}),
          lastCheckedAt: new Date().toISOString(),
          lastError: patch.lastError === undefined ? null : patch.lastError?.slice(0, 400) ?? null,
        };
        const nextConnectors = [...prev.connectors];
        nextConnectors[idx] = updated;
        return {
          next: { ...prev, connectors: nextConnectors },
          result: toConnectorView(updated),
        };
      });
    },

    async deleteConnector(scope: Scope, connectorId: string): Promise<boolean> {
      return mutateConfig(scope, (prev) => {
        const nextConnectors = prev.connectors.filter((item) => item.id !== connectorId);
        if (nextConnectors.length === prev.connectors.length) {
          throw new ProtocolBridgeRepoError("NOT_FOUND", "连接器不存在");
        }
        return { next: { ...prev, connectors: nextConnectors }, result: true };
      });
    },

    async mintInboundToken(
      scope: Scope,
      input: {
        label: string;
        scopes: ProtocolBridgeScope[];
        allowedCourseIds?: string[];
      },
    ): Promise<{ token: string; record: ProtocolBridgeInboundTokenView }> {
      const tokenId = randomBytes(8).toString("hex");
      const secret = randomBytes(32).toString("base64url");
      const plaintextToken = `asp_pat_${scope.workspaceId.replaceAll("-", "")}_${tokenId}_${secret}`;
      const uniqueScopes = [...new Set(input.scopes)];
      const uniqueCourses = input.allowedCourseIds?.length ? [...new Set(input.allowedCourseIds)] : undefined;
      const entry: ProtocolBridgeInboundToken = {
        id: tokenId,
        label: input.label,
        secretSha256: sha256Hex(secret),
        scopes: uniqueScopes,
        ...(uniqueCourses ? { allowedCourseIds: uniqueCourses } : {}),
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      };
      return mutateConfig(scope, (prev) => {
        if (prev.inboundTokens.length >= PROTOCOL_BRIDGE_MAX_TOKENS) {
          throw new ProtocolBridgeRepoError("LIMIT_EXCEEDED", `最多保留 ${PROTOCOL_BRIDGE_MAX_TOKENS} 个访问令牌`);
        }
        return {
          next: { ...prev, inboundTokens: [...prev.inboundTokens, entry] },
          result: { token: plaintextToken, record: toInboundTokenView(entry) },
        };
      });
    },

    async revokeInboundToken(scope: Scope, tokenId: string): Promise<ProtocolBridgeInboundTokenView> {
      return mutateConfig(scope, (prev) => {
        const idx = prev.inboundTokens.findIndex((item) => item.id === tokenId);
        if (idx === -1) throw new ProtocolBridgeRepoError("NOT_FOUND", "访问令牌不存在");
        const existing = prev.inboundTokens[idx]!;
        const updated: ProtocolBridgeInboundToken = {
          ...existing,
          revokedAt: existing.revokedAt ?? new Date().toISOString(),
        };
        const nextTokens = [...prev.inboundTokens];
        nextTokens[idx] = updated;
        return {
          next: { ...prev, inboundTokens: nextTokens },
          result: toInboundTokenView(updated),
        };
      });
    },

    async verifyInboundToken(rawToken: string): Promise<VerifiedProtocolBridgeToken | null> {
      const parsedPat = parseProtocolBridgePat(rawToken);
      if (!parsedPat) return null;
      const rows = await sql`SELECT w.id AS workspace_id, w.owner_user_id, p.ai_settings
        FROM workspaces w
        LEFT JOIN workspace_preferences p ON p.workspace_id=w.id
        WHERE w.id=${parsedPat.workspaceId}`;
      const row = rows[0];
      if (!row) return null;
      const parsedSettings = parseStoredOpeningAiSettings(row.ai_settings ?? null);
      const bridge = parsedSettings.settings.protocolBridge;
      if (!bridge) return null;
      const entry = bridge.inboundTokens.find((item) => item.id === parsedPat.tokenId);
      if (!entry || entry.revokedAt) return null;
      if (!verifyTokenSecret(parsedPat.secret, entry.secretSha256)) return null;

      const scope: Scope = {
        workspaceId: String(row.workspace_id),
        ownerUserId: String(row.owner_user_id),
      };
      // Touch lastUsedAt under row lock without failing auth on transient lock contention.
      await mutateConfig(scope, (prev) => {
        const idx = prev.inboundTokens.findIndex((item) => item.id === parsedPat.tokenId);
        if (idx === -1 || prev.inboundTokens[idx]!.revokedAt) {
          return { next: prev, result: null };
        }
        const nextTokens = [...prev.inboundTokens];
        nextTokens[idx] = { ...prev.inboundTokens[idx]!, lastUsedAt: new Date().toISOString() };
        return { next: { ...prev, inboundTokens: nextTokens }, result: null };
      }).catch(() => undefined);

      return {
        scope,
        tokenId: entry.id,
        label: entry.label,
        scopes: entry.scopes,
        ...(entry.allowedCourseIds?.length ? { allowedCourseIds: entry.allowedCourseIds } : {}),
      };
    },
  };
}
