# 数据库迁移操作手册

本文覆盖身份迁移 Gate 0.1 和 migration registry Gate 0.2 的数据保全流程。生产迁移唯一入口是 `npm run db:migrate`，它只调用 `packages/database/src/migrate.ts` 的 canonical runner。

## 1. 发布前阻断条件

出现以下任一情况时停止升级：

- 没有升级前备份，或未在隔离数据库验证备份可恢复；
- preflight 返回 `IDENTITY_ORPHAN_WORKSPACES`，但没有经审批的 owner 映射；
- 已记录 legacy-unverified `0003_identity.sql`、`0004_identity_repair.sql` 尚未执行、且没有 fingerprint 一致的 operator attestation；
- `library_revisions_no_delete` 或 `library_revisions_no_update` trigger 缺失；
- `learning_events_no_delete` 或 `learning_events_no_update` trigger 缺失（`0012` 拒绝 UPDATE，`0014_learning_event_delete_guard.sql` 拒绝普通 DELETE；不要给应用角色加 session-variable 旁路）；
- registry 出现未知 ID、非法/重复/跳号 migration version、未知 verification state，或 verified checksum 漂移。

不要修改已发布的 migration SQL，不要删除 orphan workspace，不要创建伪造 user 接管数据。历史迁移 ID 包含下划线（例如 `0004_identity_repair.sql`），不可重命名；新旧 ID 均须遵循 `^([0-9]{4})_[a-z0-9_-]+\.sql$`、版本从 `0001` 连续递增且唯一。

## 2. 备份与数据库指纹

1. 停止会写入数据库的 Web/Worker 实例或进入维护窗口。
2. 使用受控凭据执行 PostgreSQL custom-format 备份：

```bash
pg_dump --format=custom --file=/secure/backups/aistudy-pre-identity.dump "$DATABASE_URL"
sha256sum /secure/backups/aistudy-pre-identity.dump \
  > /secure/backups/aistudy-pre-identity.dump.sha256
```

3. 在隔离数据库恢复并运行应用只读 smoke test：

```bash
createdb aistudy_restore_rehearsal
pg_restore --exit-on-error \
  --dbname=aistudy_restore_rehearsal \
  /secure/backups/aistudy-pre-identity.dump
```

4. 在私有运维记录中保存备份位置、SHA-256、操作者、备份开始/完成时间（含时区）、目标数据库身份、数据库 fingerprint 以及恢复演练结果。将备份绑定到精确应用/runner SHA、已登记迁移 ID/checksum 和预期恢复时间点；核对备份文件完整性，并在新建空隔离数据库恢复后核对 registry、关键行数、约束/trigger 和只读应用结果。`identity_owner_mappings.database_fingerprint` 和 legacy `0003` attestation 都必须等于 canonical runner 为目标数据库和当前 schema 生成的值。
5. 由 PM 明确备份执行者、恢复执行者和完整性验收责任人，记录原授权、恢复可接受的数据损失窗口及停机窗口。迁移后的新增学习记录不在迁移前备份内，恢复旧备份不能被描述成无损回退。备份、恢复演练、真实恢复与切换分别按其操作边界取得授权；本文不授予执行权。

以上是待执行流程，不是备份或演练已完成的证据。恢复目标必须是新建空隔离数据库；不要将示例改为对真实学习数据库执行覆盖式 `pg_restore`。真实恢复需另行评估并获用户明确批准，包含迁移后新增数据的保全/核对方案和验收后切换方案。不要在公开仓库保存真实数据库身份、凭据、attestation、备份文件或原始恢复日志。

## 3. 运行 Preflight 与 Canonical Runner

运行唯一 production command：

```bash
DATABASE_URL="$DATABASE_URL" npm run db:migrate
```

runner 以 numeric version 读取 migration，取得 PostgreSQL session-level advisory lock 后才 bootstrap registry、验证已记录历史、逐文件事务执行并写 registry。新执行的 migration 记录 SHA-256 和 `verified`；既有 registry 行保留为 `legacy-unverified`，不会倒推或声称其 checksum 已验证。

存在 orphan 时 runner 抛出 `IDENTITY_ORPHAN_WORKSPACES`，并为每个 workspace 返回 ID、当前 owner ID、document/block/revision/relation/property/course/membership 数量。报告不包含标题、正文、revision blocks 或密码，应存入受限运维记录。

## 4. 处置 Owner 映射

