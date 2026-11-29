// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listShareablePitfalls } from "@aistudy/domain";
import { SharePitfallButton } from "./share-pitfall-button";

describe("SharePitfallButton", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("mints a catalog pitfall share token and displays open + copy controls", async () => {
    const pitfall = listShareablePitfalls()[1]!;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json(
        {
          pitfallId: pitfall.pitfallId,
          token: "payload.signature",
          sharePath: "/s/payload.signature",
          expiresAt: "2026-12-28T00:00:00.000Z",
        },
        { status: 201 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await act(async () =>
      root.render(<SharePitfallButton defaultPitfallId={pitfall.pitfallId} />),
    );

    const mintButton = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("生成易错点分享海报"),
    )!;
    await act(async () => mintButton.click());

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/opening/share",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ pitfallId: pitfall.pitfallId }),
      }),
    );

    const openLink = host.querySelector<HTMLAnchorElement>('a[href="/s/payload.signature"]');
    expect(openLink).not.toBeNull();

    const copyButton = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("复制链接"),
    )!;
    await act(async () => copyButton.click());
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/s/payload.signature"));
    expect(host.textContent).toContain("已复制");
  });

  it("distinguishes configuration 503 from generic service unavailable 503", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: "CONFIGURATION", message: "Share token signing is not configured" } },
            { status: 503 },
          ),
        )
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: "UNAVAILABLE", message: "Service busy" } },
            { status: 503 },
          ),
        ),
    );

    await act(async () => root.render(<SharePitfallButton />));
    const mintButton = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => mintButton.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("未完成配置");
    expect(host.querySelector('a[href^="/s/"]')).toBeNull();

    await act(async () => mintButton.click());
    const genericAlert = host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(genericAlert).toContain("暂不可用");
    expect(genericAlert).not.toContain("AUTH_SECRET");
  });

  it("shows network error feedback when fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await act(async () => root.render(<SharePitfallButton />));
    const mintButton = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => mintButton.click());

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("网络请求失败");
  });
});
