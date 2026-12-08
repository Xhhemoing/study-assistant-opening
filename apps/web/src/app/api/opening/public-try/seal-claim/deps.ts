import type {
  AnonSealPersistenceAdapter,
  RedisSetNxAdapter,
} from "../../../../../features/opening/public-try/vellum-examples/anon-seal-ticket";

export type SealClaimTestOverrides = {
  persistence?: AnonSealPersistenceAdapter;
  redis?: RedisSetNxAdapter | null;
};

let sealClaimTestOverrides: SealClaimTestOverrides | null = null;

export function setSealClaimDepsForTests(overrides: SealClaimTestOverrides | null): void {
  sealClaimTestOverrides = overrides;
}

export function getSealClaimDepsForTests(): SealClaimTestOverrides | null {
  return sealClaimTestOverrides;
}
