import type { Sql } from "postgres";
import { authorizeSourceModelSend, canParseSourceInWorkerRegion, createOpeningAiSettingsRepository, createOpeningTranscriptionCheckpointsRepository, lockOpeningJobExecution, lockSourceProcessingPolicy,
  openingJobScope, sourceCloudProcessingRegion, type OpeningBudgetRepository, type OpeningJobRecord, type OpeningPrivacyRepository, type SourceProcessingPin } from "@aistudy/database";
import type { Scope } from "@aistudy/contracts";
import type { ParseMediaDeps } from "../jobs/parse-media";
import { createModelTranscribeAdapter } from "../parsers/model-transcribe-adapter";
import { createPythonTranscribeAdapter } from "../parsers/transcribe-adapter";
import { createRegionalSourceGateway, scopeBudget } from "./model-gateway";

/** Resolve per workspace/job; changing one workspace never changes another's engine. */
export function createMediaTranscribeWorkerDeps(sql: Sql, shared: {
  budget: OpeningBudgetRepository;
  privacy: Pick<OpeningPrivacyRepository, "getWorkspaceEpoch" | "isSourceExcluded">;
}): Pick<ParseMediaDeps, "resolveTranscribe" | "assertPrivacyCurrent"> {
  const preferences = createOpeningAiSettingsRepository(sql);
  const regional = createRegionalSourceGateway(sql);
  const local = createPythonTranscribeAdapter();
  const checkpoints = createOpeningTranscriptionCheckpointsRepository(sql);
  async function assertPrivacyCurrent(scope: Scope, job: OpeningJobRecord, sourceId: string,
    policy?: SourceProcessingPin & { sourceVersion: number }) {
    if (policy) {
      if (!canParseSourceInWorkerRegion(policy)) throw new Error("media processing region changed");
      const execution = openingJobScope(job);
      await sql.begin(async tx => {
        await lockOpeningJobExecution(tx, execution);
        await lockSourceProcessingPolicy(tx, scope, { sourceId, sourceVersion: policy.sourceVersion, policy });
      });
      return;
    }
    const [epoch, excluded] = await Promise.all([
      shared.privacy.getWorkspaceEpoch(scope),
      shared.privacy.isSourceExcluded(scope, sourceId),
    ]);
    if (epoch !== job.privacyEpoch || excluded) throw new Error("media privacy settings changed; transcription discarded");
  }
  return {
    assertPrivacyCurrent,
    resolveTranscribe: async (scope, job, sourceId, policy) => {
      if (policy?.processingPolicy === "read_only") throw new Error("read-only sources cannot be transcribed");
      if (policy && !canParseSourceInWorkerRegion(policy)) throw new Error("media processing region changed");
      if (policy?.processingPolicy === "local_only") return local;
      const preference = await preferences.get(scope);
      if (preference.invalidStoredSettings) throw new Error("已保存的模型设置无效，请到设置重新保存。");
      if ((preference.settings.transcription?.engine ?? "local") === "local") return local;
      const region = sourceCloudProcessingRegion(policy);
      if (region === null) throw new Error("media processing region is not authorized");
      return createModelTranscribeAdapter({
        gateway: { call: (ownedScope, task, options) => regional.call(ownedScope, task, {
          ...options, ...(region === undefined ? {} : { requiredRegion: region }),
          authorizeAndStartSend: startSend => authorizeSourceModelSend(sql, async tx => {
            await lockOpeningJobExecution(tx, openingJobScope(job));
            const [source] = policy ? [] : await tx`SELECT version FROM opening_sources WHERE id=${sourceId} AND workspace_id=${scope.workspaceId}`;
            const locked = await lockSourceProcessingPolicy(tx, scope, { sourceId, sourceVersion: policy?.sourceVersion ?? Number(source?.version), policy });
            if (locked.policy !== "regional_cloud" || sourceCloudProcessingRegion({ processingPolicy: locked.policy,
              policyRevision: locked.policyRevision, processingRegion: locked.processingRegion }) !== region) {
              throw new Error("media processing region changed");
            }
            options.signal?.throwIfAborted();
          }, startSend),
        }) },
        scope, budget: scopeBudget(shared.budget, scope), jobId: job.id,
        beforeSend: () => assertPrivacyCurrent(scope, job, sourceId, policy),
        checkpoints: {
          load: async chunk => {
            // Original parse jobs still link reservations after checkpoint revocation.
            const [unresolved] = await sql`SELECT b.id FROM opening_budget_reservations b
                JOIN opening_jobs j ON j.workspace_id=b.workspace_id AND j.owner_user_id=${scope.ownerUserId}
                  AND (b.request_id IN ('transcribe:' || j.id::text || ':' || ${String(chunk.index)},
                      'transcribe:' || j.id::text || ':' || ${String(chunk.index)} || ':fallback')
                    OR starts_with(b.request_id, 'transcribe:' || j.id::text || ':' || ${String(chunk.index)} || ':retry:model-'))
                WHERE b.workspace_id=${scope.workspaceId} AND b.purpose='transcribe'
                  AND (b.state='reserved' OR b.pending_reconcile_cents>0)
                  AND j.id<>${job.id} AND j.kind='parse-media' AND j.payload->>'sourceId'=${sourceId}
                  AND (j.payload->>'sourceVersion' IS NULL OR j.payload->>'sourceVersion'=${String(chunk.sourceVersion)})
                  AND j.privacy_epoch<>${job.privacyEpoch} LIMIT 1`;
            if (unresolved) throw new Error("previous transcription outcome is unresolved; no duplicate request sent");
            return checkpoints.recover(scope, { ...chunk, jobId: job.id, privacyEpoch: job.privacyEpoch }, shared.budget);
          },
          save: (chunk, output, receipt) => checkpoints.save(scope,
            { ...chunk, jobId: job.id, privacyEpoch: job.privacyEpoch }, { output, ...receipt }),
        },
      });
    },
  };
}