仅在身份来源经过人工核对且目标 `users.id` 已存在时写入映射。`original_owner_user_id` 是迁移前 workspace owner，`owner_user_id` 是经验证的替代 owner：

```sql
INSERT INTO identity_owner_mappings (
  workspace_id,
  original_owner_user_id,
  owner_user_id,
  operator,
  source,
  database_fingerprint,
  backup_evidence
) VALUES (
  '<orphan-workspace-uuid>',
  '<missing-legacy-owner-uuid>',
  '<verified-user-uuid>',
  '<operator identity>',
  '<approved ownership source>',
  '<database fingerprint>',
  '<verified backup evidence path and checksum>'
);
```

runner 仅在 workspace 仍由 `original_owner_user_id` 持有、该原 owner 不存在、目标 user 存在、fingerprint 匹配且映射未应用时修改 owner。任何未映射 orphan 均会 fail closed。

## 5. Attest 已记录旧 0003

若 registry 已记录 `0003_identity.sql` 为 `legacy-unverified` 而 `0004_identity_repair.sql` 仍待执行，生成并受控保存一个 JSON 文件，内容必须包含当前 database fingerprint、按字典序的 observed registry IDs、操作人、非空 preflight 摘要和备份证据：

```json
{
  "databaseFingerprint": "<canonical fingerprint>",
  "observedMigrationIds": ["0001_library.sql", "0002_courses.sql", "0003_identity.sql"],
  "operator": "<approved migration operator>",
  "preflightSummary": "<reviewed orphan/owner report summary>",
  "backupEvidence": "<backup URI and SHA-256>"
}
```

将文件放在受限路径，以环境变量传入，不要提交：

```bash
DATABASE_URL="$DATABASE_URL" \
MIGRATION_LEGACY_0003_ATTESTATION_FILE=/secure/migrations/legacy-0003-attestation.json \
npm run db:migrate
```

runner 将 attestation 持久化在同一 schema 的 `migration_attestations`，并再次比较当前 fingerprint、完整 observed IDs、操作人和两个非空证据字段。缺失、格式不合法、过期或错库 attestation 一律返回 `MIGRATION_LEGACY_0003_ATTESTATION_REQUIRED`；attestation 通过后仍必须通过 orphan preflight 才会执行 `0004`。

## 6. 迁移后验证

确认 registry 和 owner 完整性：

```sql
SELECT id, checksum, verification_state, recorded_at
FROM schema_migrations
ORDER BY id;

SELECT w.id, w.owner_user_id
FROM workspaces w
LEFT JOIN users u ON u.id = w.owner_user_id
WHERE u.id IS NULL;
```

第二个查询必须返回零行。确认 revision triggers 已启用：

```sql
SELECT tgname, tgenabled
FROM pg_trigger
WHERE tgrelid = 'library_revisions'::regclass
  AND tgname IN (
    'library_revisions_no_delete',
    'library_revisions_no_update'
  )
ORDER BY tgname;
```

两行的 `tgenabled` 都必须为 `O`。确认 learning event 追加写保护：

```sql
SELECT tgname, tgenabled
FROM pg_trigger
WHERE tgrelid = 'learning_events'::regclass
  AND tgname IN (
    'learning_events_no_delete',
    'learning_events_no_update'
  )
ORDER BY tgname;
```

两行的 `tgenabled` 都必须为 `O`。对升级前记录的 workspace、document、block、revision、relation、property、course 和 membership 行数逐项比较，任何减少都阻断发布。

## 7. 0108 确认协议的兼容恢复边界（执行仍需另批）

0108 是增量建表，但这**不意味着任意旧应用可以安全回退**。旧 runner 不认识
`0108_opening_knowledge_confirmations.sql`，仍必须报 `MIGRATION_UNKNOWN_HISTORY`；旧 writer
不会完整撤回确认，不能恢复写入。禁止 `allowUnknown`、down DDL、删表、删除或伪造
ledger/checksum/attestation，也不通过修改 `OLD_TARGET` 或 transition 绕过受管流程。

本次新增的是 **reader/writer 兼容锚点和只读资格报告**，不是历史制品的通用豁免：

- canonical owner 仍是 `packages/database/src/migrate.ts`，不存在独立 migration-registry。
- 仅认识真实、连续的 0001..0108：逐行要求原始 `verified` checksum；107 尚未升级、
  unknown 0109、legacy-unverified、checksum 漂移、缺失确认表/约束/索引都拒绝。
  preflight 不 bootstrap registry、不补写 checksum、不自动执行 0108。
