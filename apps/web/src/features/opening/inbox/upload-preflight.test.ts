import { expect, it } from "vitest";
import {
  isAcceptedUploadFile,
  openingUploadAccept,
  openingUploadBatchBytes,
  openingUploadBatchFiles,
  supportedUploadTypesLabel,
  uploadBatchRejection,
} from "./upload-preflight";

it("allows the largest supported video and exact count/byte boundaries", () => {
  expect(uploadBatchRejection([{ size: openingUploadBatchBytes }])).toBeNull();
  expect(uploadBatchRejection(Array.from({ length: openingUploadBatchFiles }, () => ({ size: 1 })))).toBeNull();
  expect(uploadBatchRejection([{ size: 1 }], { count: 19, bytes: openingUploadBatchBytes - 1 })).toBeNull();
});

it("includes retained failed uploads in both limits", () => {
  expect(uploadBatchRejection([{ size: 1 }], { count: 20, bytes: 20 })).toContain("最多 20 份");
  expect(uploadBatchRejection([{ size: 2 }], { count: 1, bytes: openingUploadBatchBytes - 1 })).toContain("总大小不能超过 512 MiB");
});

it("accepts STEM docx, tex, ipynb, and code files with browser MIME quirks", () => {
  expect(isAcceptedUploadFile({ name: "sheet.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, openingUploadAccept)).toBe(true);
  expect(isAcceptedUploadFile({ name: "notes.tex", type: "application/x-tex" }, openingUploadAccept)).toBe(true);
  expect(isAcceptedUploadFile({ name: "notes.md", type: "application/octet-stream" }, openingUploadAccept)).toBe(true);
  expect(isAcceptedUploadFile({ name: "lab.ipynb", type: "application/json" }, openingUploadAccept)).toBe(true);
  expect(isAcceptedUploadFile({ name: "sort.cpp", type: "text/x-c" }, openingUploadAccept)).toBe(true);
  expect(supportedUploadTypesLabel(openingUploadAccept)).toContain("DOCX");
  expect(supportedUploadTypesLabel(openingUploadAccept)).toContain("LaTeX");
  expect(supportedUploadTypesLabel(openingUploadAccept)).toContain("Notebook");
});
