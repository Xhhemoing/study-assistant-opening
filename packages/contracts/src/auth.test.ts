import { describe, expect, it } from "vitest";
import { loginRequestSchema, registerRequestSchema } from "./auth";

describe("auth request contracts", () => {
  const baseRegister = {
    email: "learner@example.com",
    password: "password123",
    displayName: "学习者",
  };

  it("requires adultConfirmed === true for registration", () => {
    expect(
      registerRequestSchema.parse({ ...baseRegister, adultConfirmed: true }),
    ).toEqual({ ...baseRegister, adultConfirmed: true });

    expect(registerRequestSchema.safeParse(baseRegister).success).toBe(false);
    expect(
      registerRequestSchema.safeParse({ ...baseRegister, adultConfirmed: false }).success,
    ).toBe(false);
    expect(
      registerRequestSchema.safeParse({ ...baseRegister, adultConfirmed: "true" }).success,
    ).toBe(false);
    expect(
      registerRequestSchema.safeParse({ ...baseRegister, adultConfirmed: 1 }).success,
    ).toBe(false);
  });

  it("keeps loginRequestSchema unchanged without adultConfirmed", () => {
    expect(
      loginRequestSchema.parse({ email: "learner@example.com", password: "secret" }),
    ).toEqual({ email: "learner@example.com", password: "secret" });
  });
});
