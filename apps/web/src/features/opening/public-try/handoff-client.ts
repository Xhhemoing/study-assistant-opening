const handoffEndpoint = "/api/opening/public-try/misconception-handoff";
export const handoffStorageKey = "opening:public-try:handoff:v1";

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

type StoredTryHandoff = {
  challenge: string;
  step: number;
  receipt: string;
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

function clearStoredTryHandoffIfMatches(expectedReceipt: string): void {
  if (readStoredTryHandoff() === expectedReceipt) {
    clearStoredTryHandoff();
  }
}

export function readStoredTryHandoff(expected?: TryHandoffExpected): string | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(handoffStorageKey);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed
      || typeof parsed !== "object"
      || !("challenge" in parsed)
      || !("step" in parsed)
      || !("receipt" in parsed)
    ) {
      return null;
    }
    const { challenge, step, receipt } = parsed;
    if (
      typeof challenge !== "string"
      || challenge.length === 0
      || typeof step !== "number"
      || !Number.isInteger(step)
      || step < 0
      || typeof receipt !== "string"
      || receipt.length === 0
    ) {
      return null;
    }
    if (expected && (challenge !== expected.challenge || step !== expected.step)) {
      return null;
    }
    return receipt;
  } catch {
    return null;
  }
}

export async function requestAndStoreTryHandoff(
  { challenge, step, reason }: TryHandoffRequestInput,
  fetchImpl?: typeof fetch,
  options?: TryHandoffRequestOptions,
): Promise<TryHandoffStoreResult> {
  const runFetch = resolveFetch(fetchImpl);
  if (!runFetch) return "unavailable";
  const canCommit = () => !options?.signal?.aborted && (options?.shouldCommit ? options.shouldCommit() : true);
  if (!canCommit()) return "unavailable";
  try {
    const response = await runFetch(handoffEndpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ challenge, step, reason }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!canCommit() || !response.ok) return "unavailable";
    const payload: unknown = await response.json();
    if (!canCommit() || !payload || typeof payload !== "object" || !("receipt" in payload)) {
      return "unavailable";
    }
    const { receipt } = payload;
    if (receipt === null) {
      clearStoredTryHandoff();
      return "not_needed";
    }
    if (typeof receipt === "string" && receipt.length > 0) {
      return writeStoredTryHandoff({ challenge, step, receipt }) ? "stored" : "unavailable";
    }
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function redeemStoredTryHandoff(
  expected: TryHandoffExpected,
  fetchImpl?: typeof fetch,
): Promise<TryHandoffRedeemResult> {
  const receipt = readStoredTryHandoff(expected);
  if (!receipt) return "none";
  const runFetch = resolveFetch(fetchImpl);
  if (!runFetch) return "failed";
  try {
    const response = await runFetch(handoffEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ receipt }),
    });
    if (response.ok) {
      clearStoredTryHandoffIfMatches(receipt);
      return response.status === 201 ? "saved" : "already_saved";
    }
    if (
      response.status === 400
      || response.status === 401
      || response.status === 403
      || response.status === 404
      || response.status === 409
    ) {
      clearStoredTryHandoffIfMatches(receipt);
      return "expired";
    }
    return "failed";
  } catch {
    return "failed";
  }
}
