# `0108 → 0117` 三段式上线、隔离恢复演练与灰度验收手册（Runbook）

> **定位与权限边界：** 本文是将原 `0108–0113` 两段演练方案升级至覆盖 **`0108–0117` 全量 10 个数据库迁移**的三段式 U 级上线操作手册。本文仅定义待执行流程与判停门禁，**不构成备份、恢复演练、数据库迁移或生产部署已执行的证据，亦不授予任何合并、部署、迁移执行、生产配置修改或真实数据操作权限**。
>
> **关联文档：** [数据库迁移操作手册](database-migrations.md) · [Opening 发布运维](opening-release.md) · [多工具开发分工](agent-workflow.md) · [架构开发计划](../roadmap/ARCHITECTURE_PLAN.md) · [决策登记](../decisions/DECISIONS.md)。
>
> **公开信息脱敏红线：** 本文件及公开仓库严禁写入本机绝对路径、服务器主机名、公私网 IP、私网拓扑、真实账号或运维现场快照；所有现场只读核实报告、备份摘要、数据库 fingerprint 与恢复日志一律保存在受限私有运维台账中。

---

## 1. 上线前置硬门禁（任一未满足立即判停）

在申请进入 P0 之后任何变更操作前，唯一 PM 与集成者必须逐项确认以下前置条件已齐备：

1. **逐段 U 级明确批准（D1）**：P1 备份与空隔离库演练、P2 Batch 1（`≤0108`）、P3 隔离演练与 Batch 2（`0109–0113`）、P4 隔离演练与 Batch 3（`0114–0117`）、P5 生产开关变更，每一步均须由项目所有者针对**精确目标环境、精确 `TARGET_SHA`、签名构建运行号（`ARTIFACT_RUN_ID`）与当次操作**逐次明确批准。
2. **审查闭环与 L 类 Opus 后补审前置条件**：
   - 所有纳入候选发布 SHA 的 H 类 PR 均须具备跨家族双盲批准（指定 `Claude Opus 5.5 high` + 独立 GPT）与精确 `headRefOid` 必选远端 CI 全绿；
   - **L 类后补审硬阻断**：随集成批次进入主干的 L 类 PR **`#448`、`#477`、`#499`** 在指定 `Claude Opus 5.5 high` 后补审队列全部完成并确认无阻断项前，**不得据此启动生产部署**。
3. **Wave S 收口与 `0118+` 冻结红线（D16）**：Wave S 收口 PR（`#555`、`#556`）合入并验证后，严禁夹带任何非必需新功能或 `0118+` 数据库迁移；若只读预检工具检出 `UNEXPECTED_POST_0117_MIGRATIONS` 立即阻断。
4. **不可逾越的数据保全红线**：
   - **严禁 `DROP TABLE`、`DROP COLUMN`、手工删除受管触发器或索引**；
   - **严禁手工 `DELETE` / `UPDATE` 修改 `schema_migrations` 行、`checksum` 或 `verification_state`**；
   - **严禁编写未审 down migration 或将 `pg_restore` 直接覆盖到含真实学习记录的目标数据库**。

---

## 2. 三段迁移批次与静态风险矩阵（`0108`–`0117`）

唯一预检入口：`scripts/migration-preflight-0108-0117.mjs`（零新增依赖，只读安全）。

