import { describe, expect, it } from "vitest";
import { limitAt, scalar } from "./w3-expression";

describe("w3-expression exact Maclaurin limits at x -> 0", () => {
  it.each([
    ["(tan(x) - sin(x)) / x^3", "1/2"],
    ["(exp(x) - 1 - x) / x^2", "1/2"],
    ["(e^x - 1 - x) / x^2", "1/2"],
    ["(x - ln(1 + x)) / x^2", "1/2"],
    ["(1 - cos(x)) / x^2", "1/2"],
    ["(sin(x) - x) / x^3", "-1/6"],
    ["(x - sin(x)) / (x * (1 - cos(x)))", "1/3"],
    ["(exp(x) - e^(-x) - 2*x) / x^3", "1/3"],
    ["(sin(x)^2) / (1 - cos(x))", "2"],
    ["(exp(sin(x)) - 1 - x - x^2/2) / x^4", "-1/8"],
    ["(ln(1 + x) - sin(x)) / x^2", "-1/2"],
    ["(tan(2*x) - 2*sin(x)) / x^3", "3"],
  ])("verifies %s -> %s with exact BigInt power series", (expr, expected) => {
    expect(limitAt(expr, "0", expected)).toMatchObject({
      status: "valid",
      reason: "maclaurin-two-sided-limit",
    });
  });

  it("catches naive 1st-order equivalent-infinitesimal cancellation without uncontrolled truncated numeric evaluation", () => {
    const res = limitAt("(tan(x) - sin(x)) / x^3", "0", "0");
    expect(res.status).toBe("invalid");
    expect(res.reason).toBe("limit-value");
    expect(res.witness).toEqual({
      at: "0",
      actual: "1/2",
      claim: "0",
    });
    const highFreq = limitAt("sin(100*x) / x", "0", "0");
    expect(highFreq.status).toBe("invalid");
    expect(highFreq.witness).not.toHaveProperty("nearZero");
  });

  it("rejects 0^0 indeterminate zero-powers and huge exponent towers overflowing safe integers", () => {
    expect(limitAt("(sin(x) - sin(x))^0", "0", "1").status).toBe("unknown");
    expect(limitAt("(sin(0))^0", "0", "1").status).toBe("unknown");
    let t = "x";
    for (let i = 0; i < 16; i++) t = `(${t})^12`;
    expect(limitAt(`(${t}*x + sin(0)) / ${t}`, "0", "1").status).toBe("unknown");
  });

  it.each([
    ["non-zero center", "sin(x) / x", "1", "1"],
    ["essential singularity", "sin(1/x)", "0", "0"],
    ["insufficient order (x^7)", "(sin(tan(x)) - tan(sin(x))) / x^7", "0", "0"],
    ["ln(x) at 0", "ln(x)", "0", "0"],
    ["unsupported function", "arctan(x) / x", "0", "1"],
    ["pole at 0", "(1 - cos(x)) / x^3", "0", "0"],
  ])("fails closed to unknown for %s", (_label, expr, at, claim) => {
    expect(limitAt(expr, at, claim).status).toBe("unknown");
  });

  it("keeps pointwise tan domain guard rejecting artificial holes outside x -> 0", () => {
    expect(scalar("((x + 2)*tan(x))/tan(x)", "(x^2 - x - 6)/(x - 3)", { variable: "x", except: ["3"] }).status).not.toBe("valid");
  });
});
