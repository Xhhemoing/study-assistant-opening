// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearVellumDraft,
  DRAFT_KEY_PREFIX,
  readVellumDraft,
  saveVellumDraft,
  useDebouncedVellumDraft,
  type VellumDraftPayload,
} from "./draft-storage";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("draft-storage (E2E-06)", () => {
  it("debounces continuous edits to a single write after 800ms and restores 100% after unmount/remount at 900ms", async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const setItemSpy = vi.spyOn(storage, "setItem");

    let latestRestored: VellumDraftPayload | null = null;
    function Harness({ value }: { value: string }) {
      const { restored } = useDebouncedVellumDraft("note:eq1", value, 800, storage);
      latestRestored = restored;
      return createElement("div", null, restored?.text ?? "");
    }

    await act(async () => root.render(createElement(Harness, { value: "" })));
    await act(async () => root.render(createElement(Harness, { value: "格" })));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => root.render(createElement(Harness, { value: "格林公式奇点" })));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => root.render(createElement(Harness, { value: "格林公式奇点挖洞法自述草稿" })));

    // Still within 800ms debounce window — zero writes yet.
    expect(setItemSpy).not.toHaveBeenCalled();

    // Advance 900ms past last keystroke -> exactly one LWW write.
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    // Unmount and remount cleanly -> restores exact `{ text, ts }`.
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(Harness, { value: "" })));

    expect(latestRestored).not.toBeNull();
    expect(latestRestored!.text).toBe("格林公式奇点挖洞法自述草稿");
    expect(typeof latestRestored!.ts).toBe("number");
  });

  it("flushes pending draft immediately on visibilitychange -> hidden and on unmount", async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();

    function Harness({ value }: { value: string }) {
      useDebouncedVellumDraft("note:flush", value, 800, storage);
      return createElement("div");
    }

    await act(async () => root.render(createElement(Harness, { value: "" })));
    await act(async () => root.render(createElement(Harness, { value: "切后台前草稿" })));
    expect(readVellumDraft("note:flush", storage)).toBeNull();

    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(readVellumDraft("note:flush", storage)?.text).toBe("切后台前草稿");

    await act(async () => root.render(createElement(Harness, { value: "卸载前最后一行" })));
    await act(async () => root.unmount());
    expect(readVellumDraft("note:flush", storage)?.text).toBe("卸载前最后一行");
    root = createRoot(host);
  });

  it("evicts exactly the oldest 5 vellum:draft:* entries on QuotaExceededError, preserving non-draft keys", () => {
    const backing = createMemoryStorage();
    // Pre-populate 8 draft keys with distinct timestamps and 2 non-draft keys.
    for (let i = 1; i <= 8; i += 1) {
      backing.setItem(
        `${DRAFT_KEY_PREFIX}old-${i}`,
        JSON.stringify({ text: `draft-${i}`, ts: 1000 + i * 100 }),
      );
    }
    backing.setItem("aistudy:theme", "vellum-dark");
    backing.setItem("aistudy:layout-pref", '{"split":[]}');

    let firstQuotaFailure = true;
    const quotaStorage: Storage = {
      get length() {
        return backing.length;
      },
      clear: () => backing.clear(),
      getItem: (k) => backing.getItem(k),
      key: (i) => backing.key(i),
      removeItem: (k) => backing.removeItem(k),
      setItem: (k, v) => {
        if (firstQuotaFailure) {
          firstQuotaFailure = false;
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
        backing.setItem(k, v);
      },
    };

    expect(() => saveVellumDraft("fresh-9", "新草稿内容", quotaStorage, 9999)).not.toThrow();

    // Oldest 5 drafts (old-1..old-5) evicted
    for (let i = 1; i <= 5; i += 1) {
      expect(backing.getItem(`${DRAFT_KEY_PREFIX}old-${i}`)).toBeNull();
    }
    // 3 newest drafts (old-6..old-8) preserved
    for (let i = 6; i <= 8; i += 1) {
      expect(backing.getItem(`${DRAFT_KEY_PREFIX}old-${i}`)).not.toBeNull();
    }
    // Non-draft keys strictly preserved
    expect(backing.getItem("aistudy:theme")).toBe("vellum-dark");
    expect(backing.getItem("aistudy:layout-pref")).toBe('{"split":[]}');
    // Retry succeeded
    expect(readVellumDraft("fresh-9", quotaStorage)).toEqual({ text: "新草稿内容", ts: 9999 });
  });

  it("never throws when all Storage methods fail with SecurityError (incognito / restricted browser)", () => {
    const throwingStorage: Storage = {
      get length(): number {
        throw new DOMException("blocked", "SecurityError");
      },
      clear() {
        throw new DOMException("blocked", "SecurityError");
      },
      getItem() {
        throw new DOMException("blocked", "SecurityError");
      },
      key() {
        throw new DOMException("blocked", "SecurityError");
      },
      removeItem() {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem() {
        throw new DOMException("blocked", "SecurityError");
      },
    };

    expect(() => saveVellumDraft("secret", "hello", throwingStorage)).not.toThrow();
    expect(readVellumDraft("secret", throwingStorage)).toBeNull();
    expect(() => clearVellumDraft("secret", throwingStorage)).not.toThrow();
  });

  it("removes the key instead of storing empty whitespace records", () => {
    const storage = createMemoryStorage();
    saveVellumDraft("empty-test", "non-empty", storage, 100);
    expect(readVellumDraft("empty-test", storage)?.text).toBe("non-empty");
    saveVellumDraft("empty-test", "   ", storage, 200);
    expect(readVellumDraft("empty-test", storage)).toBeNull();
  });
});
