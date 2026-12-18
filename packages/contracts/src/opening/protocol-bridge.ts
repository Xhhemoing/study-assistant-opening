import { z } from "zod";
import { sha256HexSchema, uuidSchema } from "./foundation";

export const PROTOCOL_BRIDGE_KINDS = ["mcp", "a2a"] as const;
export const protocolBridgeKindSchema = z.enum(PROTOCOL_BRIDGE_KINDS);
export type ProtocolBridgeKind = z.infer<typeof protocolBridgeKindSchema>;

export const PROTOCOL_BRIDGE_SCOPES = [
  "materials:read",
  "materials:write",
  "notes:write",
  "cards:write",
  "status:read",
] as const;
export const protocolBridgeScopeSchema = z.enum(PROTOCOL_BRIDGE_SCOPES);
export type ProtocolBridgeScope = z.infer<typeof protocolBridgeScopeSchema>;

export const PROTOCOL_BRIDGE_MAX_CONNECTORS = 24;
export const PROTOCOL_BRIDGE_MAX_TOKENS = 24;

export const protocolBridgeEncryptedTokenSchema = z
  .object({
    keyId: z.string().min(1).max(120),
    nonceBase64: z.string().min(1).max(64),
    ciphertextBase64: z.string().min(1).max(4096),
    authTagBase64: z.string().min(1).max(64),
  })
  .strict();
export type ProtocolBridgeEncryptedToken = z.infer<typeof protocolBridgeEncryptedTokenSchema>;

export const protocolBridgeCapabilitiesSchema = z
  .object({
    resourcesCount: z.number().int().nonnegative().max(10_000).optional(),
    tools: z.array(z.string().min(1).max(120)).max(64).optional(),
    skills: z.array(z.string().min(1).max(120)).max(64).optional(),
    agentName: z.string().min(1).max(120).optional(),
  })
  .strict();
export type ProtocolBridgeCapabilities = z.infer<typeof protocolBridgeCapabilitiesSchema>;

export const protocolBridgeHttpsUrlSchema = z
  .string()
  .trim()
  .min(8)
  .max(512)
  .refine((raw) => {
    try {
      const parsed = new URL(raw);
      return (
        parsed.protocol === "https:" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.hostname.length > 0
      );
    } catch {
      return false;
    }
  }, "endpointUrl must be a valid https:// URL without embedded credentials");

