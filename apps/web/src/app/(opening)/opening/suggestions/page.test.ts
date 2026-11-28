import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }));
vi.mock("next/navigation", () => ({ redirect }));

import SuggestionsPage from "./page";

describe("/opening/suggestions redirect", () => {
  beforeEach(() => { redirect.mockClear(); });

  it("redirects to /opening/agent?panel=suggestions by default", async () => {
    await expect(SuggestionsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/opening/agent?panel=suggestions");
  });

  it("preserves tab=memory and enforces panel=suggestions", async () => {
    await expect(
      SuggestionsPage({ searchParams: Promise.resolve({ tab: "memory", panel: "other" }) }),
    ).rejects.toThrow("REDIRECT:/opening/agent?tab=memory&panel=suggestions");
  });
});
