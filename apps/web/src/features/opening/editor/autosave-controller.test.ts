import { describe, expect, it, vi } from "vitest";
import { createAutosaveController, type AutosaveOutcome } from "./autosave-controller";

describe("autosave-controller", () => {
  it("defers save during IME composition and resumes after compositionend", async () => {
    vi.useFakeTimers();
    const runSave = vi.fn<() => Promise<AutosaveOutcome>>().mockResolvedValue({ kind: "saved", hasUnsavedChanges: false });
    const c = createAutosaveController({ debounceMs: 500, runSave });
    c.setComposing(true);
    c.schedule();
    await vi.advanceTimersByTimeAsync(1000);
    expect(runSave).not.toHaveBeenCalled();
    c.setComposing(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(runSave).toHaveBeenCalledTimes(1);
    c.dispose();
    vi.useRealTimers();
  });

  it("serializes edits made while a save is in flight", async () => {
    vi.useFakeTimers();
    let resolveFirst!: (v: AutosaveOutcome) => void;
    const runSave = vi.fn<() => Promise<AutosaveOutcome>>()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ kind: "saved", hasUnsavedChanges: false });
    const c = createAutosaveController({ debounceMs: 200, runSave });
    c.schedule();
    await vi.advanceTimersByTimeAsync(200);
    c.schedule();
    await vi.advanceTimersByTimeAsync(500);
    expect(runSave).toHaveBeenCalledTimes(1);
    resolveFirst({ kind: "saved", hasUnsavedChanges: true });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(200);
    expect(runSave).toHaveBeenCalledTimes(2);
    c.dispose();
    vi.useRealTimers();
  });

  it("stops retrying on conflict or rejection", async () => {
    vi.useFakeTimers();
    const runSave = vi.fn<() => Promise<AutosaveOutcome>>()
      .mockResolvedValueOnce({ kind: "conflict" })
      .mockResolvedValueOnce({ kind: "rejected" });
    const c = createAutosaveController({ debounceMs: 100, runSave });
    c.schedule();
    await vi.advanceTimersByTimeAsync(100);
    c.notifyExternalSaveFinished({ kind: "saved", hasUnsavedChanges: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(runSave).toHaveBeenCalledTimes(1);
    c.schedule();
    await vi.advanceTimersByTimeAsync(500);
    expect(runSave).toHaveBeenCalledTimes(2);
    c.dispose();
    vi.useRealTimers();
  });
});
