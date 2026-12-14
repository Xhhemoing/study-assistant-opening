import type { ReactNode } from "react";
import { loadOpeningShellBootstrap } from "../../../features/opening/shell/load-shell-bootstrap";
import { OpeningShellSession, OpeningShellUnavailable } from "../../../features/opening/shell/opening-shell-session";
import { OpeningStudioShell } from "../../../features/opening/shell/opening-studio-shell";

export default async function OpeningLayout({ children }: { children: ReactNode }) {
  const bootstrap = await loadOpeningShellBootstrap();
  if (bootstrap.kind !== "ready") return <OpeningShellUnavailable status={bootstrap.kind} />;
  const { identity, summary, capabilities } = bootstrap;
  return (
    <OpeningShellSession key={JSON.stringify([identity.id, identity.workspaceId])} identity={identity} capabilities={capabilities}>
      <OpeningStudioShell initialBootstrap={summary}>{children}</OpeningStudioShell>
    </OpeningShellSession>
  );
}
