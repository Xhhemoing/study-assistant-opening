import { describe, expect, it } from "vitest";
import {
  isLocalhostEndpointUrl,
  protocolBridgeConfigSchema,
  protocolBridgeConnectorSchema,
  protocolBridgeCreateInputSchema,
  toConnectorView,
  toInboundTokenView,
} from "./protocol-bridge";

const id = "11111111-1111-4111-8111-111111111111";
const now = "2026-12-18T10:00:00.000Z";

describe("protocol-bridge contracts", () => {
  it("accepts valid HTTPS connectors and redacts secrets from public views", () => {
    const connector = protocolBridgeConnectorSchema.parse({
      id,
      protocol: "mcp",
      label: "Notion Docs",
      endpointUrl: "https://mcp.example.com/v1",
      enabled: true,
      encryptedToken: { keyId: "auth-hkdf-v1", nonceBase64: "bm9uY2U=", ciphertextBase64: "Y3Q=", authTagBase64: "dGFn" },
      createdAt: now,
    });
    const view = toConnectorView(connector);
    expect(view.hasToken).toBe(true);
    expect("encryptedToken" in view).toBe(false);

    const config = protocolBridgeConfigSchema.parse({
      connectors: [connector],
      inboundTokens: [
        {
          id: "0123456789abcdef",
          label: "Cursor",
          secretSha256: "a".repeat(64),
          scopes: ["materials:write", "status:read"],
          createdAt: now,
        },
      ],
    });
    const tokenView = toInboundTokenView(config.inboundTokens[0]!);
    expect("secretSha256" in tokenView).toBe(false);
  });

  it("rejects non-HTTPS URLs and embedded credentials", () => {
    for (const endpointUrl of ["http://mcp.example.com", "https://user:pass@mcp.example.com", "ftp://mcp.example.com"]) {
      expect(
        protocolBridgeCreateInputSchema.safeParse({
          kind: "connector",
          protocol: "mcp",
          label: "Bad",
          endpointUrl,
        }).success,
      ).toBe(false);
    }
  });

  it("detects localhost URLs for client-side guidance", () => {
    expect(isLocalhostEndpointUrl("http://localhost:3000/mcp")).toBe(true);
    expect(isLocalhostEndpointUrl("https://127.0.0.1:8080/mcp")).toBe(true);
    expect(isLocalhostEndpointUrl("https://docs.example.com/mcp")).toBe(false);
  });
});