- 候选须带完整相同 migration inventory；其 runner、knowledge repository、受管 DB helper
  的实际内容必须等于执行 preflight 的可信锚点，且匹配独立审查发布清单里的内容摘要。
  这不是任意输入字符串的能力声明，也不接受候选自行上报“兼容”。此 profile 仅针对
  未修改的 source release；编译包、其它依赖和整个制品的供应链真实性仍由精确 SHA 的
  发布清单、审查和 CI 保证。source digest 不是签名、部署授权或可恢复性证明，报告不替代
  这些门禁；实际恢复对象必须是精确已审兼容制品。当前没有自动批准的历史恢复目标。
- 新 writer 在图的节点/边内容或完整 source version 集合变化后撤回确认；相同内容的
  worker status 重分类才可保留。手动撤销、删除节点和 source maintenance 都删除 receipt，
  即使节点已是 needs_check 也删除；变回旧图/旧源不能复活旧确认。
  confirm/replace/maintenance 按 workspace → graph 顺序串行；maintenance 即使 status 未变也
  推进 graph version 的 CAS 栅栏，使维护前提交的确认/替换冲突。含 needs_check 的图
  不走旧 CAS 的 soft replay（即使内容看起来相同），避免把维护误认成重放；非空且无待核对
  项的精确同内容重放仍保留。失败事务不得留下半次确认。

在已获得单独的操作授权、独立核准兼容锚点和候选精确 SHA 后，可由受管操作人员运行：

```bash
node <trusted-anchor>/infra/deploy/hermes-db.mjs confirmation-recovery-preflight \
  <private-config-file> <candidate-source-release> <reviewed-content-digest>
```

内容摘要的算法是 SHA-256，按以下顺序串联每个相对路径、NUL、原始文件字节、NUL：
`packages/database/src/migrate.ts`、`packages/database/src/repositories/opening-knowledge.ts`、
`infra/deploy/hermes-db.mjs`。摘要须从独立审查过的版本生成和保存，不从不可信候选取值。
JSON 报告只含 profile、ledgerThrough、migrationChecksum、artifactContentDigest、writerProtocol、
readOnly 和 automaticRecovery，不含数据库地址、账号或学习资料。helper 用可信锚点的
runner 执行，只读 repeatable-read 事务核对数据库，不执行候选代码。

**报告是时点观测，不是恢复许可证或数据库 attestation。** 写入应保持停止；任何目标、
ledger、schema 或制品变化后报告失效，必须重新核对。现有 deploy/release 脚本没有接入
这一动作；它不会迁移、切指针、改 transition、恢复服务或恢复 writer。若受管流程只能回到
能力不足的旧目标，结论就是不可恢复，保持停写并提交 forward-fix/新兼容 reader-writer
锚点方案，不能偷偷更换恢复目标。迁移执行、含迁移部署、真正恢复演练及新发布顺序均另批。

## 通用失败恢复（身份与保护触发器）

- preflight、attestation 或 `0004` 失败：保持服务停止，保存错误与数据库状态；修正经审批的受控映射或 attestation 后重试。若需恢复，先按第 2 节在新建空隔离数据库验证已授权备份，再另行批准真实恢复与切换，不直接覆盖当前学习数据。
- 已记录旧版 `0003` 且数据已被删除：`0004_identity_repair.sql` 无法恢复数据。必须从已验证备份恢复到隔离环境，确认完整性后执行正式恢复；无备份时阻断发布并进入人工数据重建流程。
- trigger 验证失败：立即停止写入；按第 2 节另行批准恢复，或经审批在受控事务中修复 trigger 后重新验证；不要在保护关闭时开放应用流量。

## 8. 0108 跨版本兼容与回退（操作方案，尚未执行）

### 8.1 源码依据与授权顺序

