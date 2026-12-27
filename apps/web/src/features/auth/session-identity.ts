export type SessionIdentity = { id: string; workspaceId: string };

type VerifiedIdentity = { namespace: string; identity: SessionIdentity };
const identities = new WeakMap<Window, VerifiedIdentity>();

/** OpeningShellSession publishes only the server-verified workspace identity before mounting children. */
export function publishVerifiedSessionIdentity(identity: SessionIdentity): () => void {
  if (typeof window === "undefined") return () => undefined;
  const target = window;
  const verified = { namespace: JSON.stringify([identity.id, identity.workspaceId]), identity: { ...identity } };
  identities.set(target, verified);
  return () => {
    // A departing gate must not clear a newer gate's verified identity.
    if (identities.get(target) === verified) identities.delete(target);
  };
}

/** Null means drafts cannot be restored or persisted as belonging to any account. */
export function getVerifiedSessionNamespace(): string | null {
  return typeof window === "undefined" ? null : identities.get(window)?.namespace ?? null;
}

export function getVerifiedSessionIdentity(): SessionIdentity | null {
  const identity = typeof window === "undefined" ? null : identities.get(window)?.identity;
  return identity ? { ...identity } : null;
}
