// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { openingEntryHref, RootRedirect } from "./root-redirect";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  replace.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("RootRedirect", () => {
  it("maps workspace defaultEntry values to canonical opening routes", () => {
    expect(openingEntryHref("learn")).toBe("/opening/today");
    expect(openingEntryHref("explore")).toBe("/opening/agent");
    expect(openingEntryHref("library")).toBe("/opening/library?tab=notes");
    expect(openingEntryHref(null)).toBe("/opening/today");
    expect(openingEntryHref(undefined)).toBe("/opening/today");
  });

  it.each([
    ["learn", "/opening/today"],
    ["explore", "/opening/agent"],
    ["library", "/opening/library?tab=notes"],
    [null, "/opening/today"],
  ])("navigates authenticated defaultEntry=%s to %s", async (defaultEntry, expected) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ defaultEntry })));
    await act(async () => root.render(createElement(RootRedirect)));
    expect(replace).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it("redirects unauthenticated responses to /login", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
    await act(async () => root.render(createElement(RootRedirect)));
    expect(replace).toHaveBeenCalledExactlyOnceWith("/login");
  });

  it("shows an error alert when preferences fail to load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    await act(async () => root.render(createElement(RootRedirect)));
    expect(replace).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("暂时无法连接学习空间");
  });
});
