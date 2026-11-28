import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { legacyOpeningRedirectPath, middleware } from "./middleware";

const publicBase = "https://study.example";

describe("middleware explore and preview redirects", () => {
  it.each([
    ["/explore", "/opening/agent"],
    ["/explore/thread-1", "/opening/agent"],
    ["/preview", "/opening/today"],
    ["/preview/notebook", "/opening/today"],
  ])("redirects %s to %s with 307", (pathname, target) => {
    expect(legacyOpeningRedirectPath(pathname)).toBe(target);
    const response = middleware(new NextRequest(`${publicBase}${pathname}`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${publicBase}${target}`);
  });
});
