# `0108 → 0117` 三段式上线、隔离恢复演练与灰度验收手册（Runbook）

> **定位与权限边界：** 本文是将原 `0108–0113` 两段演练方案升级至覆盖 **`0108–0117` 全量 10 个数据库迁移**的三段式 U 级上线操作手册。本文仅定义待执行流程与判停门禁，**不构成备份、恢复演练、数据库迁移或生产部署已执行的证据，亦不授予任何合并、部署、迁移执行、生产配置修改或真实数据操作权限**。
>
> **Wave S 封板基线：** `feat/opening-release` @ `5044b400`（Wave S 收口 PR `#553`–`#557` 已全量合入，数据库迁移封顶于 `0117_opening_agent_runs.sql`）。
>
> **关联文档：** [数据库迁移操作手册](database-migrations.md) · [Opening 发布运维](opening-release.md) · [多工具开发分工](agent-workflow.md) · [架构开发计划](../roadmap/ARCHITECTURE_PLAN.md) · [决策登记](../decisions/DECISIONS.md)。
>
> **公开信息脱敏红线：** 本文件及公开仓库严禁写入本机绝对路径、服务器主机名、公私网 IP、私网拓扑、真实账号或运维现场快照；所有现场只读核实报告、备份摘要、数据库 fingerprint 与恢复日志一律保存在受限私有运维台账中。

---

## 1. 上线前置硬门禁（任一未满足立即判停）

在申请进入 P0 之后任何变更操作前，唯一 PM 与集成者必须逐项确认以下前置条件已齐备：

1. **逐段 U 级明确批准（D1）**：P1 备份与空隔离库演练、P2 Batch 1（`≤0108`）、P3 隔离演练与 Batch 2（`0109–0113`）、P4 隔离演练与 Batch 3（`0114–0117`）、P5 生产开关变更，每一步均须由项目所有者针对**精确目标环境、精确批次锁定 `TARGET_SHA`、签名构建运行号（`ARTIFACT_RUN_ID`）与当次操作**逐次明确批准。
2. **Canonical Runner 全量到底特性与分段精确制品硬约束**：
   - `packages/database/src/migrate.ts`（`npm run db:migrate`）不提供 `--to` 或单步上限参数，会**将当前代码树 / 发布制品 `packages/database/src/migrations/` 目录下所有未应用迁移一次性顺序执行到底**；
   - 因此，**严禁在已含 `0117` 的 `5044b400` 代码树或制品上运行 `npm run db:migrate` 来执行 P2 或 P3**；
   - **P2（目标上限 `0108`）、P3（目标上限 `0113`）、P4（目标上限 `0117`，绑定封板 SHA `5044b400`）的演练与生产执行，必须分别绑定对应批次最高迁移号锁定的精确已审 Git revision / CI 签名制品，并在各自新建的独立隔离恢复库上演练**；
   - 每段迁移结束后，必须立即执行最高水位强校验（`schema_migrations` 以 `id text` 如 `0108_*.sql` 为主键，提取四位版本号作为逻辑 `version`）：
     ```sql
     BEGIN TRANSACTION READ ONLY;
     WITH versions AS (
       SELECT substring(id FROM '^([0-9]{4})') AS version, id
       FROM schema_migrations
     )
     SELECT MAX(version) AS max_version, MAX(id) AS max_migration_id, count(*)::int AS total_rows
     FROM versions;
     ROLLBACK;
     ```
     确认 `max_version` 分别**精确等于 `'0108'`（P2）、`'0113'`（P3）、`'0117'`（P4）**；若超前、落后或为 `NULL` 立即判停。
3. **审查闭环与 L 类 Opus 后补审前置条件**：
   - 所有纳入各批次候选 `TARGET_SHA` 的 H 类 PR 均须具备跨家族双盲批准（指定 `Claude Opus 5.5 high` + 独立 GPT）与精确 `headRefOid` 必选远端 CI 全绿；
   - **L 类后补审硬阻断**：随集成批次进入主干的 L 类 PR **`#448`、`#477`、`#499`** 在指定 `Claude Opus 5.5 high` 后补审队列全部完成并确认无阻断项前，**不得据此启动生产部署**。
