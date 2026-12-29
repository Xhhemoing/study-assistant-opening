import { challenges, gradeTry, readTryReceipt, storageKey, type TryReceipt } from "./challenges";

const handoffEndpoint = "/api/opening/public-try/misconception-handoff";
export const handoffStorageKey = "opening:public-try:handoff:v1";

let pageKey: string | undefined;
export function readOrCreateAnonClientKey(): string {
  if (typeof window === "undefined") return "ssr";
  const keyName = "opening:try-anon-client:v1";
  try {
    const existing = window.localStorage.getItem(keyName);
    if (existing && /^[a-z0-9]{8,32}$/.test(existing)) return existing;
    const next = Math.random().toString(36).slice(2, 14) + Date.now().toString(36).slice(-6);
    window.localStorage.setItem(keyName, next);
    return next;
  } catch {
    return pageKey ??= Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

export async function postCohortEvent(payload: Record<string, unknown>): Promise<boolean> {
  try {
    const response = await fetch("/api/opening/public-try/cohort", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    if (!response.ok) return false;
    const receipt: unknown = await response.json();
    return typeof receipt === "object" && receipt !== null && "ok" in receipt && receipt.ok === true;
  } catch {
    // The server may already have counted this attempt. Never replay it blindly.
    return false;
  }
}

export function recordTryVisit(stage: "opened" | "registeredPage" | "imported") {
  void postCohortEvent({ kind: "visit", stage, clientKey: readOrCreateAnonClientKey() });
}

export type TryHandoffRequestInput = {
  challenge: string;
  step: number;
  reason: number;
};

export type TryHandoffExpected = {
  challenge: string;
  step: number;
};

export type TryHandoffStoreResult = "stored" | "not_needed" | "unavailable";
export type TryHandoffRedeemResult = "none" | "saved" | "already_saved" | "expired" | "failed";

type StoredTryHandoff =
  | {
    challenge: string;
    step: number;
    receipt: string;
  }
  | {
    challenge: string;
    step: number;
    settled: true;
  };

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch | null {
  if (typeof fetchImpl === "function") return fetchImpl;
  if (typeof fetch === "function") return fetch;
  return null;
}

function writeStoredTryHandoff(value: StoredTryHandoff): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.setItem(handoffStorageKey, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export type TryHandoffRequestOptions = {
  signal?: AbortSignal;
  shouldCommit?: () => boolean;
};

export function clearStoredTryHandoff(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(handoffStorageKey);
  } catch {
    // Storage may be unavailable or disabled for this tab.
  }
}

// An inaccessible record must not be mistaken for an empty slot during recovery.
function parseStoredTryHandoffEntry(): StoredTryHandoff | null | undefined {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(handoffStorageKey);
  } catch {
    return undefined;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !("challenge" in parsed) || !("step" in parsed)) {
      return null;
    }
    const { challenge, step } = parsed;
    if (
      typeof challenge !== "string"
      || challenge.length === 0
      || typeof step !== "number"
      || !Number.isInteger(step)
      || step < 0
    ) {
      return null;
    }
    if ("settled" in parsed && parsed.settled === true) {
      return { challenge, step, settled: true };
    }
    if ("receipt" in parsed && typeof parsed.receipt === "string" && parsed.receipt.length > 0) {
      return { challenge, step, receipt: parsed.receipt };
    }
    return null;
  } catch {
    return null;
  }
}

function markStoredTryHandoffSettledIfMatches(expected: TryHandoffExpected, expectedReceipt: string): void {
  if (readStoredTryHandoff(expected) === expectedReceipt) {
    writeStoredTryHandoff({ challenge: expected.challenge, step: expected.step, settled: true });
  }
}

export function readStoredTryHandoff(expected?: TryHandoffExpected): string | null {
  const entry = parseStoredTryHandoffEntry();
  if (!entry || !("receipt" in entry)) return null;
  if (expected && (entry.challenge !== expected.challenge || entry.step !== expected.step)) {
    return null;
  }
  return entry.receipt;
}

function readSavedWrongAttempt(expected: TryHandoffExpected): TryReceipt | null | undefined {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(storageKey);
  } catch {
    return undefined;
  }
  const saved = readTryReceipt(raw);
  if (!saved || saved.challenge !== expected.challenge || saved.step !== expected.step) return null;
  const question = challenges.find(item => item.id === saved.challenge);
  if (!question) return null;
  const { stepCorrect, reasonCorrect } = gradeTry(question, saved.step, saved.reason);
  return stepCorrect && reasonCorrect ? null : saved;
}