| 上线批次 | 阶段 | 迁移文件 | SHA-256 前缀 | 关键 DDL / 数据行为与上线风险点 |
|---|---|---|---|---|
| **`batch-1-0108`** | P2 | `0108_opening_knowledge_confirmations.sql` | `c0cbf85e3d4036f0` | 新建 `opening_knowledge_confirmations` 及 `UNIQUE (workspace_id, course_id, graph_version_after)`；纯增量建表，但旧 runner 不认识 `0108` 会报 `MIGRATION_UNKNOWN_HISTORY` |
| **`batch-2-0109-0113`** | P3 | `0109_opening_course_reserved_questions.sql` | `754e21dd24e1964f` | 新建保留题与曝光覆盖 3 张表、6 处 `UNIQUE`；挂载 **18 个触发器**（含 `workspaces` genesis 触发器与 12 张历史表上的 `opening_course_question_history_invalidate`），须重点实测写入延迟 |
| **`batch-2-0109-0113`** | P3 | `0110_opening_course_source_purpose.sql` | `1f43f4851eb5fa3f` | `ALTER TABLE course_asset_memberships` 新增可空列 `purpose` 与受控枚举检查约束；历史行保持 `NULL` |
| **`batch-2-0109-0113`** | P3 | `0111_opening_explicit_regrade_requests.sql` | `adee5ee09ca82985` | 新建 `opening_explicit_regrade_requests`、2 处 `UNIQUE` 及部分唯一索引 `opening_explicit_regrade_single_successor` |
| **`batch-2-0109-0113`** | P3 | `0112_opening_text_capture_intent.sql` | `44ca00869ea12ba0` | `ALTER TABLE opening_sources` 新增可空列 `text_capture_intent jsonb` |
| **`batch-2-0109-0113`** | P3 | `0113_v3_bitemporal_misconception_memory.sql` | `2c2a7854bcd3bf92` | **`CREATE EXTENSION IF NOT EXISTS btree_gist`**；**`ALTER TABLE workspaces ADD CONSTRAINT v3_workspaces_id_owner_key UNIQUE (id, owner_user_id)`**；新建双时态错因边等 3 张表、GiST 排他约束与 4 个触发器 |
| **`batch-3-0114-0117`** | P4 | `0114_opening_course_reserved_exposure_forward.sql` | `8bf3bc6e1fd345fe` | `DROP TRIGGER` 移除 6 张高频编辑表上的粗粒度失效触发器，改挂 5 个细粒度 `opening_capture_removed_question` 触发器；`opening_course_reserved_questions` 新增 2 个可空列（文件无内联回滚注释，按第 4 节执行） |
| **`batch-3-0114-0117`** | P4 | `0115_opening_source_processing_policy.sql` | `ff910c2f66f7fc07` | `ALTER TABLE` 扩展 `opening_sources`（三档策略默认 `'regional_cloud'`）、`opening_privacy_exclusions`、`opening_source_chunks`；含顶层 `UPDATE`/`DELETE` 对既有隐私排除来源降为 `'read_only'` 并清理无溯源派生切片（文件无内联回滚注释，执行前须核对受影响来源数） |
| **`batch-3-0114-0117`** | P4 | `0116_opening_tutor_anomaly_escalations.sql` | `8dba2b8069b3e256` | 新建 `opening_tutor_anomaly_escalations`（引用 `workspaces(id, owner_user_id)`）及活跃目标部分唯一索引 |
| **`batch-3-0114-0117`** | P4 | `0117_opening_agent_runs.sql` | `6460382e32605ec4` | 新建 Super-Agent 持久化表 `agent_runs`；`ALTER TABLE opening_jobs` 新增 `run_id`/`run_revision`、更新 `opening_jobs_kind_check` 支持 `'agent-step'` 并建部分唯一索引 |

---

## 3. 分阶段标准演练与上线流程（P0 → P5）

### P0：现网只读核实与离线/在线预检（U 级）

1. **候选制品离线审计**（无需数据库连接）：
   ```bash
   node scripts/migration-preflight-0108-0117.mjs --offline
   node scripts/migration-preflight-0108-0117.mjs --offline --json
   ```
   确认退出码为 `0`、`foundCount = 10`、`contiguous = true`、`unexpectedPost0117Migrations = []`，且各文件 SHA-256 与上表完全一致。
2. **现网只读在线核实**（获所有者批准后，由受控运维终端通过环境变量传入只读或受控凭据，**严禁在命令行参数明文拼写密码或将连接串写入日志**）：
   ```bash
   DATABASE_URL="<from-private-secret-store>" \
     node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json
   ```
   脚本在 `BEGIN TRANSACTION READ ONLY` ... `ROLLBACK` 只读事务内完成核验并自动脱敏输出。必须同时满足：
   - `online.readOnlyTransactionConfirmed = true`；
   - `online.registry.maxWatermark = "0107_opening_dataset_consent.sql"`（若现网水位低于 `0107`、存在未知历史或 `verified` checksum 漂移，立即阻断）；
   - `online.btreeGist.available = true`（若为 `false`，在 P3 前须先为数据库实例安装 `postgresql-contrib` / 启用 `btree_gist` 扩展可用性）；
   - `online.workspaces` 中 `duplicateIdOwnerGroups = 0`、`duplicateOwnerGroups = 0`、`nullKeyRows = 0`、`orphanOwnerRows = 0`，且在 `0113` 待执行时 `v3ConstraintExists = false`；
   - 记录当前线上运行版本标识、核心表行数基线与 Worker 队列空闲状态至私有运维台账。

### P1：`0107` 基线备份与新建空隔离库 `pg_restore` 演练（U 级）