4. **Wave S 封板与 `0118+` 冻结红线（D16）**：主干已在 `5044b400` 完成 Wave S（含 `#555`、`#556`）收口，严禁夹带任何非必需新功能或 `0118+` 数据库迁移；若只读预检工具检出 `UNEXPECTED_POST_0117_MIGRATIONS` 立即阻断。
5. **不可逾越的数据保全红线**：
   - **严禁 `DROP TABLE`、`DROP COLUMN`、手工删除受管触发器或索引**；
   - **严禁手工 `DELETE` / `UPDATE` 修改 `schema_migrations` 行、`checksum` 或 `verification_state`**；
   - **严禁编写未审 down migration 或将 `pg_restore` 直接覆盖到含真实学习记录的目标数据库**。

---

## 2. 三段迁移批次与静态风险矩阵（`0108`–`0117`）

唯一预检入口：`scripts/migration-preflight-0108-0117.mjs`（零新增依赖，离线模式不读取环境变量，在线模式仅在外部不可信边界脱敏）。

| 上线批次 | 阶段 | 迁移文件 | SHA-256 前缀 | 关键 DDL / 数据行为与上线风险点 |
|---|---|---|---|---|
| **`batch-1-0108`** | P2 | `0108_opening_knowledge_confirmations.sql` | `c0cbf85e3d4036f0` | 新建 `opening_knowledge_confirmations` 及 `UNIQUE (workspace_id, course_id, graph_version_after)`；纯增量建表，但旧 runner 不认识 `0108` 会报 `MIGRATION_UNKNOWN_HISTORY` |
| **`batch-2-0109-0113`** | P3 | `0109_opening_course_reserved_questions.sql` | `754e21dd24e1964f` | 新建保留题与曝光覆盖 3 张表、6 处 `UNIQUE`；挂载 **18 个触发器**（含 `workspaces` genesis 触发器与 12 张历史表上的 `opening_course_question_history_invalidate`），须重点实测写入延迟 |
| **`batch-2-0109-0113`** | P3 | `0110_opening_course_source_purpose.sql` | `1f43f4851eb5fa3f` | `ALTER TABLE course_asset_memberships` 新增可空列 `purpose` 与受控枚举检查约束；历史行保持 `NULL` |
| **`batch-2-0109-0113`** | P3 | `0111_opening_explicit_regrade_requests.sql` | `adee5ee09ca82985` | 新建 `opening_explicit_regrade_requests`、2 处 `UNIQUE` 及部分唯一索引 `opening_explicit_regrade_single_successor` |
| **`batch-2-0109-0113`** | P3 | `0112_opening_text_capture_intent.sql` | `44ca00869ea12ba0` | `ALTER TABLE opening_sources` 新增可空列 `text_capture_intent jsonb` |
| **`batch-2-0109-0113`** | P3 | `0113_v3_bitemporal_misconception_memory.sql` | `2c2a7854bcd3bf92` | **`CREATE EXTENSION IF NOT EXISTS btree_gist`**；**`ALTER TABLE workspaces ADD CONSTRAINT v3_workspaces_id_owner_key UNIQUE (id, owner_user_id)`**；新建双时态错因边等 3 张表、GiST 排他约束与 4 个触发器 |
| **`batch-3-0114-0117`** | P4 | `0114_opening_course_reserved_exposure_forward.sql` | `8bf3bc6e1fd345fe` | `DROP TRIGGER` 移除 6 张高频编辑表上的粗粒度失效触发器，改挂 5 个细粒度 `opening_capture_removed_question` 触发器；`opening_course_reserved_questions` 新增 2 个可空列（文件无内联回滚注释，按第 4 节执行） |
| **`batch-3-0114-0117`** | P4 | `0115_opening_source_processing_policy.sql` | `ff910c2f66f7fc07` | `ALTER TABLE` 扩展 `opening_sources`（三档策略默认 `'regional_cloud'`）、`opening_privacy_exclusions`、`opening_source_chunks`；含顶层破坏性 `UPDATE`/`DELETE` 对隐私排除来源降为 `'read_only'`，删除无溯源切片/视觉识别/PDF 分段/`transcribe-chunk` 作业/向量，写 `keyframe-cleanup` 回执并将受影响 `uploaded` 来源标为 `parse_state='failed'`（`PARSE_POLICY_CHANGED`） |
| **`batch-3-0114-0117`** | P4 | `0116_opening_tutor_anomaly_escalations.sql` | `8dba2b8069b3e256` | 新建 `opening_tutor_anomaly_escalations`（引用 `workspaces(id, owner_user_id)`）及活跃目标部分唯一索引 |
| **`batch-3-0114-0117`** | P4 | `0117_opening_agent_runs.sql` | `6460382e32605ec4` | 新建 Super-Agent 持久化表 `agent_runs`；`ALTER TABLE opening_jobs` 新增 `run_id`/`run_revision`、更新 `opening_jobs_kind_check` 支持 `'agent-step'` 并建部分唯一索引 |