本节只读核对主线 `be641ce61c15c3a85a4e5ce7ea613c53321bc79f` 的
`packages/database/src/migrate.ts`、`scripts/db-migrate.ts`、
`packages/database/src/repositories/opening-knowledge.ts`，以及
[#230](https://github.com/Xhhemoing/study-assistant-opening/pull/230) 冻结提交
`8ab660eefb3c7c5edcc32cf8df7847a5086cd21d` 同路径源码和
`packages/database/src/migrations/0108_opening_knowledge_confirmations.sql`。
这是两个精确版本的源码结论，不是当前数据库状态或恢复成功的证明；后续候选改变时必须重新核对。
第 7 节新增的 H 兼容锚点进一步收紧 source/graph/维护失效，不把本节冻结 #230 的历史
行为描述推广到新制品。它目前仅输出只读前置报告，现受管脚本不消费该报告；尚未验成
可恢复、没有解除本节的实际恢复阻塞，仍需精确已审制品、CI 和另行执行授权。

发布顺序保持：**先完成本轮首个无迁移安全发布，再合 #230**。合入不等于批准执行
0108；含迁移部署和迁移执行仍需用户对每次操作、精确 SHA 和目标分别明确批准，由唯一 PM
安排。首个无迁移桥接发布真实健康前，#230 与含它的 H 兼容栈均不可合入。
既有 2A 分工不变；本说明不授权 worker 合并、部署、迁移或操作真实数据。

### 8.2 升级前只读核对

由获准操作者使用只读连接，在迁移/部署前保存以下结果到私有记录；本次文档工作未连接数据库：

```sql
BEGIN READ ONLY;
SELECT id, checksum, verification_state, recorded_at
FROM schema_migrations ORDER BY id;
SELECT to_regclass('opening_knowledge_confirmations') IS NOT NULL
  AS confirmation_table_exists;
COMMIT;
```

- 对照精确候选制品中 `packages/database/src/migrations/` 的全部文件：ID 格式合法、编号从
  0001 连续且唯一、数据库历史 ID 均被候选识别；对每条 `verified` 历史比较原文件的
  SHA-256（例如在获准的候选副本上用 `sha256sum`）。不得重写历史 SQL、换行、checksum
  或 verification state 来消除差异；`legacy-unverified` 也不能冒充已验证。
- 比较升级源、升级目标、拟回退目标的完整迁移集合和历史 checksum；只看最大编号或确认表是否存在不够。
  0108 未登记而表已存在，或 0108 已登记而表不存在，均停止，交人工核查，不手工补账/删表。
- canonical runner **不是只读 preflight，也没有仅执行 0108 的开关**：取得锁后先调用
  `bootstrapRegistry`（含 DDL/UPDATE），再 `verifyRegistry`，通过后执行所有待执行文件。
  不用 `npm run db:migrate` 试探旧版兼容性；有未知历史或 checksum 漂移立即阻断。
- 按第 2 节完成获准备份和空隔离库恢复验证，将精确版本、时间点、完整性结果、恢复责任人与原授权关联；
  未完成不能放行，不能用历史备份或其他版本 CI 代替本次证据。

### 8.3 表、确认语义与 reader 兼容矩阵

0108 只创建 `opening_knowledge_confirmations` 及索引，不回填或改写已有知识图谱。
记录包含 workspace/owner/course/node、节点 label/kind、确认前后图版本（后者等于前者加一）、
该节点材料版本映射及非空证据 chunk 集合。它是**当前有效确认**，不是永久不可变审计表：
#230 的 `confirmNode()` 在同一事务内将 `needs_check` 节点改为 `supported`、图版本加一并写确认；
要求课程所有权、观测图/材料版本一致且当前证据仍获授权。重复或过期提交冲突，不是幂等重放。
`replace()` 自动重建只在节点身份/label/kind、证据集合、材料版本均符合确认且节点仍存在时保留支持状态；
节点移除或手工从 supported 撤回会删除该节点确认。材料变更标记 needs_check 不删除确认，但旧材料版本不能恢复支持。

下表“旧应用”仅指上述主线精确 SHA，不外推至任意历史版本：

| 数据库状态 | 旧应用 reader / writer | #230 应用 reader / writer | canonical runner |
| --- | --- | --- | --- |
| 历史到 0107、无确认表 | 原知识快照 reader 可读；无新确认能力 | 单纯 `get()` 仍读原快照；`confirmNode()` 和正常 `replace()` 路径需确认表，不能放行完整应用 | 旧 runner 认识到 0107；#230 runner 会尝试所有待执行迁移，必须先获批准 |
| 已登记 0108 且确认表完整、尚无确认 | 旧 reader 不查询新表，快照字段/状态仍可解析；旧 writer 不维护确认规则，不能视作安全回退 | 认识表与确认协议；仍需实际验证 | 旧 runner 报 `MIGRATION_UNKNOWN_HISTORY`；#230 runner 可识别 ID，但仍须校验 checksum/全部历史 |
| 已登记 0108、已有人工确认 | 旧 reader 可读 supported/needs_check，但不理解其确认来源；旧 replace/重建不读取或撤销确认，后续前向升级可能错误恢复已撤回的确认 | 按版本和证据匹配保留/撤销确认；不得绕过冲突 | 同上；应用可解析快照不等于部署前置 runner 可通过 |
| 已登记 0108、确认表缺失 | 即便部分旧读取可用，也属损坏状态 | 确认和 replace 会失败；前向 runner 已登记而跳过 0108，不会自动补表 | 阻断，不能 DROP 后寄望重跑修复 |

结论：**旧版 runner 遇到未知已登记 0108，绝不是“安全旧版”**。SQL 注释中的增量兼容不构成跨版本回退许可。
保留确认表不等于保留应用确认语义，应用回滚也不等于数据库回滚。

### 8.4 故障分支与最小 H 后继（当前阻塞）

1. 若 0108 执行失败，停止本次发布，保存错误与只读 registry/表状态。runner 为每个文件将 SQL
   与 registry INSERT 放在同一事务内，0108 失败应一起回滚；此前已提交文件不会因此撤销。
   不假定整个批次都回滚，先核实，不自行重跑或伪造已登记行。
2. 若 0108 已成功、应用异常，先由获准操作者停住相关知识图谱写入/重建/确认入口并保全现态，
   交 PM 选择前向修复或兼容应用回退；不能绕过部署迁移前置步骤直接换旧包开放 writer。
   即使临时只读，也须单独获准并核对精确 reader，不能宣称完整回退完成。
3. 当前两个源码版本均无可批准的跨 0108 旧 runner 流程，**跨版本应用回退阻塞**。
   最小后继是独立 H PR 提供精确回退候选：保留原样 0108 迁移文件并由 canonical runner
   识别/校验已登记 checksum，不忽略其他未知历史、不重放已登记迁移；同时保留或受控禁止
   会破坏确认保留/撤销语义的旧 writer。需测试“0108 已登记且有确认”的前向→回退→再前向，
   包括删除节点、撤销确认、材料版本变化、未知 ID 和 checksum 漂移的失败路径，并通过精确 head
   审查/CI 后另行申请部署批准。本 L 文档不实现或宣布该 H 修复已完成。
4. **禁止** DROP 确认表、删除/改写 `schema_migrations` 或 checksum、修改已发布 0108、另造 down migration
   绕过未知历史。需要数据库恢复时遵循第 2 节的独立授权及空隔离库验证流程；不建议以
   `pg_restore` 覆盖真实学习数据来“撤销 0108”。无备份/演练/兼容候选证据时保持阻塞，交用户决定。

本节未执行升级、备份、恢复演练、应用回退或数据库恢复；没有相应执行证据，不得记为通过。

## 9. 0109–0111 发布前核对、前向兼容与回退边界

本节依据当前主干精确迁移源码整理，仅作发布前只读核对与边界说明；**本次文档步骤未连接任何生产或测试数据库，未执行迁移 `0108`–`0111`、备份、隔离恢复演练或生产配置修改。含 `0108`–`0111` 的版本部署与迁移执行仍须按 U 级权限取得用户对精确目标、SHA 与操作的逐次明确批准**，并先完成第 2 节备份及新建空隔离库恢复验证。

### 9.1 迁移对象清单（与源码逐字一致）

- **`0109_opening_course_reserved_questions.sql`**（依赖连续链路中的 `0108`；不做历史曝光回填，空曝光台账不证明未曝光）：
  - 新建表：`opening_course_reserved_questions`、`opening_course_question_exposures`、`opening_course_question_exposure_coverage`。
  - `opening_course_reserved_questions` 上只读内容保护 trigger：`opening_reserved_question_immutable`（`BEFORE UPDATE`）。
  - 范围与创世保护 triggers：`opening_course_question_exposures_scope`、`opening_course_question_exposure_coverage_scope`、`opening_course_question_exposure_immutable`、`opening_course_question_coverage_guard`、`opening_course_question_coverage_genesis`（`AFTER INSERT ON workspaces`）。
  - 历史失效 trigger `opening_course_question_history_invalidate`，挂接在全部 12 张表上：
    1. `library_revisions`（`BEFORE DELETE OR UPDATE OF blocks`）
    2. `opening_source_chunks`（`BEFORE DELETE OR UPDATE OF text,image_object_key`）
    3. `opening_sources`（`BEFORE DELETE`）
    4. `opening_turns`（`BEFORE DELETE OR UPDATE OF text,help_input_snapshot`）
    5. `cards`（`BEFORE DELETE OR UPDATE`）
    6. `opening_help_exposures`（`BEFORE DELETE`）
    7. `opening_learning_item_versions`（`BEFORE DELETE`）
    8. `library_blocks`（`BEFORE DELETE OR UPDATE OF content`）
    9. `opening_problem_refs`（`BEFORE DELETE OR UPDATE OF stem_snapshot`）
    10. `opening_teaching_activities`（`BEFORE DELETE OR UPDATE OF checkpoint_json`）
    11. `opening_learning_observations`（`BEFORE DELETE OR UPDATE OF answer`）
    12. `opening_course_question_exposures`（`BEFORE DELETE`）
- **`0110_opening_course_source_purpose.sql`**（要求连续链路中已存在真实的 `0109`）：
  - 在 `course_asset_memberships` 新增可空列 `purpose`（`purpose text NULL`；既有历史行保持 `NULL` 未分类）。
  - 新增检查约束 `course_asset_memberships_source_purpose_check`：`purpose IS NULL OR (asset_type = 'source' AND purpose IN ('teaching', 'practice', 'mock_exam', 'reference'))`。
- **`0111_opening_explicit_regrade_requests.sql`**（显式二次批改授权，不回填或不改写历史批改/预算记录）：
  - 新建表：`opening_explicit_regrade_requests`（含唯一约束 `opening_explicit_regrade_client_unique`、`opening_explicit_regrade_operation_unique`）。
  - 新建部分索引：唯一索引 `opening_explicit_regrade_single_successor`（`CREATE UNIQUE INDEX ... WHERE confirmed_at IS NOT NULL`）与查询索引 `opening_explicit_regrade_current`（`CREATE INDEX ... WHERE confirmed_at IS NOT NULL`）。

### 9.2 发布前只读核对 SQL（REPEATABLE READ READ ONLY）

由获准操作者在维护窗口或发布前通过只读连接执行，并将输出与候选源码 `packages/database/src/migrations/` 的全量文件及 SHA-256 逐行比对后留存至私有运维记录（公开仓库不保存连接串、数据库身份或原始结果）：

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT id, checksum, verification_state, recorded_at
FROM schema_migrations
ORDER BY id;

SELECT
  to_regclass('opening_knowledge_confirmations') IS NOT NULL AS has_0108_confirmations,
  to_regclass('opening_course_reserved_questions') IS NOT NULL AS has_0109_reserved_questions,
  to_regclass('opening_course_question_exposures') IS NOT NULL AS has_0109_exposures,
  to_regclass('opening_course_question_exposure_coverage') IS NOT NULL AS has_0109_coverage,
  to_regclass('opening_explicit_regrade_requests') IS NOT NULL AS has_0111_regrade_requests;

SELECT table_schema, table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND table_name = 'course_asset_memberships'
  AND column_name = 'purpose';

SELECT conname, conrelid::regclass AS table_name
FROM pg_constraint
WHERE conrelid IN (
  to_regclass('course_asset_memberships'),
  to_regclass('opening_explicit_regrade_requests')
)
  AND conname IN (
    'course_asset_memberships_source_purpose_check',
    'opening_explicit_regrade_client_unique',
    'opening_explicit_regrade_operation_unique'
  )
ORDER BY conname;

SELECT schemaname, tablename, indexname
FROM pg_indexes
WHERE schemaname = current_schema()
  AND tablename = 'opening_explicit_regrade_requests'
  AND indexname IN (
    'opening_explicit_regrade_single_successor',
    'opening_explicit_regrade_current'
  )
ORDER BY indexname;

SELECT c.relname AS table_name, t.tgname, t.tgenabled
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema()
  AND NOT t.tgisinternal
  AND (
    (c.relname = 'opening_course_reserved_questions' AND t.tgname = 'opening_reserved_question_immutable')
    OR (c.relname = 'opening_course_question_exposures' AND t.tgname IN (
      'opening_course_question_exposures_scope',
      'opening_course_question_exposure_immutable'
    ))
    OR (c.relname = 'opening_course_question_exposure_coverage' AND t.tgname IN (
      'opening_course_question_exposure_coverage_scope',
      'opening_course_question_coverage_guard'
    ))
    OR (c.relname = 'workspaces' AND t.tgname = 'opening_course_question_coverage_genesis')
    OR (c.relname IN (
      'library_revisions',
      'opening_source_chunks',
      'opening_sources',
      'opening_turns',
      'cards',
      'opening_help_exposures',
      'opening_learning_item_versions',
      'library_blocks',
      'opening_problem_refs',
      'opening_teaching_activities',
      'opening_learning_observations',
      'opening_course_question_exposures'
    ) AND t.tgname = 'opening_course_question_history_invalidate')
  )
ORDER BY c.relname, t.tgname;

COMMIT;
```

判停条件（任一异常即阻断升级或发布，交人工排查，不手工改账或补表）：

- `schema_migrations` 存在未知 ID、跳号、非法 `verification_state` 或 `verified` 行 checksum 与当前候选文件不一致；
- 迁移号已登记在 `schema_migrations`，但对应的表、可空列 `course_asset_memberships.purpose`、约束、索引或 `0109` triggers 缺失或 `tgenabled <> 'O'`（全量就绪后应观测到 `opening_reserved_question_immutable` 1 个、`opening_course_question_history_invalidate` 共 12 个以及其余 5 个 scope/immutable/guard/genesis triggers）；
- 迁移号尚未登记，但上述新表/列/trigger 已提前存在。

### 9.3 前向仅增量与不删表回退边界

- **前向仅增量原则**：`0109`、`0110`、`0111` 均为只增不改历史的加法迁移；`0109` 不补写历史曝光且空表不代表未曝光，`0110` 保持既有 `course_asset_memberships.purpose` 为 `NULL`，`0111` 不回填或改写既有批改与预算记录。
- **严禁破坏性回退与改账**：回退应用版本时，**严禁** `DROP` `opening_course_reserved_questions`、`opening_course_question_exposures`、`opening_course_question_exposure_coverage`、`course_asset_memberships.purpose`、`opening_explicit_regrade_requests` 或任何 `0109` triggers（删列会丢失用户分类，删表/删 trigger 会破坏保留题/费用与历史失效边界），也**严禁**删除或编辑 `schema_migrations` 行、篡改 checksum、添加 down migration 或用旧备份直接覆盖真实学习库。
- **跨 `0108`–`0111` 应用回退必须先停写且旧 runner 会拒绝**：一旦 `0108`–`0111` 任一编号已登记进 `schema_migrations`，若需回退应用版本，必须**先停止对应入口写入**（停用保留题发题/曝光、用途写入、显式二次批改准入与执行、以及确认协议写入；保留所有已产生表、列、费用及保留记录，不得在回退中释放未知保留或费用）。同时，旧版本自带的 canonical runner（`packages/database/src/migrate.ts`）不认识后续已登记的迁移编号，执行部署前步 `npm run db:migrate` 时仍会以 `MIGRATION_UNKNOWN_HISTORY` 拒绝并阻断发布；**因此不得绕过迁移前步直接切回旧包开放写入**。确需跨 `0108`–`0111` 回退时，必须由独立的 `H` 回退候选 PR 提供受控旧版或兼容降级实现——且**完整携带原样 `0001`–`0111` 迁移文件及精确 checksum** 并满足停写/兼容守卫——经完整审查、精确 head required CI 及用户单独批准后方可实施。
- **未执行声明**：本节所有 SQL、核对标准与回退边界均未经线上或生产数据库实操执行；实际执行迁移 `0108`–`0111`、执行备份与空隔离库恢复演练、调整生产配置或部署含迁移版本，一律须在发布前另行取得用户 U 级逐次批准。

## 10. 0112–0113 发布前核对与恢复

按第 2 节核对目标数据库身份、精确发布 SHA 和备份恢复证据。以下检查用于候选版本及其隔离恢复库。含迁移版本的部署与实际迁移仍走现有 U 级审批，生产迁移入口仍为第 3 节的 canonical runner。

### 10.1 对象与前置条件

- [0112](../../packages/database/src/migrations/0112_opening_text_capture_intent.sql) 为 `opening_sources` 增加可空 `jsonb` 列 `text_capture_intent`，无默认值、无历史回填。普通上传及原始课程无法确认的旧采集保留 `NULL`。该列保存采集意图，供完成上传时校验原绑定、判断是否安排复述。
- [0113](../../packages/database/src/migrations/0113_v3_bitemporal_misconception_memory.sql) 需要部署数据库提供 `btree_gist`，且迁移角色能在它尚未安装时按 runner 流程安装。在与目标同主版本、同扩展配置的隔离恢复库核对这一条件。`workspaces` 新增复合唯一约束 `v3_workspaces_id_owner_key`。新增错因修订、上下文块和试用交接回执三张表，以及 `v3_try_misconception_handoff_seq`。
- 错因修订的归属外键同时校验工作区、所有者和课程。区间排斥约束防止双时态重叠，触发器限制直接修改和删除、检查前驱并延迟失效上下文。关联记录删除后，交接回执会解除关联并保留原始领取凭据。

### 10.2 同一数据库的迁移前后读回

在确认连接和应用 schema 与 runner 相同后执行。记录 registry ID、校验值及对象状态。下列查询只读目录，不返回学习资料或回执正文。

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT id, checksum, verification_state
FROM schema_migrations
WHERE id IN ('0112_opening_text_capture_intent.sql', '0113_v3_bitemporal_misconception_memory.sql')
ORDER BY id;

SELECT name, default_version, installed_version
FROM pg_available_extensions
WHERE name = 'btree_gist';

SELECT data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND table_name = 'opening_sources' AND column_name = 'text_capture_intent';

SELECT object_name, to_regclass(format('%I.%I', current_schema(), object_name)) IS NOT NULL AS present
FROM (VALUES ('v3_bitemporal_misconception_edges'), ('v3_learner_context_blocks'),
             ('v3_try_misconception_handoff_receipts'), ('v3_try_misconception_handoff_seq')) AS objects(object_name);

SELECT conname, contype, convalidated, condeferrable, condeferred
FROM pg_constraint
WHERE connamespace = current_schema()::regnamespace
  AND conname IN ('v3_workspaces_id_owner_key', 'v3_misconception_workspace_owner',
                  'v3_misconception_course_scope', 'v3_misconception_prior_scope',
                  'v3_misconception_no_overlap', 'v3_try_misconception_initial_scope')
ORDER BY conname;

SELECT c.relname, t.tgname, t.tgenabled, t.tgdeferrable, t.tginitdeferred
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema() AND NOT t.tgisinternal
  AND t.tgname IN ('v3_reject_misconception_revision_cycles', 'v3_misconception_close_tx_only',
                   'v3_invalidate_misconception_context', 'v3_protect_try_handoff_receipt')
ORDER BY c.relname, t.tgname;

COMMIT;
```

迁移前按每条 registry 记录核对对应对象。尚未登记的迁移不应有该迁移新增的列、表、序列或触发器，`btree_gist` 可早于 0113 安装。迁移后，两条记录应为 `verified` 且与候选文件 checksum 一致。0112 返回 `jsonb / YES / NULL`。0113 的四个关系对象和六项所列约束应齐全且约束均已验证，四个触发器应启用（`O`），其中 `v3_invalidate_misconception_context` 的两个延迟字段应均为真。发现 registry 与 schema 不一致时，沿第 1 节停止升级并核查来源。

### 10.3 隔离恢复验证与应用回退

1. 按第 2 节将迁移前的整库备份恢复到新建空隔离库，在该库运行同版本 runner 演练。对照迁移前后的 registry、目录及关键行数，用合成资料核对：普通上传和历史无绑定采集仍可读取；新采集完成后保留课程归属；错因修订仍按工作区与课程隔离；交接回执重放不会创建第二条错因。
2. 在隔离库验证迁移后备份也能恢复。在恢复库对照采集意图、错因修订、上下文失效状态、已解除关联的回执和序列值。比较序列用只读查询；在合成用例中重新领取或重放前，先记录基线。
3. 工作区导出和整库恢复的覆盖范围不同。[工作区导出](../../packages/database/src/repositories/opening-backup-record-table-queries.ts) 只包含符合当前隐私版本及课程和作答证据范围的完整错因链，`opening_sources` 投影不含 `text_capture_intent`。[工作区恢复](../../packages/database/src/repositories/opening-backup-apply.ts) 重建错因上下文、分配新的截止序号。交接回执与原序列状态由整库备份保留。
4. 需要跨 0112 或 0113 回退时，先停用涉及的采集、错因、上下文和交接写入。保留已登记的迁移文件、校验值、扩展、列、表、序列和触发器。缺少后续迁移文件的旧 runner 会报 `MIGRATION_UNKNOWN_HISTORY`。按第 9.3 节准备兼容候选并演练，再恢复写入。迁移后新增数据需纳入恢复方案，迁移前备份只覆盖其记录的恢复时间点。
