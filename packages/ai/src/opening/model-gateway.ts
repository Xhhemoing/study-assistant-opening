import type { OpeningReservationModel, ProviderInput, ProviderOutput } from "@aistudy/contracts";
import {
  isBudgetReplayError,
  isPostProviderFailure,
  isReleasedProviderUnavailable,
  ledgerActionForProviderError,
  runBudgetedCall,
  type BudgetedProvider,
  type BudgetedRepository,
  type BudgetedCallOptions,
} from "./budgeted-call";
import type { ParentInteractionBudget } from "./parent-interaction-budget";
import { OpeningModelRoutingError } from "./model-routing";
import { modelTaskSpec, type ModelTaskKey } from "./model-tasks";
import { OpeningProviderError } from "./provider";
import { onFailedResponseUsage, onThinkingDelta, type ProviderTextDelta, type ProviderThinkingDelta } from "./provider-stream";
import {
  reservationTerms,
  type FirewallDecision,
  type FirewallFallbackMode,
  type FirewallStopReason,
} from "@aistudy/domain/opening/ai-policy";

export class OpeningMonthlyFirewallError extends Error {
  readonly code = "MONTHLY_FIREWALL_BLOCKED" as const;
  readonly reason: FirewallStopReason;
  readonly fallback: FirewallFallbackMode;

  constructor(decision: Extract<FirewallDecision, { kind: "stop" }>, message?: string) {
    super(message ?? `Monthly three-bucket firewall blocked model call (${decision.reason} -> ${decision.fallback})`);
    this.name = "OpeningMonthlyFirewallError";
    this.reason = decision.reason;
    this.fallback = decision.fallback;
  }
}

export function isMonthlyFirewallError(error: unknown): error is OpeningMonthlyFirewallError {
  return error instanceof OpeningMonthlyFirewallError
    || (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "MONTHLY_FIREWALL_BLOCKED");
}

export type GatewayFirewallCheckContext = {
  scope: GatewayScope;
  task: ModelTaskKey;
  operationId: string;
  reservedCents: number;
  model: ResolvedTaskModel;
  fallback: boolean;
};

export type GatewayFirewallChecker = (
  ctx: GatewayFirewallCheckContext,
) => FirewallDecision | Promise<FirewallDecision>;

export type GatewayScope = { workspaceId: string; ownerUserId: string };

/** One selection supplies the provider, the ledger snapshot and the prices. */
export type ResolvedTaskModel = OpeningReservationModel & { provider: BudgetedProvider; region?: string };

export type ModelGatewayCallOptions = {
  parentBudget?: ParentInteractionBudget;
  budget: BudgetedRepository;
  input: ProviderInput;
  /** Durable ledger key: retries of one logical operation reuse one reservation. */
  operationId: string;
  /** Stable base for caller-derived retries. Null opts out for a single-model call. */
  requestFamily?: BudgetedCallOptions["requestFamily"];
  resultRef?: string;
  persistResult?: BudgetedCallOptions["persistResult"];
  /** Reservation floor for paid models, e.g. a configured per-call minimum. */
  minReservedCents?: number;
  signal?: AbortSignal;
  beforeSend?: () => Promise<void>;
  authorizeAndStartSend?: BudgetedCallOptions["authorizeAndStartSend"];
  /** Null means deployment residency is unavailable. Refuse unidentified routes. */
  requiredRegion?: string | null;
  onTextDelta?: BudgetedCallOptions["onTextDelta"];
  onThinkingDelta?: ProviderThinkingDelta;
  /** Told which model answered (e.g. to label a fallback answer). */
  onModel?: (model: ResolvedTaskModel, info: { fallback: boolean }) => void;
  /** Optional per-call natural-month three-bucket firewall check (hard stop; never triggers model fallback). */
  checkMonthlyFirewall?: GatewayFirewallChecker;
};

export { reservationTerms, type ReservationTerms } from "@aistudy/domain/opening/ai-policy";

/**
 * True only when the provider certainly did not receive the request, so trying the
 * user's fallback model cannot double-send: the route was unusable, the ledger refused
 * (cents cap, request cap) or released the reservation, or the provider rejected it
 * before processing (auth, rate limit, unsupported media). Timeouts and network
 * failures are unknown outcomes and never fall back.
 */
