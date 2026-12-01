import { createHash, webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { safeRandomUUID, safeSha256Hex } from "./client-crypto";

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => vi.unstubAllGlobals());

describe("safeRandomUUID", () => {
  it("uses getRandomValues with the original receiver when randomUUID is unavailable", () => {
    const provider = {
      randomUUID: undefined,
      getRandomValues(bytes: Uint8Array) {
        expect(this).toBe(provider);
        return bytes.fill(0xff);
      },
    };
    vi.stubGlobal("crypto", provider);
    expect(safeRandomUUID()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("sets the version and variant even without crypto", () => {
    vi.stubGlobal("crypto", undefined);
    expect(safeRandomUUID()).toMatch(uuidV4);
  });

  it("prefers native randomUUID when available", () => {
    vi.stubGlobal("crypto", webcrypto);
    const native = vi.spyOn(webcrypto, "randomUUID");
    try {
      expect(safeRandomUUID()).toMatch(uuidV4);
      expect(native).toHaveBeenCalledOnce();
    } finally {
      native.mockRestore();
    }
  });
});

describe("safeSha256Hex", () => {
  it.each([
    ["empty", ""],
    ["short ASCII", "abc"],
    ["UTF-8", "讲义 café ∫ 📚"],
    ["55-byte padding boundary", "a".repeat(55)],
    ["56-byte padding boundary", "a".repeat(56)],
    ["exactly one block", "a".repeat(64)],
    ["more than one block", "abcd".repeat(23)],
    ["more than two blocks", "abcd".repeat(53)],
  ])("matches Node SHA-256 for %s without subtle crypto", async (_label, text) => {
    vi.stubGlobal("crypto", { subtle: undefined });
    const bytes = new TextEncoder().encode(text);
    await expect(safeSha256Hex(bytes)).resolves.toBe(createHash("sha256").update(bytes).digest("hex"));
  });

  it.each([undefined, webcrypto.subtle])("hashes only the supplied view (subtle: %s)", async (subtle) => {
    vi.stubGlobal("crypto", { subtle });
    const bytes = Uint8Array.of(42, 128, 0, 255, 17).subarray(1, 4);
    await expect(safeSha256Hex(bytes)).resolves.toBe(createHash("sha256").update(bytes).digest("hex"));
  });
});
