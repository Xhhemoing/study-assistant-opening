import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }));
vi.mock("next/navigation", () => ({ redirect }));

import OpeningAssistantPage from "./page";

describe("/opening/assistant redirect", () => {
  beforeEach(() => { redirect.mockClear(); });

  it("redirects to /opening/agent when there are no query parameters", async () => {
    await expect(OpeningAssistantPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/opening/agent");
  });

  it("preserves conversation, context, and repeated query parameters", async () => {
    await expect(
      OpeningAssistantPage({
        searchParams: Promise.resolve({
          conversation: "11111111-1111-4111-8111-111111111111",
          context: "none",
          tag: ["a", "b"],
        }),
      }),
    ).rejects.toThrow("REDIRECT:/opening/agent?conversation=11111111-1111-4111-8111-111111111111&context=none&tag=a&tag=b");
  });
});
