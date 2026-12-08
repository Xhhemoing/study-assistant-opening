# 专题 5 调研报告：双稳态 FSRS-6/7、PostgreSQL 混合检索、Outbox+BullMQ 恢复与日程调度（对应 R03 / R05 / R06 / R08）

> **调研日期：** 2026-12-01　**对应项目议题：** `R03`、`R05`、`R06`、`R08`（[opening-plan-research-backlog.md](../../quality/opening-plan-research-backlog.md)）与 [FINAL-UNIFIED-PLAN-20261128.md](../2026-11-28-new-version-handoff/FINAL-UNIFIED-PLAN-20261128.md) §三.3

---

## 1. `R05`：FSRS-6 / FSRS-7、单用户冷启动与 BKT/IRT/DKT 边界

### 1.1 FSRS-6 vs FSRS-7 与 `ts-fsrs` 实核现状（2025–2026）
- **FSRS-6**：引入按用户可优化的遗忘曲线形状参数（不再强制所有学习者共享同一遗忘曲线陡度）`[直接证据]`。
- **FSRS-7**：从经典三要素 DSR 模型升级为**四要素记忆模型**，将 Stability 显式拆分为**长期稳定性（long-term stability）与短期稳定性（short-term stability）**，并原生支持**小数间隔（fractional intervals，迭代求解而非单一闭式公式）**；传统 $S_{90}$ 不再直接处于内核，但可在外部统计视图中计算 `[直接证据]`。
- **`ts-fsrs` 工程支持**：TypeScript 库 `ts-fsrs` 已通过 `defineModel` 覆盖 FSRS-3 至 FSRS-7，提供不可变卡片与中间件流水线（`learningSteps`、`desiredRetention`、`fuzzing`、`stats`）`[直接证据]`。
- **单用户冷启动与当日复习硬纪律** `[直接证据]`：
  - **严禁过早拟合单用户权重**：冷启动必须直接使用基于 `FSRS-Anki-20k` 预训练的**全局默认参数**；通常需积累 **≥ 1,000 次且跨越数周真实时间间隔的复习日志**后才可尝试个人化优化（单日刷量无效且会导致权重发散）。
  - **学习/重学步长必须 `< 1 天`**（如 `10m, 30m`），避免设 `23h` 破坏当日复习连续性。
  - **对齐 `FINAL-UNIFIED-PLAN` §三.3 裁决**：即使上游 FSRS-7 有双稳态，**“48 小时考前冲刺不虚增长期掌握结论”仍必须由 AIstudy 产品证据与短期队列规则硬性保障**，FSRS-7 先走 R3 离线影子回放验证。

### 1.2 BKT / IRT / DKT 在单用户稀疏数据下的可识别性局限
- **BKT**：虽在温和条件下具备 HMM 可识别性，但在稀疏序列下极易出现**语义退化（semantic model degeneracy）**（如数学最优点给出负学习率或失误率高于猜测率）`[直接证据]`。
- **IRT / CDM**：高度依赖精确的 **Q-matrix（题目-知识点映射）**；一旦 Q-matrix 标错或题目覆盖稀疏，潜特质估计立即失真 `[直接证据]`。
- **DKT / Transformer-KT（轨迹错觉）**：实证研究（ASSISTments / Duolingo 等）揭示深度知识追踪在整体测试集高分往往掩盖了**新用户与新题的严重冷启动崩塌（Trajectory Illusion）**，在单用户稀疏轨迹下极易过拟合漂移 `[直接证据]`。
- **结论**：维持 AIstudy 当前保守策略——以确定性证据资格规则 + `ts-fsrs` 全局默认权重为基线，**不把单用户模型训练塞进 R0–R2**，待有多名真实用户纵向轨迹后再在 R3+ 做影子比较。

---

## 2. `R03`：单一 PostgreSQL 内的中英+公式混合检索（BM25 + `pgvector` + RRF）

AIstudy 坚持“PostgreSQL 单一事实源、不早引入 Elasticsearch/Neo4j/独立向量库”，但 2025–2026 托管云扩展兼容性实核暴露出**极关键的部署陷阱**：