export function isNotSentFailure(error: unknown): boolean {
  if (isMonthlyFirewallError(error)) return false;
  if (isPostProviderFailure(error)) return false;
  if (error instanceof OpeningModelRoutingError) return true;
  if (error instanceof OpeningProviderError) return isReleasedProviderUnavailable(error) || ledgerActionForProviderError(error.code, { requestSent: error.requestSent }) === "release";
  if (isBudgetReplayError(error)) {
    return error.disposition.kind === "released" && (error.disposition.reason === "not_sent" || error.disposition.reason === "cancelled");
  }
  const code = (error as { code?: unknown } | null)?.code;
  return code === "BUDGET_EXCEEDED" || code === "REQUEST_CAP_EXCEEDED" || code === "BUDGET_MEDIA_COST_UNBOUNDED" || code === "BUDGET_MEDIA_INPUT_TOO_LARGE";
}

/**
 * Preserve explicit fallback for safe failures. A released 503 opens a bounded walk
 * through the configured catalog under the same request family and parent budget.
 */
export async function withModelFallback<T>(input: {
  primary: () => Promise<ResolvedTaskModel>;
  fallback: () => Promise<ResolvedTaskModel | null>;
  alternates?: (primary: ResolvedTaskModel) => Promise<ResolvedTaskModel[]>;
  operationId: string;
  run: (model: ResolvedTaskModel, operationId: string, info: { fallback: boolean }) => Promise<T>;
}): Promise<T> {
  let primary: ResolvedTaskModel;
  try {
    primary = await input.primary();
  } catch (error) {
    if (!isNotSentFailure(error)) throw error;
    const fallback = await input.fallback();
    if (!fallback) throw error;
    return input.run(fallback, `${input.operationId}:fallback`, { fallback: true });
  }
  try {
    return await input.run(primary, input.operationId, { fallback: false });
  } catch (error) {
    if (!isNotSentFailure(error)) throw error;
    const explicit = await input.fallback();
    const auto = isReleasedProviderUnavailable(error);
    if (!auto) {
      if (!explicit) throw error;
      return input.run(explicit, `${input.operationId}:fallback`, { fallback: true });
    }
    const seen = new Set([primary.modelSnapshot.id]);
    async function attempt(candidate: ResolvedTaskModel, operationId: string) {
      const id = candidate.modelSnapshot.id;
      if (seen.has(id)) return null;
      seen.add(id);
      try {
        return { result: await input.run(candidate, operationId, { fallback: true }) };
      } catch (failure) {
        if (!isNotSentFailure(failure)) throw failure;
        return null;
      }
    }
    if (explicit) {
      const attemptResult = await attempt(explicit, `${input.operationId}:fallback`);
      if (attemptResult) return attemptResult.result;
    }
    for (const candidate of await input.alternates?.(primary) ?? []) {
      // The ledger's existing retry suffix is part of its sibling replay fence.
      const attemptResult = await attempt(candidate, `${input.operationId}:retry:model-${encodeURIComponent(candidate.modelSnapshot.id)}`);
      if (attemptResult) return attemptResult.result;
    }
    throw Object.assign(new Error("所有可用模型均无法完成请求，请稍后重试。"), { code: "MODEL_FAILOVER_EXHAUSTED" });
  }
}

export type ModelGateway = ReturnType<typeof createModelGateway>;

