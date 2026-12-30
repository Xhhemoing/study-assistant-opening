export type AutosaveOutcome =
  | { kind: "saved"; hasUnsavedChanges: boolean }
  | { kind: "conflict" }
  | { kind: "rejected" }
  | { kind: "skipped" };

export type AutosaveController = {
  schedule: () => void;
  cancel: () => void;
  setComposing: (composing: boolean) => void;
  flush: () => Promise<void>;
  notifyExternalSaveFinished: (outcome: AutosaveOutcome) => void;
  dispose: () => void;
};

/** Serialized, version-aware autosave scheduler (IME-safe, conflict/reject-safe). */
export function createAutosaveController(options: {
  debounceMs?: number;
  runSave: () => Promise<AutosaveOutcome>;
}): AutosaveController {
  const debounceMs = options.debounceMs ?? 1200;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let composing = false, dirtyWhileComposing = false, inFlight = false, pendingFollowUp = false, halted = false, disposed = false;

  const clearTimer = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
  const arm = () => { clearTimer(); if (!disposed && !halted) timer = setTimeout(() => { timer = null; void run(); }, debounceMs); };

  function applyOutcome(outcome: AutosaveOutcome) {
    if (disposed || halted) return;
    if (outcome.kind === "conflict") { halted = true; pendingFollowUp = false; clearTimer(); return; }
    if (outcome.kind === "rejected") { pendingFollowUp = false; clearTimer(); return; }
    if ((outcome.kind === "saved" && outcome.hasUnsavedChanges) || pendingFollowUp) {
      pendingFollowUp = false;
      if (composing) dirtyWhileComposing = true; else arm();
    }
  }

  async function run() {
    if (disposed || halted || composing) return;
    if (inFlight) { pendingFollowUp = true; return; }
    inFlight = true;
    try { applyOutcome(await options.runSave()); }
    catch { applyOutcome({ kind: "rejected" }); }
    finally { inFlight = false; }
  }

  return {
    schedule() { if (disposed) return; halted = false; if (composing) dirtyWhileComposing = true; else if (inFlight) pendingFollowUp = true; else arm(); },
    cancel() { clearTimer(); dirtyWhileComposing = false; pendingFollowUp = false; },
    setComposing(next) { if (disposed) return; composing = next; if (next) { if (timer !== null) dirtyWhileComposing = true; clearTimer(); } else if (dirtyWhileComposing) { dirtyWhileComposing = false; if (!halted) arm(); } },
    async flush() { if (disposed) return; halted = false; clearTimer(); if (composing) { dirtyWhileComposing = true; return; } await run(); },
    notifyExternalSaveFinished: applyOutcome,
    dispose() { disposed = true; clearTimer(); },
  };
}
