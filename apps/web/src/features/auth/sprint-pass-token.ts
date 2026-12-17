import { createPrivateKey, createPublicKey, KeyObject, sign, verify } from "node:crypto";
import { z } from "zod";

const payloadSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{6,48}$/),
  sku: z.enum(["trial_3", "finals_21d", "kaoyan_90d"]),
  days: z.number().int().min(1).max(365),
  iat: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type SprintPass = z.infer<typeof payloadSchema>;

function readPublicKey(input: string) {
  const key = input.trim();
  if (key.startsWith("-----BEGIN PUBLIC KEY-----")) {
    return createPublicKey(key);
  }
  const bytes = Buffer.from(key, "base64");
  if (bytes.toString("base64url") !== key.replace(/\+/g, "-").replace(/\//g, "_").replace(/={1,2}$/, "")) {
    throw new Error("Invalid public key encoding");
  }
  // RFC 8410 SubjectPublicKeyInfo header for a raw Ed25519 public key.
  const spki = bytes.length === 32
    ? Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), bytes])
    : bytes;
  return createPublicKey({ key: spki, type: "spki", format: "der" });
}

export function signSprintPassToken(payload: SprintPass, privateKey: KeyObject | string | Buffer): string {
  const key = privateKey instanceof KeyObject ? privateKey : createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected Ed25519 signing key");
  const { id, sku, days, iat } = payloadSchema.parse(payload);
  const encoded = Buffer.from(JSON.stringify({ id, sku, days, iat })).toString("base64url");
  const message = `ASP1.${encoded}`;
  return `${message}.${sign(null, Buffer.from(message), key).toString("base64url")}`;
}

export function verifySprintPassToken(rawCode: unknown, publicKeyInput: string | undefined): SprintPass | null {
  if (typeof rawCode !== "string" || !publicKeyInput) return null;
  const parts = /^ASP1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(rawCode.trim());
  if (!parts?.[1] || !parts[2]) return null;
  const [, encoded, signature] = parts;
  const bytes = Buffer.from(encoded, "base64url");
  const sig = Buffer.from(signature, "base64url");
  if (sig.toString("base64url") !== signature || bytes.toString("base64url") !== encoded) return null;
  try {
    const key = readPublicKey(publicKeyInput);
    if (key.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from(`ASP1.${encoded}`), key, sig)) return null;
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return payloadSchema.parse(JSON.parse(json));
  } catch {
    return null;
  }
}