1. **托管云扩展兼容性实核（避坑必读）** `[直接证据]`：
   - **ParadeDB `pg_search`（Rust/Tantivy BM25，AGPL 许可）**：**Neon 已正式弃用并移除 `pg_search` 支持**；**Supabase 不原生托管**（受限于重资源与 AGPL 许可，需逻辑复制到 ParadeDB Cloud 或自建 Docker）；阿里云仅在 *AnalyticDB for PostgreSQL* 集成。**只有自建 `paradedb/paradedb` Docker 才开箱即用**。
   - **`pg_jieba` vs `zhparser`（中文分词）**：`zhparser` 依赖宿主机 `scws` 字典文件，现代托管云普遍不支持；**`pg_jieba`** 维护更活跃且获阿里云 *PolarDB / AnalyticDB for PostgreSQL* 原生支持（自建 Docker 跑 PG 17+ 须核实社区编译补丁）。
   - **仓库现状实核（2026-12-01）**：`packages/database/src/migrations/0007_search_indexes.sql` 已安装 **`pg_trgm`**；`packages/domain` 已用 **`ts-fsrs@5.4.2`**；`apps/worker` 已用 **`bullmq@5.56.10`**。
2. **给 AIstudy 的可移植检索路线**：
   - **R0–R2 零锁定基线**：沿用已安装的 **`pg_trgm`** + 标准 PG FTS（自建或阿里云 PolarDB 可加 `pg_jieba`），配合 **`pgvector` `halfvec(1536)`**（16 位半精度，内存与磁盘直接砍半 **-50%**）与 **RRF（$\sum \frac{1}{60 + r_m(d)}$）** 融合 `[直接证据]`；仅在确认长期自建 Docker 且 50 题 gold 集证实 `pg_trgm` 召回不足时，才评估引入 `paradedb/paradedb`（并核查 AGPL 隔离边界）。
3. **小语料工程红利（< 50,000 分块）**：在个人或单课程小规模语料下，可直接省略 HNSW 近似索引，让 `halfvec` 留在 `shared_buffers` 内执行**精确扫描（100% Recall）**，省掉近似索引维护成本与召回损失 `[直接证据]`。
4. **公式/稀有术语与权限先过滤反例**：
   - 数学公式（`\int_0^\infty`, `x_{i+1}`）与稀有缩写经通用分词器易被拆碎，词法检索需保留**规范化原串/符号子串通道**（已有 `pg_trgm` 正好擅长原始 LaTeX 子串匹配）；
   - **安全硬约束**：`workspace_id`、`source_version` 与 `purpose != 'exam-only'` 权限过滤**必须先于排序生效**，绝不可先全局召回再后过滤导致召回为空或越权泄漏 `[推断 + 项目边界]`。

---

## 3. `R06`：PostgreSQL Transactional Outbox + BullMQ + S3 一致性与恢复边界

| 故障面 | 已核实机制与致命隐患 | AIstudy 最小防线（不重写工作流平台） |
|---|---|---|
| **双写丢失** | 先写 PG 再推 BullMQ，中间崩溃即丢任务 `[直接证据]` | 同一 PG 事务内写业务数据 + `outbox_events`，独立 Relay 用 `FOR UPDATE SKIP LOCKED` 投递 `[直接证据]` |
| **Relay 崩溃重复投递** | Relay 推完 Redis 未及回写 `dispatched_at` 即崩 `[直接证据]` | 用不可变 Outbox 行 UUID 作为确定性 BullMQ **`jobId`**（BullMQ 原生对 active/waiting/delayed 同 ID 去重），消费端仍须保留业务唯一约束/状态幂等检查（Outbox 只保证 at-least-once，不保证 exactly-once）`[直接证据]` |
| **Worker 失锁并发写（Stalled Job）** | BullMQ 默认 `lockDuration = 30s`；Node 事件循环被重 CPU 任务（如本地解析）阻塞即失心跳 → 任务被判 stalled 交 Worker #2，而 Worker #1 仍在跑并完成外部付费/写入副作用 `[直接证据]` | ① 重 CPU/PDF 解析隔离到 `child_process` 子进程，绝不阻塞 Node 事件循环；② 合理拉高 `lockDuration`；③ 所有外部 LLM/写入侧保留幂等键与状态围栏（fencing）`[直接证据]` |
| **Redis 全量丢失与 S3 快照脑裂** | 即使 `appendfsync everysec` 仍可能丢 1 秒；**若直接从 S3 恢复旧 Redis `.rdb`，会与当前 PG 状态形成脑裂**（重跑已撤回任务或引用不存在实体）`[直接证据]` | **永远以 PostgreSQL 为唯一真源**：Redis 灾难恢复时不依赖旧 `.rdb` 盲跑，而是进入受控恢复模式，扫描 PG 未完成 Outbox 与业务中间态重建队列 `[直接证据]` |
| **S3 不可变对象 + DB 快照备份** | 删除竞态下 DB 快照与 S3 对象清单可能错位 | 备份阶段记录对象清单与删除日志（tombstone/journal），恢复演练验证缺对象绝不静默成功、已删数据 0 复活 |

