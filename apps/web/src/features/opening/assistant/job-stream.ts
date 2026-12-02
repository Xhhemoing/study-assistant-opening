import { createSessionFetch } from "../../auth/session-expiry";
import { readServerEvents } from "../client/sse";
import { uuidSchema } from "@aistudy/contracts";

export type StreamingReply = {
  jobId: string;
  conversationId: string;
  assistantTurnId: string;
  text: string;
  thinking?: string;
  phase?: string;
  executionId?: string;
};

type Visibility = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
type StreamPayload = {
  text: string;
  sequence: number;
  assistantTurnId: string;
  conversationId: string;
  executionId?: string;
  thinking?: string;
  phase?: string;
};
function isPayload(value: unknown): value is StreamPayload {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<StreamPayload>;
  return typeof item.text === "string" && typeof item.assistantTurnId === "string"
    && typeof item.conversationId === "string" && Number.isSafeInteger(item.sequence) && item.sequence! >= 0
    && (item.thinking === undefined || typeof item.thinking === "string")
    && (item.phase === undefined || typeof item.phase === "string");
}

/** Redis text is provisional. The separate job poller still restores the saved turn. */
export function createJobStream({ jobId, conversationId, onReply, fetchImpl = fetch,
  visibility = typeof document === "undefined" ? undefined : document,
}: {
  jobId: string;
  conversationId: string;
  onReply: (reply: StreamingReply) => void;
  fetchImpl?: typeof fetch;
  visibility?: Visibility;
}) {
  const read = createSessionFetch(fetchImpl);
  let active = false;
  let request: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sequence = -1;
  let text = "";
  let thinking = "";
  let phase = "";
  let assistantTurnId: string | null = null;
  let executionId: string | null = null;
  let failures = 0;
  const clearTimer = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  function cancel() {
    active = false;
    clearTimer();
    request?.abort();
    visibility?.removeEventListener("visibilitychange", onVisibilityChange);
  }
  function schedule(delay: number) {
    if (!active || visibility?.hidden) return;
    clearTimer();
    timer = setTimeout(() => { timer = null; void connect(); }, delay);
  }
  async function connect() {
    if (!active || request || visibility?.hidden) return;
    const controller = new AbortController();
    request = controller;
    const current = () => active && !controller.signal.aborted && !visibility?.hidden;
    try {
      const response = await read(`/api/opening/jobs/${encodeURIComponent(jobId)}/stream`, {
        signal: controller.signal, headers: { accept: "text/event-stream" }, cache: "no-store",
      });
      if (!current()) { await response.body?.cancel().catch(() => undefined); return; }
      if ([400, 401, 403, 404, 405].includes(response.status)
        || response.ok && !response.headers.get("content-type")?.includes("text/event-stream")) {
        // Older servers / unsupported jobs keep working through the existing poller.
        cancel();
        return;
      }
      if (!response.ok) throw new Error("stream unavailable");
      await readServerEvents(response, (event) => {
        if (!current()) return false;
        if (event.event === "terminal") {
          const payload: unknown = JSON.parse(event.data);
          if (payload && typeof payload === "object" && "conversationId" in payload && payload.conversationId === conversationId) {
            cancel();
            return false;
          }
          return;
        }
        if (event.event !== "snapshot" && event.event !== "delta") return;
        const payload: unknown = JSON.parse(event.data);
        if (!isPayload(payload) || payload.conversationId !== conversationId
          || assistantTurnId && payload.assistantTurnId !== assistantTurnId) return;
        const execution = uuidSchema.safeParse(payload.executionId);
        const nextExecutionId = execution.success ? execution.data : null;
        if (nextExecutionId !== executionId) {
          if (event.event !== "snapshot") throw new Error("stream execution changed without snapshot");
          executionId = nextExecutionId; sequence = -1; text = ""; thinking = ""; phase = "";
        }
        const isMetaOnlyDelta = event.event === "delta"
          && payload.text === ""
          && payload.sequence === sequence
          && (Boolean(payload.thinking) || (payload.phase !== undefined && payload.phase !== phase));
        if (payload.sequence < sequence) return;
        if (payload.sequence === sequence && !isMetaOnlyDelta) {
          const isMetaAdvanceSnapshot = event.event === "snapshot"
            && payload.text === text
            && ((payload.thinking ?? "") !== thinking || (payload.phase ?? "") !== phase);
          if (!isMetaAdvanceSnapshot) return;
        }
        if (event.event === "delta" && !isMetaOnlyDelta && payload.sequence !== sequence + 1) {
          throw new Error("stream gap");
        }
        sequence = payload.sequence;
        assistantTurnId = payload.assistantTurnId;
        if (event.event === "snapshot") {
          text = payload.text;
          thinking = payload.thinking ?? "";
          phase = payload.phase ?? "";
        } else {
          text = text + payload.text;
          if (payload.thinking) thinking = thinking + payload.thinking;
          if (payload.phase !== undefined) phase = payload.phase;
        }
        failures = 0;
        onReply({
          jobId,
          conversationId,
          assistantTurnId,
          text,
          ...(thinking ? { thinking } : {}),
          ...(phase ? { phase } : {}),
          ...(executionId ? { executionId } : {}),
        });
      }, controller.signal);
    } catch {
      if (current()) failures += 1;
    } finally {
      request = null;
      schedule(controller.signal.aborted ? 0 : Math.min(10000, 1000 * 2 ** Math.min(failures, 4)));
    }
  }
  function onVisibilityChange() {
    clearTimer();
    if (visibility?.hidden) request?.abort();
    else if (!request) void connect();
  }
  return {
    start() {
      if (active) return;
      active = true;
      visibility?.addEventListener("visibilitychange", onVisibilityChange);
      void connect();
    },
    cancel,
  };
}
