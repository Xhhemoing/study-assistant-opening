// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  createVellumImeGuard,
  isEditableElement,
  isImeComposingEvent,
  normalizeVellumSingleKey,
  SAFARI_IME_GRACE_WINDOW_MS,
  VELLUM_SINGLE_KEY_SHORTCUTS,
} from "./vellum-ime-guard";

describe("vellum-ime-guard", () => {
  it("recognizes all 8 Vellum single-key shortcuts (F/L/J/K/B/E/R/A) case-insensitively", () => {
    const guard = createVellumImeGuard(() => 1000);
    for (const key of VELLUM_SINGLE_KEY_SHORTCUTS) {
      expect(normalizeVellumSingleKey(key)).toBe(key);
      expect(normalizeVellumSingleKey(key.toLowerCase())).toBe(key);
      expect(guard.resolveSingleKey({ key: key.toLowerCase() })).toBe(key);
    }
    expect(normalizeVellumSingleKey("X")).toBeNull();
    expect(normalizeVellumSingleKey("Enter")).toBeNull();
  });

  it("blocks modifier combos so browser native Ctrl+F / Cmd+R are never hijacked", () => {
    const guard = createVellumImeGuard(() => 1000);
    expect(guard.resolveSingleKey({ key: "f", ctrlKey: true })).toBeNull();
    expect(guard.resolveSingleKey({ key: "f", metaKey: true })).toBeNull();
    expect(guard.resolveSingleKey({ key: "r", altKey: true })).toBeNull();
  });

  it("hard-blocks shortcuts inside input, textarea, select, and contenteditable elements", () => {
    const guard = createVellumImeGuard(() => 1000);

    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editableDiv = document.createElement("div");
    editableDiv.setAttribute("contenteditable", "true");
    const nestedSpan = document.createElement("span");
    editableDiv.appendChild(nestedSpan);

    const regularButton = document.createElement("button");

    for (const target of [input, textarea, select, editableDiv, nestedSpan]) {
      expect(isEditableElement(target)).toBe(true);
      for (const key of VELLUM_SINGLE_KEY_SHORTCUTS) {
        expect(guard.resolveSingleKey({ key, target })).toBeNull();
      }
    }

    expect(isEditableElement(regularButton)).toBe(false);
    expect(guard.resolveSingleKey({ key: "F", target: regularButton })).toBe("F");
  });

  it("hard-blocks shortcuts during active IME composition (isComposing / keyCode 229 / Process)", () => {
    const guard = createVellumImeGuard(() => 1000);

    expect(isImeComposingEvent({ key: "f", isComposing: true })).toBe(true);
    expect(isImeComposingEvent({ key: "f", keyCode: 229 })).toBe(true);
    expect(isImeComposingEvent({ key: "Process" })).toBe(true);

    expect(guard.resolveSingleKey({ key: "f", isComposing: true })).toBeNull();
    expect(guard.resolveSingleKey({ key: "r", keyCode: 229 })).toBeNull();
    expect(guard.resolveSingleKey({ key: "j", which: 229 })).toBeNull();
  });

  it("enforces the 100ms Safari compositionend grace window deterministically", () => {
    let now = 500;
    const guard = createVellumImeGuard(() => now);

    guard.onCompositionStart();
    expect(guard.resolveSingleKey({ key: "F" })).toBeNull();

    now = 600;
    guard.onCompositionEnd();

    // At 0ms, 50ms, and 99ms after compositionend -> still blocked
    expect(guard.resolveSingleKey({ key: "F" })).toBeNull();
    now = 650;
    expect(guard.resolveSingleKey({ key: "R" })).toBeNull();
    now = 600 + SAFARI_IME_GRACE_WINDOW_MS - 1;
    expect(guard.resolveSingleKey({ key: "L" })).toBeNull();

    // At exactly 100ms after compositionend -> unlocked
    now = 600 + SAFARI_IME_GRACE_WINDOW_MS;
    expect(guard.resolveSingleKey({ key: "F" })).toBe("F");
    expect(guard.resolveSingleKey({ key: "J" })).toBe("J");
  });
});
