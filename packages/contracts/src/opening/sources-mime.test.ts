import { expect, it } from "vitest";
import { sourceMimeSchema, uploadInputSchema } from "./sources";

it("accepts text/plain and rejects unknown MIME (S9)", () => {
  expect(sourceMimeSchema.parse("text/plain")).toBe("text/plain");
  expect(sourceMimeSchema.safeParse("application/x-unknown").success).toBe(false);
  expect(sourceMimeSchema.safeParse("text/markdown").success).toBe(true);
  expect(sourceMimeSchema.parse("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
  expect(uploadInputSchema.safeParse({
    name: "notes.docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes: 50 * 1024 * 1024,
    sha256: "b".repeat(64),
  }).success).toBe(true);
});

it("accepts canonical audio/webm with audio size limits and rejects parameterized MIME", () => {
  expect(sourceMimeSchema.parse("audio/webm")).toBe("audio/webm");
  expect(sourceMimeSchema.safeParse("audio/webm;codecs=opus").success).toBe(false);
  expect(
    uploadInputSchema.safeParse({
      name: "recording-1730000000000.webm",
      mime: "audio/webm",
      bytes: 200 * 1024 * 1024,
      sha256: "a".repeat(64),
    }).success,
  ).toBe(true);
  expect(
    uploadInputSchema.safeParse({
      name: "recording-1730000000000.webm",
      mime: "audio/webm",
      bytes: 200 * 1024 * 1024 + 1,
      sha256: "a".repeat(64),
    }).success,
  ).toBe(false);
});
