import { describe, expect, it } from "vitest";
import {
  BlindTranscriptionLeakageError,
  FORBIDDEN_BLIND_TRANSCRIPTION_FIELDS,
  assertZeroAnswerKeyLeakage,
  createBlindHandwritingTranscriptionInput,
  createSourceVisualRecognitionInput,
  parseBlindHandwritingTranscriptionOutput,
  sanitizeBlindHandwritingTranscriptionInput,
} from "./source-visual-recognition";

const sourceId = "11111111-1111-4111-8111-111111111111";
const observationId = "22222222-2222-4222-8222-222222222222";
const studentWorkImage = {
  sourceId,
  physicalPage: 1,
  mediaType: "image/png" as const,
  data: "data:image/png;base64,YWJj",
};

describe("Stage 1 blind handwriting transcription zero answer-key leakage contract", () => {
  it("builds a strictly blind Stage 1 transcription payload with zero answer-key, rubric, or reference fields", () => {
    const input = createBlindHandwritingTranscriptionInput({
      observationId,
      sourceId,
      sourceVersion: 2,
      physicalPage: 1,
      imageParts: [studentWorkImage],
    });

    expect(input.chunks).toEqual([]);
    expect(input.imageParts).toEqual([studentWorkImage]);
    expect(input.outputFormat).toBe("json");
    expect(input.mediaCapability).toBe("text_plus_page_images");

    const serializedPayload = JSON.parse(input.text) as Record<string, unknown>;
    expect(serializedPayload).toEqual({
      stage: "blind_handwriting_transcription",
      observationId,
      sourceId,
      sourceVersion: 2,
      physicalPage: 1,
    });
    for (const forbiddenField of FORBIDDEN_BLIND_TRANSCRIPTION_FIELDS) {
      expect(serializedPayload).not.toHaveProperty(forbiddenField);
    }
    expect(input.instruction).toContain("没有题目的标准答案、解析或评分细则");
    expect(input.instruction).toContain("绝不能脑补成常见正确等式");
  });

  it.each(FORBIDDEN_BLIND_TRANSCRIPTION_FIELDS)(
    "rejects accidental Stage 1 leakage of %s in default fail-closed mode",
    forbiddenKey => {
      const contaminated = {
        observationId,
        sourceId,
        sourceVersion: 1,
        physicalPage: 1,
        imageParts: [studentWorkImage],
        [forbiddenKey]: "A²v = A(Av) = λ²v",
      };

      expect(() => createBlindHandwritingTranscriptionInput(contaminated)).toThrow(BlindTranscriptionLeakageError);
      expect(() =>
        createSourceVisualRecognitionInput({
          sourceId,
          sourceVersion: 1,
          physicalPage: 1,
          nativeText: "raw ocr",
          imageParts: [studentWorkImage],
          [forbiddenKey]: "leaked answer key",
        } as never),
      ).toThrow(BlindTranscriptionLeakageError);
    },
  );

  it("rejects nested answer keys, non-empty reference chunks, and reference_material image roles", () => {
    expect(() =>
      assertZeroAnswerKeyLeakage({
        sourceId,
        nestedContext: { gradingRubric: ["step 1", "step 2"], standard_answer: "42" },
      }),
    ).toThrow(/nestedContext\.gradingRubric/);

    expect(() =>
      assertZeroAnswerKeyLeakage({
        sourceId,
        chunks: [{ id: "chunk-1", text: "定理证明标准解答" }],
      }),
    ).toThrow(/chunks/);

    expect(() =>
      assertZeroAnswerKeyLeakage({
        sourceId,
        imageRoles: [{ role: "reference_material", sourceId, physicalPage: 1 }],
      }),
    ).toThrow(/imageRoles\[0\]\.role/);
  });

  it("strips leaked answer-key, rubric, explanation, and reference images when explicit strip mode is requested", () => {
    const otherSourceId = "33333333-3333-4333-8333-333333333333";
    const contaminated = {
      observationId,
      sourceId,
      sourceVersion: 3,
      physicalPage: 1,
      referenceText: "标准答案：A²v = λ²v",
      standardAnswer: "λ²v",
      explanation: "先提公因式再利用特征值定义",
      rubric: [{ step: 1, points: 5 }],
      misconceptions: [{ id: "drop-power", description: "漏掉平方" }],
      chunks: [{ id: "ref-chunk", text: "参考解析" }],
      imageParts: [
        studentWorkImage,
        {
          sourceId: otherSourceId,
          physicalPage: 2,
          mediaType: "image/png",
          data: "data:image/png;base64,ZZZ=",
          role: "reference_material",
        },
      ],
    };

    const sanitized = sanitizeBlindHandwritingTranscriptionInput(contaminated);
    expect(sanitized).toEqual({
      observationId,
      sourceId,
      sourceVersion: 3,
      physicalPage: 1,
      imageParts: [studentWorkImage],
    });

    const built = createBlindHandwritingTranscriptionInput(contaminated, { mode: "strip" });
    expect(built.chunks).toEqual([]);
    expect(built.imageParts).toEqual([studentWorkImage]);
    expect(built.text).not.toContain("λ²v");
    expect(built.text).not.toContain("提公因式");
    expect(JSON.parse(built.text)).toEqual({
      stage: "blind_handwriting_transcription",
      observationId,
      sourceId,
      sourceVersion: 3,
      physicalPage: 1,
    });
  });

  it("parses valid blind step/token confidences and rejects model outputs that smuggle grading verdicts or repaired proofs", () => {
    const validOutput = {
      transcription: "A^2 v = -\\lambda v",
      steps: [
        {
          stepId: "step-1",
          bbox: [0, 0, 1, 1],
          ast: {
            kind: "equation",
            rawExpression: "A^2 v = -\\lambda v",
            tokens: [
              {
                tokenId: "tok-sign",
                rawText: "-",
                kind: "operator",
                confidence: 0.52,
                span: { startOffset: 8, endOffset: 9 },
                bbox: [0.4, 0.2, 0.5, 0.8],
                visualCandidates: ["-", "+"],
              },
            ],
          },
        },
      ],
      uncertainties: ["等号右侧正负号笔迹较浅"],
    };

    expect(parseBlindHandwritingTranscriptionOutput(JSON.stringify(validOutput))).toEqual(validOutput);

    for (const leakedOutput of [
      { ...validOutput, outcome: "incorrect" },
      { ...validOutput, verdict: "incorrect" },
      { ...validOutput, correctAnswer: "A^2 v = \\lambda^2 v" },
      { ...validOutput, explanation: "学生漏乘了一次 λ" },
      { ...validOutput, rubric: ["代入特征方程"] },
    ]) {
      expect(() => parseBlindHandwritingTranscriptionOutput(JSON.stringify(leakedOutput))).toThrow(
        BlindTranscriptionLeakageError,
      );
    }
  });
});