1. 按批准的维护窗口停止写入型 Web / Worker 实例，确认无活跃客户端事务与未决两阶段事务（参考 `packages/database/src/migrate.ts` 中 `inspectMigrationQuiescence` 口径）。
2. 对 `0107` 现网数据库执行 custom-format 备份并生成 SHA-256 校验文件（详细命令见 [database-migrations.md §2](database-migrations.md#2-备份与数据库指纹)）。
3. **在新建的空隔离数据库执行恢复演练**（严禁指向生产库）：
   ```bash
   createdb aistudy_rehearsal_0107_to_0117
   pg_restore --exit-on-error --dbname=aistudy_rehearsal_0107_to_0117 "<private-backup-archive>"
   ```
4. 在隔离库运行只读校验：
   - 核对 `schema_migrations` 0001–0107 连续完整；
   - 核对 `library_revisions_no_delete`、`library_revisions_no_update`、`learning_events_no_delete`、`learning_events_no_update` 四个保护触发器存在且 `tgenabled = 'O'`；
   - 逐表比对 `workspaces`、`users`、`courses`、`opening_sources`、`opening_turns`、`opening_learning_observations` 行数与现网备份时点一致；
   - 留存备份 URI、SHA-256、恢复耗时、备份执行者与恢复验收责任人记录后，保留该隔离副本供 P3/P4 迁移预演使用。

### P2：第一段上线 — Batch 1（`≤0108` 精确制品，U 级）

1. 核验 Batch 1 目标精确制品 `TARGET_SHA`（迁移目录仅到 `0108_opening_knowledge_confirmations.sql`）已通过双审与精确 CI 签名验证。
2. 按 [opening-release.md](opening-release.md) 受管流程部署 Batch 1 制品并执行 `npm run db:migrate`。
3. 迁移后只读核验：
   - `schema_migrations` 已登记 `0108_opening_knowledge_confirmations.sql` 且 `verification_state = 'verified'`；
   - `opening_knowledge_confirmations` 表与 `opening_knowledge_confirmations_node_idx` 索引已就绪；
   - 如启用兼容恢复锚点核验，按 [database-migrations.md §7](database-migrations.md#7-0108-确认协议的兼容恢复边界执行仍需另批) 运行 `confirmation-recovery-preflight` 保存只读资格报告；
   - 验证 `/api/opening/health` 四项 `up`、Worker 正常消费且错误率为 0。

### P3：隔离副本演练 + 第二段上线 — Batch 2（`0109`–`0113`，U 级）

1. **先在 P1 建立的隔离副本（推进至 `0108` 后）完整演练 `0109`–`0113`**：
   - 执行 `npm run db:migrate` 推进至 `0113_v3_bitemporal_misconception_memory.sql`，记录单文件执行耗时；
   - **重点核验 `btree_gist`**：确认当前迁移角色可直接执行 `CREATE EXTENSION IF NOT EXISTS btree_gist`（若受管环境报权限不足，须在正式窗口前由数据库管理员在目标库预装 `CREATE EXTENSION IF NOT EXISTS btree_gist;`，再复跑 `--env-var DATABASE_URL` 确认 `btreeGist.installed = true`）；
   - **重点核验 `workspaces` 唯一约束**：确认 `v3_workspaces_id_owner_key` 在真实数据规模下瞬时建出且零锁等待冲突；
   - **重点核验 `0109` 18 个触发器与写入延迟**：运行 [database-migrations.md §9.2](database-migrations.md#92-发布前只读核对-sqlrepeatable-read-read-only) 只读 SQL，确认 `opening_reserved_question_immutable`（1 个）、`opening_course_question_history_invalidate`（12 个）及另外 5 个 scope/immutable/guard/genesis 触发器全部 `tgenabled = 'O'`，并在隔离环境压测常规块更新与回合写入延迟在可接受阈值内。
2. **正式执行 Batch 2 上线**：
   - 隔离演练通过并获所有者 U 级批准后，在维护窗口完成 `0108` 水位增量前备份；
   - 部署截至 `0113` 的已审精确制品并执行 `npm run db:migrate`；
   - 复跑 `node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json`，确认 `maxWatermark = "0113_v3_bitemporal_misconception_memory.sql"`、`pendingTargetMigrations` 仅余 `0114`–`0117`。

### P4：隔离副本演练 + 第三段上线 — Batch 3（`0114`–`0117` 含 Super-Agent Runs，U 级）

1. **先在已达 `0113` 的隔离副本演练 `0114`–`0117`**：
   - 预估 `0115` 影响范围（只读统计）：
     ```sql
     BEGIN TRANSACTION READ ONLY;
     SELECT count(*)::int AS privacy_excluded_sources
     FROM opening_sources s
     WHERE EXISTS (
       SELECT 1 FROM opening_privacy_exclusions e
       WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
     );
     ROLLBACK;
     ```
     确认隐私排除来源降为 `'read_only'` 并撤回无溯源派生切片符合预期，原始文件与个人笔记不受影响；
   - 在隔离副本执行 `npm run db:migrate` 推进至 `0117_opening_agent_runs.sql`；
   - 核验 `0114` 触发器切换：`library_revisions`、`library_blocks`、`cards`、`opening_teaching_activities`、`opening_learning_observations`、`opening_turns` 上旧 `opening_course_question_history_invalidate` 已移除，后 5 张表已挂接 `opening_capture_removed_question`（`tgenabled = 'O'`）；
   - 核验 `0116` `opening_tutor_anomaly_escalations` 与 `0117` `agent_runs`、`opening_jobs`（`run_id`、`run_revision`、`opening_jobs_kind_check` 含 `'agent-step'`、`opening_jobs_agent_run_step_uidx`）全部就绪；
   - 在隔离环境启动对应候选 Web + Worker，验证 Super-Agent Runs 创建、步骤派发（`agent-step`）、中途 `steer`、`cancel`、`resume` 及旧回合兼容层正常。
2. **正式执行 Batch 3 上线**：
   - Wave S 收口 PR（`#555`、`#556`）合入并通过双审与精确 CI 后，获所有者 U 级批准；
   - 完成 `0113` 水位前置备份，部署最终 `0117` 精确制品并执行 `npm run db:migrate`；
   - 运行只读预检与就绪探针确认全绿：
     ```bash
     DATABASE_URL="<from-private-secret-store>" \
       node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL --json
     npx tsx scripts/opening-readiness.mjs
     ```
   - 确认 `maxWatermark = "0117_opening_agent_runs.sql"`、`pendingTargetMigrations = []`、`ready = true`。

### P5：白名单灰度开开关与所有者浏览器验收清单（U 级生产配置 + 所有者验收）

1. **分批灰度开关策略（每次修改生产环境配置均属 U 级）**：
   - **注册与人群边界（D17）**：R0–R1 限定 **18+ 成人自主学习者**（注册页明示成人确认、不采精确生日 DOB）；在白名单内测阶段保持受控准入；
   - **模型与额度护栏（D2 / D15）**：在私有环境核实视觉、语音转写、异家族盲解模型密钥与 `OPENING_MODEL_DAILY_CAP_CENTS > 0`、`ALERT_WEBHOOK_URL` 已配置；
   - **特性开关分步放行**：先仅对所有者及首批发证测试账号开启 `studySessionV2` 与 `OPENING_CHAT_SENSEWEAVE_BETA_USERS` 白名单；保持 `OPENING_ADAPTIVE_PLANNING=false` 直至前序交互与预算账单稳定后再单独评估开启；每次放行观察至少 24 小时错误率、队列延迟与单账号成本。
2. **所有者浏览器验收清单（Agent 严禁代跑本地浏览器验收或伪造通过结论）**：
   - [ ] **三平等入口与 Super-Agent First 画布（D13 / D18）**：登录后核对顶栏/侧栏固定三入口与精确版本号；`/opening/today` 仅展示今日状态简报、待确认提案与最多 3 张高杠杆行动卡；`/opening/agent` 支持自由探索、拍题/录音/资料直问与情境意图胶囊；`/opening/library` 首屏直达笔记与知识资产沉淀；验证中英文界面切换。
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
     1. **先停写并隔离新队列消费**：通过开关或入口封禁停止异常功能写入；若已升至 `0117`，必须先停止 `agent_runs` 创建/steer 入口并停止 Worker 拉取 `agent-step` 作业，排空在途事务并保留 `agent_runs`、`opening_jobs` 新增列与扩展后的 `opening_jobs_kind_check`；若已升至 `0114`/`0115`，保留 `opening_capture_removed_question` 触发器、`processing_policy` 列及已执行的 `read_only` 隐私收敛状态，严禁静默回升来源策略档位；
     2. **优先前向修复（Forward-Fix）**：提交最小 H 类修复 PR（保持 `0117` 迁移上限不变，严格 0 新迁移），经双审与精确 CI 后前向更新；
     3. **受控兼容回退（仅在前向修复不可行时）**：构建独立的 H 类兼容回退候选——必须**完整携带原样 `0001`–当前现网最大水位迁移 SQL 及精确 SHA-256**，使 canonical runner 校验通过，同时在业务层安全关闭新表 writer——经双审、精确 CI 与所有者 U 级逐次批准后部署。
   - 若确需灾难级数据库时间点恢复（会导致备份后新增学习记录丢失），必须先在新建空隔离库完成恢复核验，并就数据损失窗口取得所有者单独 U 级书面批准后按切换方案执行。