export const protocolBridgeConnectorSchema = z
  .object({
    id: uuidSchema,
    protocol: protocolBridgeKindSchema,
    label: z.string().trim().min(1).max(120),
    endpointUrl: protocolBridgeHttpsUrlSchema,
    enabled: z.boolean(),
    encryptedToken: protocolBridgeEncryptedTokenSchema.optional(),
    cachedCapabilities: protocolBridgeCapabilitiesSchema.optional(),
    lastCheckedAt: z.string().datetime({ offset: true }).nullable().optional(),
    lastError: z.string().max(400).nullable().optional(),
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type ProtocolBridgeConnector = z.infer<typeof protocolBridgeConnectorSchema>;

export const protocolBridgeInboundTokenIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

export const protocolBridgeInboundTokenSchema = z
  .object({
    id: protocolBridgeInboundTokenIdSchema,
    label: z.string().trim().min(1).max(120),
    secretSha256: sha256HexSchema,
    scopes: z.array(protocolBridgeScopeSchema).min(1).max(PROTOCOL_BRIDGE_SCOPES.length),
    allowedCourseIds: z.array(uuidSchema).max(32).optional(),
    createdAt: z.string().datetime({ offset: true }),
    lastUsedAt: z.string().datetime({ offset: true }).nullable().optional(),
    revokedAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict();
export type ProtocolBridgeInboundToken = z.infer<typeof protocolBridgeInboundTokenSchema>;

export const protocolBridgeConfigSchema = z
  .object({
    connectors: z.array(protocolBridgeConnectorSchema).max(PROTOCOL_BRIDGE_MAX_CONNECTORS),
    inboundTokens: z.array(protocolBridgeInboundTokenSchema).max(PROTOCOL_BRIDGE_MAX_TOKENS),
  })
  .strict();
export type ProtocolBridgeConfig = z.infer<typeof protocolBridgeConfigSchema>;

export const EMPTY_PROTOCOL_BRIDGE_CONFIG: ProtocolBridgeConfig = {
  connectors: [],
  inboundTokens: [],
};

/** Public view: strips encryptedToken ciphertext, exposing only hasToken boolean. */
export const protocolBridgeConnectorViewSchema = protocolBridgeConnectorSchema
  .omit({ encryptedToken: true })
  .extend({ hasToken: z.boolean() })
  .strict();
export type ProtocolBridgeConnectorView = z.infer<typeof protocolBridgeConnectorViewSchema>;

/** Public view: strips secretSha256 hash. */
export const protocolBridgeInboundTokenViewSchema = protocolBridgeInboundTokenSchema
  .omit({ secretSha256: true })
  .strict();
export type ProtocolBridgeInboundTokenView = z.infer<typeof protocolBridgeInboundTokenViewSchema>;

export const createConnectorInputSchema = z
  .object({
    kind: z.literal("connector"),
    protocol: protocolBridgeKindSchema,
    label: z.string().trim().min(1).max(120),
    endpointUrl: protocolBridgeHttpsUrlSchema,
    bearerToken: z.string().trim().min(1).max(2048).optional(),
    enabled: z.boolean().default(true),
  })
  .strict();
export type CreateConnectorInput = z.infer<typeof createConnectorInputSchema>;

export const mintInboundTokenInputSchema = z
  .object({
    kind: z.literal("token"),
    label: z.string().trim().min(1).max(120),
    scopes: z.array(protocolBridgeScopeSchema).min(1).max(PROTOCOL_BRIDGE_SCOPES.length),
    allowedCourseIds: z.array(uuidSchema).max(32).optional(),
  })
  .strict();
export type MintInboundTokenInput = z.infer<typeof mintInboundTokenInputSchema>;

export const protocolBridgeCreateInputSchema = z.discriminatedUnion("kind", [
  createConnectorInputSchema,
  mintInboundTokenInputSchema,
]);
export type ProtocolBridgeCreateInput = z.infer<typeof protocolBridgeCreateInputSchema>;

export const protocolBridgeActionInputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("probe") }).strict(),
  z.object({ action: z.literal("list-resources") }).strict(),
  z
    .object({
      action: z.literal("import"),
      mode: z.enum(["resource", "tool"]),
      uri: z.string().min(1).max(2048).optional(),
      toolName: z.string().min(1).max(120).optional(),
      args: z.record(z.string(), z.unknown()).optional(),
      courseId: uuidSchema.nullable().optional(),
      title: z.string().trim().min(1).max(120).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("delegate"),
      prompt: z.string().trim().min(1).max(8000),
      courseId: uuidSchema.nullable().optional(),
      courseContext: z.string().max(4000).optional(),
      title: z.string().trim().min(1).max(120).optional(),
    })
    .strict(),
]);
export type ProtocolBridgeActionInput = z.infer<typeof protocolBridgeActionInputSchema>;

export function toConnectorView(connector: ProtocolBridgeConnector): ProtocolBridgeConnectorView {
  const { encryptedToken, ...rest } = connector;
  return { ...rest, hasToken: encryptedToken !== undefined };
}

export function toInboundTokenView(token: ProtocolBridgeInboundToken): ProtocolBridgeInboundTokenView {
  const { secretSha256: _hidden, ...rest } = token;
  return rest;
}

export function isLocalhostEndpointUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const host = new URL(trimmed).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0";
  } catch {
    return /(?:^|\/\/)(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?:[:/]|$)/i.test(trimmed);
  }
}
