// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentStepSnapshot } from "@aistudy/contracts";
import { buildStepWorkshopArtifact, WorkshopPane, type WorkshopArtifact } from "./workshop-pane";

const api = vi.hoisted(() => ({ checkBlindQuiz: vi.fn(), saveOpeningCard: vi.fn() }));
vi.mock("./api", () => api);
let root: Root, host: HTMLDivElement;
const runId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
const quiz: WorkshopArtifact = { kind: "blind_quiz", title: "Quiz", stepJobId: jobId, runId, summaryText: "",
  questions: [{ questionId: "first", prompt: "Pick a prime", choices: ["4", "5"] }] };
const decide = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label)!;
const render = (artifact: WorkshopArtifact = quiz, scope = "quiz-a") => act(async () => root.render(
  <WorkshopPane artifact={artifact} onClose={vi.fn()} onDecideProposal={decide} blindQuizScopeKey={scope} />,
));

it("hides the reference until checking, restores submitted answers after remount and saves a missed question", async () => {
  api.checkBlindQuiz.mockResolvedValue([{ questionId: "first", answer: "Five is prime", correctChoice: "5", correct: false }]);
  api.saveOpeningCard.mockResolvedValue({});
  await render();
  expect(host.textContent).not.toContain("Five is prime");
  expect(button("提交并核对").disabled).toBe(true);
  await act(async () => host.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
  await act(async () => button("提交并核对").click());
  expect(api.checkBlindQuiz).toHaveBeenCalledExactlyOnceWith(runId, { stepJobId: jobId, answers: [{ questionId: "first", answer: "4" }] });
  expect(host.textContent).toContain("回答有误");
  await act(async () => button("保存为复习卡").click());
  expect(api.saveOpeningCard).toHaveBeenCalledExactlyOnceWith({ front: "Pick a prime", back: "Five is prime", cardId: expect.any(String) });
  expect(button("已保存为复习卡").disabled).toBe(true);
  await act(async () => root.render(null));
  await render();
  expect(host.querySelector<HTMLInputElement>('input[type="radio"]')!.checked).toBe(true);
  expect(host.textContent).toContain("作答已提交");
  expect(host.textContent).not.toContain("Five is prime");
  await render(quiz, "quiz-b");
  expect(host.querySelector<HTMLInputElement>('input[type="radio"]')!.checked).toBe(false);
});

it("still accepts answers when browser storage access is denied", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  await render();
  await act(async () => host.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
  expect(button("提交并核对").disabled).toBe(false);
});

it("shows both sides of a preview-only card and retries a failed save with the same card id across remounts", async () => {
  api.saveOpeningCard.mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce({});
  const timestamp = "2026-11-30T10:00:00.000Z";
  const step: AgentStepSnapshot = { jobId, runId, revision: 1, stepKey: "cards", stepKind: "candidate_cards", title: "Cards",
    state: "succeeded", error: null, createdAt: timestamp, updatedAt: timestamp, result: {
      summaryText: "", citations: [], artifactRefs: [], proposalIds: [],
      candidateCards: [{ front: "Vector?", back: "Magnitude and direction." }],
    } };
  const artifact = buildStepWorkshopArtifact(step, [], "conversation");
  await render(artifact);
  expect(host.textContent).toContain("Vector?");
  expect(host.textContent).toContain("Magnitude and direction.");
  await act(async () => button("保存为复习卡").click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("复习卡保存失败");
  // Remount before retrying to prove cardId survives pane close/reopen.
  await act(async () => root.render(null));
  await render(artifact);
  await act(async () => button("保存为复习卡").click());
  expect(api.saveOpeningCard.mock.calls[1]).toEqual(api.saveOpeningCard.mock.calls[0]);
  expect(button("已保存为复习卡").disabled).toBe(true);
});

it("only submits answered questions in a multi-question blind quiz to avoid spoiling unanswered items", async () => {
  api.checkBlindQuiz.mockResolvedValue([{ questionId: "q1", answer: "Five is prime", correctChoice: "5", correct: true }]);
  const multiQuiz: WorkshopArtifact = {
    kind: "blind_quiz", title: "Multi Quiz", stepJobId: jobId, runId, summaryText: "",
    questions: [
      { questionId: "q1", prompt: "Pick a prime", choices: ["4", "5"] },
      { questionId: "q2", prompt: "Pick an even", choices: ["2", "3"] },
    ],
  };
  await render(multiQuiz, "quiz-multi");
  const radios = host.querySelectorAll<HTMLInputElement>('input[type="radio"]');
  await act(async () => radios[1]!.click());
  await act(async () => button("提交并核对").click());
  expect(api.checkBlindQuiz).toHaveBeenCalledExactlyOnceWith(runId, {
    stepJobId: jobId,
    answers: [{ questionId: "q1", answer: "5" }],
  });
});
