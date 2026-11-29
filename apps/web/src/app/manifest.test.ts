import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("@blocknote/core/style.css", () => ({}));
vi.mock("./tailwind.css", () => ({}));

import manifest from "./manifest";
import { metadata, viewport } from "./layout";

const publicDir = fileURLToPath(new URL("../../public", import.meta.url));
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngHeader(iconUrl: string) {
  expect(iconUrl.startsWith("/")).toBe(true);
  const filePath = path.join(publicDir, iconUrl.slice(1));
  expect(existsSync(filePath)).toBe(true);
  const bytes = readFileSync(filePath);
  expect(bytes.length).toBeGreaterThanOrEqual(24);
  expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    sizeBytes: bytes.length,
  };
}

function parseSizes(sizes: string | undefined) {
  expect(sizes).toMatch(/^\d+x\d+$/);
  const [width, height] = sizes!.split("x").map(Number);
  return { width, height };
}

describe("minimal PWA manifest", () => {
  it("declares standalone metadata aligned with the editorial palette", () => {
    const result = manifest();
    expect(result.name).toBe("AIstudy");
    expect(result.short_name).toBe("AIstudy");
    expect(result.description).toBe("Lifelong learning platform");
    expect(result.start_url).toBe("/opening/today");
    expect(result.scope).toBe("/");
    expect(result.display).toBe("standalone");
    expect(result.lang).toBe("zh-CN");
    expect(result.background_color).toBe("#faf9f5");
    expect(result.theme_color).toBe("#faf9f5");
  });

  it("declares valid icon entries whose PNG files exist with matching IHDR dimensions", () => {
    const icons = manifest().icons ?? [];
    expect(icons).toEqual([
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);

    for (const icon of icons) {
      const expected = parseSizes(icon.sizes);
      const header = readPngHeader(icon.src);
      expect(header.width).toBe(expected.width);
      expect(header.height).toBe(expected.height);
    }
  });
});

describe("root layout PWA metadata and viewport", () => {
  it("exports viewport-fit cover and light/dark theme colors", () => {
    expect(viewport.viewportFit).toBe("cover");
    expect(viewport.themeColor).toEqual([
      { media: "(prefers-color-scheme: light)", color: "#faf9f5" },
      { media: "(prefers-color-scheme: dark)", color: "#1f1e1c" },
    ]);
  });

  it("exports applicationName, appleWebApp, and valid PNG icon references", () => {
    expect(metadata.applicationName).toBe("AIstudy");
    expect(metadata.appleWebApp).toEqual({
      capable: true,
      statusBarStyle: "default",
      title: "AIstudy",
    });

    const icons = metadata.icons as {
      icon: Array<{ url: string; sizes: string; type: string }>;
      apple: Array<{ url: string; sizes: string; type: string }>;
    };
    expect(icons.icon).toEqual([
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ]);
    expect(icons.apple).toEqual([
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ]);

    for (const entry of [...icons.icon, ...icons.apple]) {
      const expected = parseSizes(entry.sizes);
      const header = readPngHeader(entry.url);
      expect(header.width).toBe(expected.width);
      expect(header.height).toBe(expected.height);
    }
  });
});