async function fetchSignedTryHandoffReceipt(
  { challenge, step, reason }: TryHandoffRequestInput,
  runFetch: typeof fetch,
  options?: TryHandoffRequestOptions,
): Promise<{ status: "ok"; receipt: string | null } | { status: "unavailable" }> {
  const canCommit = () => !options?.signal?.aborted && (options?.shouldCommit ? options.shouldCommit() : true);
  if (!canCommit()) return { status: "unavailable" };
  try {
    const response = await runFetch(handoffEndpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ challenge, step, reason }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!canCommit() || !response.ok) return { status: "unavailable" };
    const payload: unknown = await response.json();
    if (!canCommit() || !payload || typeof payload !== "object" || !("receipt" in payload)) {
      return { status: "unavailable" };
    }
    const { receipt } = payload;
    if (receipt === null) return { status: "ok", receipt: null };
    if (typeof receipt === "string" && receipt.length > 0) return { status: "ok", receipt };
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export async function requestAndStoreTryHandoff(
  input: TryHandoffRequestInput,
  fetchImpl?: typeof fetch,
  options?: TryHandoffRequestOptions,
): Promise<TryHandoffStoreResult> {
  const runFetch = resolveFetch(fetchImpl);
  if (!runFetch) return "unavailable";
  const issued = await fetchSignedTryHandoffReceipt(input, runFetch, options);
  if (issued.status !== "ok") return "unavailable";
  if (issued.receipt === null) {
    clearStoredTryHandoff();
    return "not_needed";
  }
  return writeStoredTryHandoff({
    challenge: input.challenge,
    step: input.step,
    receipt: issued.receipt,
  }) ? "stored" : "unavailable";
}

export async function redeemStoredTryHandoff(
  expected: TryHandoffExpected,
  fetchImpl?: typeof fetch,
): Promise<TryHandoffRedeemResult> {
  const entry = parseStoredTryHandoffEntry();
  if (entry === undefined) return "failed";
  if (entry && ("settled" in entry || entry.challenge !== expected.challenge || entry.step !== expected.step)) return "none";
  let receipt = entry?.receipt;
  const runFetch = resolveFetch(fetchImpl);
  if (!receipt) {
    const savedAttempt = readSavedWrongAttempt(expected);
    if (savedAttempt === undefined) return "failed";
    if (!savedAttempt) return "none";
    if (!runFetch) return "failed";
    const recovered = await fetchSignedTryHandoffReceipt(savedAttempt, runFetch);
    // A retry, another answer or a settled receipt can win while issuance is pending.
    const current = parseStoredTryHandoffEntry();
    const attempt = readSavedWrongAttempt(expected);
    if (current === undefined || attempt === undefined) return "failed";
    if (current || attempt?.reason !== savedAttempt.reason) return "none";
    if (recovered.status !== "ok") return "failed";
    if (!recovered.receipt) return "none";
    receipt = recovered.receipt;
    writeStoredTryHandoff({
      challenge: savedAttempt.challenge,
      step: savedAttempt.step,
      receipt,
    });
  }
  if (!runFetch) return "failed";
  try {
    const response = await runFetch(handoffEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ receipt }),
    });
    if (response.ok) {
      markStoredTryHandoffSettledIfMatches(expected, receipt);
      return response.status === 201 ? "saved" : "already_saved";
    }
    if (
      response.status === 400
      || response.status === 401
      || response.status === 403
      || response.status === 404
      || response.status === 409
    ) {
      markStoredTryHandoffSettledIfMatches(expected, receipt);
      return "expired";
    }
    return "failed";
  } catch {
    return "failed";
  }
}
