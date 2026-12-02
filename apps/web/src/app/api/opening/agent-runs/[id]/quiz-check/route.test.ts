import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const io = vi.hoisted(() => ({ sql: vi.fn(), requireScope: vi.fn() }));
vi.mock("../../../../../../features/opening/runtime", () => ({ requireOpeningScope: io.requireScope }));
const id = "11111111-1111-4111-8111-111111111111", stepJobId = "22222222-2222-4222-8222-222222222222";
const invoke = (answers: { questionId: string; answer: string }[]) => POST(new Request("https://test.example", {
  method: "POST", body: JSON.stringify({ stepJobId, answers }),
}), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  io.requireScope.mockResolvedValue({ sql: io.sql, scope: { workspaceId: "workspace", ownerUserId: "owner" } });
});

it("grades submitted objective answers and returns references for open questions", async () => {
  io.sql.mockResolvedValue([{ refs: [
    { questionId: "one", answer: "Five is prime", correctChoice: "5" },
    { questionId: "two", answer: "The reference", keyPoints: ["Point"] },
    { questionId: "unsubmitted", answer: "Private" },
  ] }]);
  const response = await invoke([{ questionId: "one", answer: "4" }, { questionId: "two", answer: "my answer" }]);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ feedback: [
    { questionId: "one", answer: "Five is prime", correctChoice: "5", correct: false },
    { questionId: "two", answer: "The reference", keyPoints: ["Point"], correct: null },
  ] });
  expect(io.sql.mock.calls[0]?.slice(1)).toEqual([id, "workspace", "owner", stepJobId]);
});

it("returns no answer content when the current scoped step is absent", async () => {
  io.sql.mockResolvedValue([]);
  const response = await invoke([{ questionId: "one", answer: "4" }]);
  expect(response.status).toBe(404);
  expect(await response.json()).not.toHaveProperty("feedback");
});