---

## 4. `R08`：确定性日程调度（贪心 vs CP-SAT）与防计划崩溃设计

### 4.1 贪心启发式 vs 约束求解器（CP-SAT）适用边界
- **贪心启发式（EDF / 优先级装入，$O(n\log n)$）**：极快、可客户端直算、向学生解释直观；**缺点**：短视，容易把任务堆到考前最后一刻，冲突时易整体崩塌 `[直接证据]`。
- **CP-SAT（如 Google OR-Tools）**：可在毫秒级为单人周课表同时满足无重叠、每日最大认知负荷、间隔复习间距与软性截止惩罚，并在不可行时数学证明无解或给最小松弛解；**缺点**：引入额外求解器依赖，非线性疲劳/高频重算需设超时上限 `[直接证据]`。
- **给 AIstudy 的分阶段建议**：R0–R2 保留**确定性低复杂度规则 + 48 小时时间清单**；仅当实测中“多课冲突 + 硬休息约束 + 间隔约束”导致贪心反复生成不可行计划时，再在后端评估受时间上限约束的 CP-SAT（保留贪心作为超时回退）。

### 4.2 行为现实：防止“过度规划 → 连环崩溃 → 彻底弃用”
实证与调度设计研究指出，数学上“100% 排满”的课表在真实学生身上几乎必然失败 `[直接证据]`：
1. **估时偏差校正（MAE 追踪）**：学生普遍严重低估耗时（霍夫施塔特法则）；系统应记录预计耗时 $E_i$ 与实际耗时 $A_i$ 的 **MAE（$\frac{1}{n}\sum|A_i - E_i|$）**，对系统性低估科目动态乘以温和校正系数 `[直接证据]`。
2. **结构性缓冲（Recovery Buffers）**：主动保留“空白浮动溢出错峰块”与截止软松弛，避免晚 30 分钟就拖垮一整天导致羞耻感与**彻底弃用 App（Schedule Abandonment）** `[直接证据]`。
3. **滚动视野微重排（Rolling-Horizon Micro-Rescheduling）**：漏掉任务时不标红责备，仅对本周剩余时段做低扰动局部重排，且用户可随时关闭计划者直接进课程/探索。

---

## 5. 核验来源清单
- FSRS-6 / FSRS-7 (`open-spaced-repetition/fsrs4anki`, `ts-fsrs` npm & docs)
- BKT Identifiability & Semantic Degeneracy / Cold-Start KT Empirical Studies (CMU, ED.gov, pyKT, arXiv, EDM)
- ParadeDB `pg_search` / `pg_textsearch` / `pg_jieba` / `pgvector` `halfvec` + RRF Hybrid Search Docs
- BullMQ Official Docs (Stalled Jobs & `lockDuration` / Deduplication) & PostgreSQL Transactional Outbox Architecture
- CP-SAT (`ortools.cp_model`) vs Greedy Scheduling & Student Time-Estimation MAE / Abandonment Buffer Design
