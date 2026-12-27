import { describe, expect, it } from "vitest";
import { providerInputSchema } from "@aistudy/contracts";
import { makeSuperAgentProviderInput, parseSuperAgentGeneratedResult } from "./super-agent-executor";

describe("super-agent response projection", () => {
  it("cites a Markdown passage without a page and namespaces appActions to the step ID", () => {
    const passage = { id: "chunk", sourceId: "11111111-1111-4111-8111-111111111111", sourceVersion: 3, label: "Lecture", page: null, text: "A theorem." };
    const action = { kind: "create_course", id: "ignored", label: "Create", title: "Calculus" };
    const parsed = parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "Start with limits.",
      citedPassageIds: ["chunk"],
      appActions: [action],
    }), [passage], "step");
    expect(parsed.publicResult).toMatchObject({
      summaryText: "Start with limits.",
      appActions: [{ ...action, id: "step:1" }],
      citations: [{ sourceId: passage.sourceId, sourceVersion: 3, label: "Lecture", excerpt: "A theorem." }],
    });
  });

  it("binds two citations on one physical page to distinct source paragraphs", () => {
    const id = "33333333-3333-4333-8333-333333333333";
    const passages = [{ id, sourceId: "s", sourceVersion: 2, label: "Notes", page: 7, text: "方向向量\n\n射线条件" }];
    const request = makeSuperAgentProviderInput({ kind: "cited_answer", goalText: "解释", steerInstruction: null, passages });
    const rows = JSON.parse(request.text).passages;
    expect(rows.map((row: { text: string }) => row.text)).toEqual(["方向向量", "射线条件"]);
    const result = parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "对照两段", citedPassageIds: [rows[1].id, rows[0].id],
    }), passages, "step").publicResult;
    expect(result.citations).toMatchObject([{chunkId:id,paragraph:2,excerpt:"射线条件"}, {chunkId:id,paragraph:1,excerpt:"方向向量"}]);
    expect(result.artifactRefs.map(ref => ref.targetId)).toEqual([id,id]);
  });

  it("rejects an empty citation list when passages were supplied without appActions", () => {
    const passage = { id: "chunk", sourceId: "source", sourceVersion: 3, label: "Lecture", page: 7, text: "A theorem." };
    expect(() => parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "Ungrounded claim.",
      citedPassageIds: [],
    }), [passage], "step")).toThrow("could not be verified");
  });

  it("keeps generated quiz references private and publishes candidate card bodies", () => {
    const quiz = parseSuperAgentGeneratedResult("blind_quiz", JSON.stringify({ questions: [
      { prompt: "Pick a prime", choices: ["5", "6"], correctChoiceIndex: 0, referenceAnswer: "5 is prime" },
    ] }), [], "step");
    expect(quiz.quizReferences).toEqual([{ questionId: "step:1", answer: "5 is prime", correctChoice: "5" }]);
    expect(JSON.stringify(quiz.publicResult)).not.toContain("5 is prime");
    const cards = [{ front: "What is a prime?", back: "A number with exactly two positive divisors." }];
    expect(parseSuperAgentGeneratedResult("candidate_cards", JSON.stringify({ summaryText: "Primes", cards }), [], "step")
      .publicResult.candidateCards).toEqual(cards);
  });

  it("drops provider quiz summaries and answer keys at every level", () => {
    const result = parseSuperAgentGeneratedResult("blind_quiz", JSON.stringify({
      summaryText: "the answer is SECRET", answerKey: ["SECRET"],
      questions: [{ prompt: "What follows?", choices: ["A", "B"], correctAnswer: "SECRET", solution: "SECRET", explanation: "SECRET" }],
    }), [], "step");
    expect(result.publicResult.blindQuizQuestions).toEqual([{ questionId: "step:1", prompt: "What follows?", choices: ["A", "B"] }]);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });

  it("derives citations from the exact passages supplied to the provider", () => {
    const passage = { id: "22222222-2222-4222-8222-222222222222", sourceId: "source", sourceVersion: 3, label: "Lecture", page: 7, text: "A theorem." };
    const parsed = (id: string) => parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: `按 ${id} 的做法练习。`, citedPassageIds: [id], page: 99,
    }), [passage], "step");
    const { publicResult } = parsed(passage.id);
    expect(publicResult.citations).toEqual([{ chunkId: passage.id, sourceId: "source", sourceVersion: 3, page: 7, label: "Lecture", excerpt: "A theorem." }]);
    expect(publicResult.summaryText).toBe("按 [1] 的做法练习。");
    expect(publicResult.artifactRefs[0]?.targetId).toBe(passage.id);
    expect(() => parsed("invented")).toThrow("could not be verified");
  });

  it("normalizes model appActions with alias type, missing id/label, extra keys, and drops invalid entries without losing summaryText", () => {
    const courseId = "11111111-1111-4111-8111-111111111111";
    const parsed = parseSuperAgentGeneratedResult("cited_answer", JSON.stringify({
      summaryText: "已查看工作区并整理可执行任务。",
      appActions: [
        { type: "create_study_task", title: "矩阵特征值复盘", courseId, description: "extra field ignored", dueDate: "not-iso" },
        { kind: "open_route", label: "External", href: "https://evil.example/phish" },
        { kind: "save_memory", text: "偏好从几何直觉入手", courseId: null },
      ],
    }), [], "step-99");
    expect(parsed.publicResult.summaryText).toBe("已查看工作区并整理可执行任务。");
    expect(parsed.publicResult.appActions).toEqual([
      { id: "step-99:1", label: "矩阵特征值复盘", kind: "create_study_task", title: "矩阵特征值复盘", courseId },
      { id: "step-99:2", label: "保存学习记忆", kind: "save_memory", text: "偏好从几何直觉入手" },
    ]);
  });

  it("keeps tools registered with toolChoice=none on finalization round and derives a sprintHeadline fallback", () => {
    const finalInput = makeSuperAgentProviderInput({
      kind: "cited_answer",
      goalText: "总结课程",
      steerInstruction: null,
      passages: [],
      allowTools: false,
      toolMessages: [
        { role: "assistant", calls: [{ id: "c1", name: "list_courses", arguments: "{}" }] },
        { role: "tool", callId: "c1", text: '{"courses":[]}' },
      ],
    });
    expect(providerInputSchema.parse(finalInput).toolChoice).toBe("none");
    expect(finalInput.tools?.length).toBeGreaterThan(0);

    const courseId = "11111111-1111-4111-8111-111111111111";
    const sprint = parseSuperAgentGeneratedResult("sprint_draft", JSON.stringify({
      summaryText: "先复盘特征值，再完成三道综合题。",
      appActions: [
        { kind: "upsert_course_goal", courseId, targetDate: "2027-01-15", weeklyMinutes: 240, learningMode: "exam" },
        { kind: "set_material_purpose", courseId, sourceId: courseId, purpose: "mock_exam" },
        { kind: "schedule_weak_skill_drill", skillTitle: "特征值分解", drillPrompt: "独立求 2x2 矩阵特征值", courseId, minutes: 20 },
      ],
    }), [], "step-sprint");
    expect(sprint.publicResult.sprintHeadline).toBe("先复盘特征值，再完成三道综合题");
    expect(sprint.publicResult.appActions).toEqual([
      { id: "step-sprint:1", label: "设置课程学习目标", kind: "upsert_course_goal", courseId, targetDate: "2027-01-15", weeklyMinutes: 240, learningMode: "exam" },
      { id: "step-sprint:2", label: "安排薄弱点盲测练习", kind: "schedule_weak_skill_drill", skillTitle: "特征值分解", drillPrompt: "独立求 2x2 矩阵特征值", courseId, minutes: 20 },
    ]);
  });
});