---

## 3. 分阶段标准演练与上线流程（P0 → P5）

### P0：现网只读核实与离线/在线预检（U 级）

1. **封板候选离线审计**（在 `5044b400` 或候选发布树上运行，无需数据库连接）：
   ```bash
   node scripts/migration-preflight-0108-0117.mjs --offline
   node scripts/migration-preflight-0108-0117.mjs --offline --json
   ```
   确认退出码为 `0`、`foundCount = 10`、`contiguous = true`、`unexpectedPost0117Migrations = []`，且各文件 SHA-256 与第 2 节一致。
2. **现网只读在线核实**（获所有者批准后，由受控运维终端通过环境变量传入只读或受控凭据，**严禁在命令行明文拼写密码或将连接串写入日志**）：
   ```bash
   DATABASE_URL="<from-private-secret-store>" \
     node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json
   ```
   脚本在 `BEGIN TRANSACTION READ ONLY` ... `ROLLBACK` 只读事务内核验。必须同时满足：
   - `exitCode = 0`、`online.readOnlyTransactionConfirmed = true`；
   - `online.registry.exists = true`、`online.registry.appliedCount = 107`、`online.registry.maxWatermark = "0107_opening_dataset_consent.sql"`（空表报 `SCHEMA_MIGRATIONS_EMPTY`、低于 `0107` 报 `WATERMARK_BELOW_0107`、未知历史或 checksum 漂移一律阻断）；
   - `online.btreeGist.available = true`（若为 `false`，在 P3 前须先为目标数据库实例启用 `btree_gist` 扩展可用性）；
   - `online.workspaces` 中 `duplicateIdOwnerGroups = 0`、`duplicateOwnerGroups = 0`、`nullKeyRows = 0`、`orphanOwnerRows = 0`，且 `0113` 待执行时 `v3ConstraintExists = false`；
   - 记录当前线上运行版本标识、核心表行数基线与 Worker 队列空闲状态至私有运维台账。

### P1：`0107` 基线备份与新建空隔离库 `pg_restore` 演练（U 级）