/** Single entry point for model calls: task → configured model (or fallback) → budgeted call. */
export function createModelGateway(deps: {
  resolve(scope: GatewayScope, task: ModelTaskKey): Promise<ResolvedTaskModel>;
  resolveFallback?(scope: GatewayScope, task: ModelTaskKey): Promise<ResolvedTaskModel | null>;
  resolveAlternates?(scope: GatewayScope, task: ModelTaskKey, primary: ResolvedTaskModel): Promise<ResolvedTaskModel[]>;
  checkMonthlyFirewall?: GatewayFirewallChecker;
}) {
  const resolveFallback = (scope: GatewayScope, task: ModelTaskKey) =>
    deps.resolveFallback ? deps.resolveFallback(scope, task) : Promise.resolve(null);

  async function call(scope: GatewayScope, task: ModelTaskKey, options: ModelGatewayCallOptions): Promise<ProviderOutput> {
    const resolveAlternates = options.requestFamily === null || task === "teaching.solve" || task === "settings.probe" ? undefined : deps.resolveAlternates;
    return withModelFallback({
      primary: () => deps.resolve(scope, task),
      fallback: () => resolveFallback(scope, task),
      alternates: resolveAlternates ? async (primary) => (await resolveAlternates(scope, task, primary)).filter(candidate =>
        (options.requiredRegion === undefined || candidate.region === options.requiredRegion)
        && (options.input.mediaCapability !== "text_plus_page_images" || candidate.supportsVision)
        && (!options.input.audioParts?.length || candidate.supportsAudio)) : undefined,
      operationId: options.operationId,
      run: async (model, operationId, info) => {
        options.signal?.throwIfAborted();
        const assertRegion = () => {
          if (options.requiredRegion !== undefined && (!options.requiredRegion || model.region !== options.requiredRegion)) {
            throw new OpeningModelRoutingError("资料解析模型未获当前区域授权。");
          }
        };
        assertRegion();
        options.onModel?.(model, info);
        const terms = reservationTerms(model, options.input, options.minReservedCents ?? 1);
        if (!Number.isSafeInteger(terms.reservedCents) || terms.reservedCents < 0) {
          // Pricing failed before any reservation or provider call. The explicit
          // fallback remains eligible under the existing not-sent route rules.
          throw new OpeningModelRoutingError("模型费用无法安全估算，请检查价格或选择备用模型。");
        }
        for (const checker of [deps.checkMonthlyFirewall, options.checkMonthlyFirewall]) {
          if (!checker) continue;
          const decision = await checker({
            scope,
            task,
            operationId,
            reservedCents: terms.reservedCents,
            model,
            fallback: info.fallback,
          });
          if (decision.kind === "stop") {
            throw new OpeningMonthlyFirewallError(decision);
          }
        }
        const effectiveThinkingDelta = options.onThinkingDelta ?? options.onTextDelta?.[onThinkingDelta];
        const gatewayProvider: BudgetedProvider = effectiveThinkingDelta
          ? {
              complete: (providerInput, signal, onTextDelta) => {
                const forwarded: ProviderTextDelta = onTextDelta
                  ? Object.assign(
                      (delta: string) => onTextDelta(delta),
                      {
                        ...(onTextDelta[onFailedResponseUsage] ? { [onFailedResponseUsage]: onTextDelta[onFailedResponseUsage] } : {}),
                        [onThinkingDelta]: effectiveThinkingDelta,
                      },
                    )
                  : Object.assign(() => undefined, { [onThinkingDelta]: effectiveThinkingDelta });
                return model.provider.complete(providerInput, signal, forwarded);
              },
            }
          : model.provider;
        return runBudgetedCall({
          provider: gatewayProvider,
          modelSnapshot: model.modelSnapshot,
          budget: options.budget,
          input: options.input,
          failoverOnUnavailable: Boolean(resolveAlternates),
          requestId: operationId,
          operationId,
          requestFamily: options.requestFamily === undefined ? options.operationId : options.requestFamily,
          purpose: modelTaskSpec(task).purpose,
          parentBudget: options.parentBudget ?? { id: options.operationId },
          ...(options.resultRef ? { resultRef: options.resultRef } : {}),
          ...(options.persistResult ? { persistResult: (...args) => {
            assertRegion();
            return options.persistResult!(...args);
          } } : {}),
          reservedCents: terms.reservedCents,
          actualCents: terms.actualCents,
          ...(terms.requestCapPerDay ? { requestCapPerDay: terms.requestCapPerDay } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.beforeSend || options.requiredRegion !== undefined ? { beforeSend: async () => {
            assertRegion();
            await options.beforeSend?.();
          } } : {}),
          ...(options.authorizeAndStartSend ? { authorizeAndStartSend: options.authorizeAndStartSend } : {}),
          ...(options.onTextDelta ? { onTextDelta: options.onTextDelta } : {}),
        });
      },
    });
  }
  return {
    resolve: deps.resolve,
    resolveFallback,
    call,
    /** Adapter for handlers that take a `{ complete(input) }` provider. */
    budgetedProvider(
      scope: GatewayScope,
      task: ModelTaskKey,
      options: Omit<ModelGatewayCallOptions, "input" | "signal">,
    ): BudgetedProvider {
      return {
        complete: (input, signal, onTextDelta) => call(scope, task, { ...options, input, ...(signal ? { signal } : {}), ...(onTextDelta ? { onTextDelta } : {}) }),
      };
    },
  };
}
