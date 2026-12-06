import { expect, it } from "vitest";
import { continuedTryHref, parseTryContinuation, tryAuthHref } from "./continuation";

const valid = { from: "try", challenge: "matrix", step: "3" };

it("selects only a registered question and one of its own steps, preserving optional en locale", () => {
  expect(parseTryContinuation(valid)).toEqual({ challenge: "matrix", step: 3 });
  expect(parseTryContinuation({ ...valid, step: "0" })).toEqual({ challenge: "matrix", step: 0 });
  expect(parseTryContinuation({ ...valid, lang: "en" })).toEqual({ challenge: "matrix", step: 3, lang: "en" });
  expect(parseTryContinuation({ ...valid, lang: "fr" })).toEqual({ challenge: "matrix", step: 3 });
  expect(tryAuthHref("/register", { challenge: "matrix", step: 3, lang: "en" })).toBe("/register?from=try&challenge=matrix&step=3&lang=en");
  expect(continuedTryHref({ challenge: "matrix", step: 3, lang: "en" }, "login")).toBe("/try?from=try&challenge=matrix&step=3&lang=en&continued=login");
});

it.each([
  { from: "other" }, { from: ["try", "try"] }, { challenge: "unknown" },
  { challenge: "https://outside.example" }, { challenge: "//outside.example" },
  { challenge: ["matrix"] }, { step: ["0", "1"] }, { step: "4" }, { step: "-1" },
  { step: "" }, { step: "1.0" }, { step: "01" }, { step: "1e0" }, { step: undefined },
])("rejects a malformed continuation %j", invalid => {
  expect(parseTryContinuation({ ...valid, ...invalid })).toBeNull();
});