1. 按批准的维护窗口停止写入型 Web / Worker 实例，确认无活跃客户端事务与未决两阶段事务（参考 `packages/database/src/migrate.ts` 中 `inspectMigrationQuiescence` 口径）。
2. 对 `0107` 现网数据库执行 custom-format 备份并生成 SHA-256 校验文件（详细命令见 [database-migrations.md §2](database-migrations.md#2-备份与数据库指纹)）。
3. **在新建空隔离数据库 `aistudy_rehearsal_p1_0107` 执行恢复演练**（严禁指向生产库）：
   ```bash
   createdb aistudy_rehearsal_p1_0107
   pg_restore --exit-on-error --dbname=aistudy_rehearsal_p1_0107 "<private-0107-backup-archive>"
   ```
4. 在隔离库运行只读校验：
   - 核对 `schema_migrations` 0001–0107 连续完整（`max_version = '0107'`，`total_rows = 107`）；
   - 核对 `library_revisions_no_delete`、`library_revisions_no_update`、`learning_events_no_delete`、`learning_events_no_update` 四个保护触发器存在且 `tgenabled = 'O'`；
   - 逐表比对 `workspaces`、`users`、`courses`、`opening_sources`、`opening_turns`、`opening_learning_observations` 行数与现网备份时点一致；
   - 留存备份 URI、SHA-256、恢复耗时、备份执行者与恢复验收责任人记录。

### P2：隔离演练 + 第一段上线 — Batch 1（锁定 `0108` 精确制品，U 级）

1. **绑定 Batch 1 精确 Git revision / 签名构建制品**：
   - 因 `migrate.ts` 会一次执行当前制品内全部待应用迁移，Batch 1 **必须且只能使用 `packages/database/src/migrations/` 最高迁移为 `0108_opening_knowledge_confirmations.sql` 的已审精确 `TARGET_SHA_0108` 制品**。
2. **独立隔离库演练（`aistudy_rehearsal_p2_0108`）**：
   - 从 P1 `0107` 备份新建独立隔离库 `aistudy_rehearsal_p2_0108`，用 `TARGET_SHA_0108` 执行 `npm run db:migrate`，强校验 `schema_migrations` 的 `max_version = '0108'`（`max_migration_id = '0108_opening_knowledge_confirmations.sql'`，`total_rows = 108`）。
3. **正式部署 Batch 1 并核验**：
   - 获所有者 U 级批准后，按 [opening-release.md](opening-release.md) 受管流程部署 `TARGET_SHA_0108` 并执行 `npm run db:migrate`；
   - 只读强校验现网 `schema_migrations` 的 **`max_version = '0108'`** 且 `verification_state = 'verified'`、`opening_knowledge_confirmations` 表与索引存在；
   - 如启用兼容恢复锚点核验，按 [database-migrations.md §7](database-migrations.md#7-0108-确认协议的兼容恢复边界执行仍需另批) 运行 `confirmation-recovery-preflight` 保存只读资格报告；
   - 核验 `infra/deploy/hermes-health.mjs` 服务身份就绪与 `/api/opening/health` 四项 `up`。

### P3：独立隔离库演练 + 第二段上线 — Batch 2（锁定 `0113` 精确制品，U 级）

1. **绑定 Batch 2 精确 Git revision / 签名构建制品**：
   - Batch 2 **必须绑定 `packages/database/src/migrations/` 最高迁移精确停在 `0113_v3_bitemporal_misconception_memory.sql` 的已审精确 `TARGET_SHA_0113` 制品**（严禁使用含 `0114–0117` 的制品）。
2. **独立隔离库演练（`aistudy_rehearsal_p3_0113`）**：
   - 先对现网 `0108` 水位执行前置备份，并在**新建独立空隔离库 `aistudy_rehearsal_p3_0113`** 上 `pg_restore --exit-on-error`；
   - 使用 `TARGET_SHA_0113` 在 `aistudy_rehearsal_p3_0113` 执行 `npm run db:migrate`，强校验 `schema_migrations` 的 **`max_version = '0113'`**（`total_rows = 113`）；
   - **重点核验 `btree_gist`**：确认当前迁移角色可直接执行 `CREATE EXTENSION IF NOT EXISTS btree_gist`（若受管环境权限不足，须在正式窗口前由数据库管理员预装扩展并复跑只读预检确认 `btreeGist.installed = true`）；
   - **重点核验 `workspaces` 唯一约束**：确认 `v3_workspaces_id_owner_key` 在真实数据规模下零锁冲突建出；
   - **重点核验 `0109` 18 个触发器与写入延迟**：运行 [database-migrations.md §9.2](database-migrations.md#92-发布前只读核对-sqlrepeatable-read-read-only) 只读 SQL，确认 `opening_reserved_question_immutable`（1 个）、`opening_course_question_history_invalidate`（12 个）及另外 5 个触发器全部 `tgenabled = 'O'`，并在隔离环境实测常规块更新与回合写入延迟。
3. **正式执行 Batch 2 上线**：
   - 隔离演练通过并获所有者 U 级批准后，在维护窗口部署 `TARGET_SHA_0113` 并执行 `npm run db:migrate`；
   - 只读强校验现网 `schema_migrations` 的 **`max_version = '0113'`**，复跑 `node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json`（在 `5044b400` 校验树下确认 `maxWatermark = "0113_v3_bitemporal_misconception_memory.sql"`、`pendingTargetMigrations` 精确为 `0114–0117` 共 4 项），并核验 `hermes-health.mjs` 通过。

### P4：独立隔离库演练 + 第三段上线 — Batch 3（锁定封板 `5044b400` 制品，`0114`–`0117` 含 Super-Agent Runs，U 级）

1. **绑定 Batch 3 封板精确制品**：
   - 绑定 Wave S 封板 `feat/opening-release` @ **`5044b400`**（最高迁移精确为 `0117_opening_agent_runs.sql`）的已审签名构建制品。
2. **独立隔离库演练（`aistudy_rehearsal_p4_0117`）与 `0115` 破坏性清理前后全量对账**：
   - 先对现网 `0113` 水位执行前置备份，并在**新建独立空隔离库 `aistudy_rehearsal_p4_0117`** 上 `pg_restore --exit-on-error`；
   - **迁移前只读采集 `0115` 全部受影响基线计数**：
     ```sql
     BEGIN TRANSACTION READ ONLY;
     WITH excluded_sources AS (
       SELECT s.id, s.workspace_id, s.mime, s.upload_state
       FROM opening_sources s
       WHERE EXISTS (
         SELECT 1 FROM opening_privacy_exclusions e
         WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
       )
     ),
     withdrawable_chunks AS (
       SELECT c.id AS chunk_id, es.id AS source_id, es.workspace_id, es.upload_state, c.image_object_key
       FROM opening_source_chunks c
       JOIN excluded_sources es ON es.id = c.source_id
       WHERE es.mime = 'application/pdf'
          OR es.mime LIKE 'audio/%'
          OR es.mime LIKE 'video/%'
          OR (es.mime LIKE 'image/%' AND c.text <> '')
     )
     SELECT
       (SELECT count(*)::int FROM excluded_sources) AS excluded_sources_count,
       (SELECT count(*)::int FROM withdrawable_chunks) AS chunks_to_withdraw,
       (SELECT count(DISTINCT source_id)::int FROM withdrawable_chunks WHERE upload_state = 'uploaded') AS uploaded_sources_to_mark_failed,
       (SELECT count(DISTINCT (workspace_id, image_object_key))::int FROM withdrawable_chunks
         WHERE lower(image_object_key) ~ ('^opening/sources/' || source_id::text || '/v[0-9]+/frames/[0-9]+[.]png$')) AS keyframe_cleanup_receipts_expected,
       (SELECT count(*)::int FROM opening_source_visual_recognitions v JOIN excluded_sources es ON es.id = v.source_id) AS visual_recognitions_to_delete,
       (SELECT count(*)::int FROM opening_pdf_parse_segments p JOIN excluded_sources es ON es.id = p.source_id) AS pdf_segments_to_delete,
       (SELECT count(*)::int FROM opening_jobs j JOIN excluded_sources es
         ON j.workspace_id = es.workspace_id AND lower(j.payload->>'sourceId') = es.id::text
         WHERE j.kind = 'parse-media' AND j.payload->>'receiptKind' = 'transcribe-chunk') AS transcribe_chunk_jobs_to_delete,
       (SELECT count(*)::int FROM opening_source_embeddings emb JOIN excluded_sources es ON es.id = emb.source_id) AS embeddings_to_delete;
     ROLLBACK;
     ```
   - 在 `aistudy_rehearsal_p4_0117` 使用 `5044b400` 制品执行 `npm run db:migrate`，立即执行**迁移后只读对账与结构核验**：
     ```sql
     BEGIN TRANSACTION READ ONLY;
     WITH versions AS (
       SELECT substring(id FROM '^([0-9]{4})') AS version, id FROM schema_migrations
     )
     SELECT MAX(version) AS max_version, MAX(id) AS max_migration_id, count(*)::int AS total_rows FROM versions;

     SELECT
       (SELECT count(*)::int FROM opening_sources WHERE processing_policy = 'read_only') AS read_only_sources_after,
       (SELECT count(*)::int FROM opening_sources
         WHERE processing_policy = 'read_only' AND upload_state = 'uploaded'
           AND parse_state = 'failed' AND error->>'code' = 'PARSE_POLICY_CHANGED') AS failed_policy_changed_sources_after,
       (SELECT count(*)::int FROM opening_jobs
         WHERE kind = 'parse-media' AND payload->>'receiptKind' = 'keyframe-cleanup' AND state = 'succeeded') AS keyframe_cleanup_receipts_after,
       (SELECT count(*)::int FROM opening_source_chunks c JOIN opening_sources s ON s.id = c.source_id
         WHERE s.processing_policy = 'read_only'
           AND (s.mime = 'application/pdf' OR s.mime LIKE 'audio/%' OR s.mime LIKE 'video/%'
             OR (s.mime LIKE 'image/%' AND c.text <> ''))) AS remaining_untrusted_chunks,
       (SELECT count(*)::int FROM opening_source_visual_recognitions v JOIN opening_sources s ON s.id = v.source_id
         WHERE s.processing_policy = 'read_only') AS remaining_visual_recognitions,
       (SELECT count(*)::int FROM opening_pdf_parse_segments p JOIN opening_sources s ON s.id = p.source_id
         WHERE s.processing_policy = 'read_only') AS remaining_pdf_segments,
       (SELECT count(*)::int FROM opening_jobs j JOIN opening_sources s
         ON j.workspace_id = s.workspace_id AND lower(j.payload->>'sourceId') = s.id::text
         WHERE s.processing_policy = 'read_only' AND j.kind = 'parse-media' AND j.payload->>'receiptKind' = 'transcribe-chunk') AS remaining_transcribe_chunk_jobs,
       (SELECT count(*)::int FROM opening_source_embeddings e JOIN opening_sources s ON s.id = e.source_id
         WHERE s.processing_policy = 'read_only') AS remaining_embeddings;
     ROLLBACK;
     ```
     必须逐项确认：
     1. `max_version = '0117'`（`max_migration_id = '0117_opening_agent_runs.sql'`，`total_rows = 117`）；
     2. `remaining_untrusted_chunks`、`remaining_visual_recognitions`、`remaining_pdf_segments`、`remaining_transcribe_chunk_jobs`、`remaining_embeddings` **全部精确为 `0`**；
     3. 有撤回切片的 `uploaded` 隐私排除来源均已置为 `parse_state = 'failed'` 且 `error->>'code' = 'PARSE_POLICY_CHANGED'`（与迁移前 `uploaded_sources_to_mark_failed` 对齐），且 `keyframe_cleanup_receipts_after` 覆盖全部撤回关键帧回执，个人笔记与底层原始上传对象完好无损；
     4. `0114` 触发器切换完成（6 张高频编辑表旧 `opening_course_question_history_invalidate` 已移除，后 5 张表 `opening_capture_removed_question` 为 `tgenabled = 'O'`）；
     5. `0116` `opening_tutor_anomaly_escalations` 与 `0117` `agent_runs`、`opening_jobs`（`run_id`、`run_revision`、`opening_jobs_kind_check` 含 `'agent-step'`、`opening_jobs_agent_run_step_uidx`）全部就绪；
     6. 在隔离环境启动 `5044b400` Web + Worker，实测 Super-Agent Runs 创建、`agent-step` 队列消费、`steer` / `cancel` / `resume` 及旧回合兼容层正常。
3. **正式执行 Batch 3 上线与 `hermes-health.mjs` `"agent-step"` 队列就绪强校验**：
   - 获所有者 U 级批准后，在生产维护窗口先采集上述 `0115` 迁移前只读计数基线，部署封板 `5044b400` 精确制品并执行 `npm run db:migrate`；
   - 立即复跑上述 `0115` 迁移后只读对账 SQL 与 `max_version = '0117'` 强校验，确认 5 类派生残留计数全为 `0`、`PARSE_POLICY_CHANGED` 状态与 `keyframe-cleanup` 回执符合预期；
   - **强校验 `infra/deploy/hermes-health.mjs` 对 `"agent-step"` 队列就绪门禁**：
     ```bash
     node "<release-root>/infra/deploy/hermes-health.mjs" "<private-env-config>" "<release-root>" 1
     ```
     确认退出码为 `0`——`verifyWorkerReadiness` 校验活跃 Worker 就绪凭据（`.tmp/worker-<role>-ready.json`，15 秒有效窗内、匹配 `release` 与 `pid`）中 `queueKinds` 已包含 **`"agent-step"`**（适用于 `all` / `learning` / `teaching` 角色）；
   - 运行只读预检与全局就绪探针确认全绿：
     ```bash
     DATABASE_URL="<from-private-secret-store>" \
       node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json
     npx tsx scripts/opening-readiness.mjs
     ```
     确认 `maxWatermark = "0117_opening_agent_runs.sql"`、`pendingTargetMigrations = []`、`ready = true`。

### P5：白名单灰度开开关与所有者浏览器验收清单（U 级生产配置 + 所有者验收）

1. **分批灰度开关策略（每次修改生产环境配置均属 U 级）**：
   - **注册与人群边界（D17）**：R0–R1 限定 **18+ 成人自主学习者**（注册页明示成人确认、不采精确生日 DOB）；在白名单内测阶段保持受控准入；
   - **模型与额度护栏（D2 / D15）**：在私有环境核实视觉、语音转写、异家族盲解模型密钥与 `OPENING_MODEL_DAILY_CAP_CENTS > 0`、`ALERT_WEBHOOK_URL` 已配置；
   - **特性开关分步放行**：先仅对所有者及首批发证测试账号开启 `studySessionV2` 与 `OPENING_CHAT_SENSEWEAVE_BETA_USERS` 白名单；保持 `OPENING_ADAPTIVE_PLANNING=false` 直至前序交互与预算账单稳定后再单独评估开启；每次放行观察至少 24 小时错误率、队列延迟与单账号成本。
2. **所有者浏览器验收清单（Agent 严禁代跑本地浏览器验收或伪造通过结论）**：
   - [ ] **三平等入口与 Super-Agent First 画布（D13 / D18）**：登录后核对顶栏/侧栏固定三入口与精确版本号；`/opening/today` 仅展示今日状态简报、待确认提案与最多 3 张高杠杆行动卡；`/opening/agent` 支持自由探索、拍题/录音/资料直问、情境意图胶囊与按需工坊；`/opening/library` 首屏直达笔记与知识资产沉淀；验证中英文界面切换。
   - [ ] **旗舰切口一：高数 / 408 理工硬课闭环（D8 / D17）**：上传含 LaTeX 公式教材 PDF 建课并设用途（`0110`）→ 核对公式渲染与答案封存 → 同名知识点确认（`0108`）→ 课内练习验证渐进提示阶梯、无剧透框选追问、手写照片盲转写确认门、确定性判分 vs 未校准 AI 反馈标识（D7）、自核 `reference_checked` 续练（D11）、空转二阶段微探针（`0116`）及 `/opening/courses/cartridges` 中 408 卡带工作台。
   - [ ] **旗舰切口二：IELTS 写作口语闭环（D17）**：进入 `ielts-writing-speaking-v1` 工作台完成双栏写作量规批注、多稿单句润色采纳（受保护答案块脱敏）、网页麦克风录音上传转写与讲回竞技场口语复述。
   - [ ] **Super-Agent Runs 持久化编排（Wave S / `0117`）**：在 `/opening/agent` 触发多步任务，刷新浏览器后验证运行进度不丢失，实测中途 `steer` 转向、`cancel` 取消与异常 `resume` 恢复，确认 AI 提案未经确认绝不改写个人排程。
   - [ ] **隐私三档策略与数据可携带**：访问 `/try` 完成 90 秒排错挑战并登录续接双时态错因记忆与手工纠偏（`0113`）；生成易错点分享海报；将一份测试资料切为 `read_only`（`0115`）验证不再进入 AI 检索；执行笔记 Markdown 导出确认封存答案不外泄。

---

## 4. 中途故障处置与跨批次保留式回退规范

1. **迁移中途单文件失败**：
   - `packages/database/src/migrate.ts` 在单连接 advisory lock 下**按文件逐个事务提交**；若第 $k$ 个迁移报错，第 $k$ 个文件自动 `ROLLBACK`，但 `< k` 的已提交迁移及其 `schema_migrations` 记录仍然有效保留。
   - 处置步骤：保持 Web / Worker 停写，立即运行 `node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json` 保存精确水位快照至私有记录，定位根因后通过前向修复或环境权限修正（如补齐 `btree_gist`）继续推进；**严禁手工删除已成功登记的 `schema_migrations` 行或已创建的表/列**。
2. **已落库批次后的应用异常与回退（`0108`–`0117` 通用）**：
   - 旧版制品自带的 canonical runner 遇到更高水位的 `schema_migrations` 会以 `MIGRATION_UNKNOWN_HISTORY` 阻断启动，**应用回滚绝不等于数据库回滚**。
   - 标准止血顺序：
     1. **先停写并隔离新队列消费**：通过开关或入口封禁停止异常功能写入；若已升至 `0117`，必须先停止 `agent_runs` 创建/steer 入口并停止 Worker 拉取 `agent-step` 作业，排空在途事务并保留 `agent_runs`、`opening_jobs` 新增列与扩展后的 `opening_jobs_kind_check`；若已升至 `0114`/`0115`，保留 `opening_capture_removed_question` 触发器、`processing_policy` 列、`PARSE_POLICY_CHANGED` 状态及 `keyframe-cleanup` 回执，严禁静默回升来源策略档位；
     2. **优先前向修复（Forward-Fix）**：提交最小 H 类修复 PR（保持 `0117` 迁移上限不变，严格 0 新迁移），经双审与精确 CI 后前向更新；
     3. **受控兼容回退（仅在前向修复不可行时）**：构建独立的 H 类兼容回退候选——必须**完整携带原样 `0001`–当前现网最大水位迁移 SQL 及精确 SHA-256**，使 canonical runner 校验通过，同时在业务层安全关闭新表 writer 并对齐对应版本 Worker 队列集——经双审、精确 CI 与所有者 U 级逐次批准后部署。
   - 若确需灾难级数据库时间点恢复（会导致备份后新增学习记录丢失），必须先在新建空隔离库完成恢复核验，并就数据损失窗口取得所有者单独 U 级书面批准后按切换方案执行。
