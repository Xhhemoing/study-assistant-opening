# AIstudy 文档导航（Single Living Index）

> **活文档唯一真源（对齐根 `AGENTS.md`）**：
> - 产品楔子与四行契约：[PROJECT_CHARTER.md](PROJECT_CHARTER.md)
> - 实时主干、线上水位与首单漏斗进度：[STATUS.md](STATUS.md)
> - 长期架构/产品决策与否决账本：[DECISIONS.md](DECISIONS.md)
> - 深度调研与竞品/变现蓝图索引：[RESEARCH_INDEX.md](RESEARCH_INDEX.md)
> - 运维、CI 与发布手册：[operations/ci.md](operations/ci.md) · [operations/launch-0108-0117-runbook.md](operations/launch-0108-0117-runbook.md)

## 现役活文档总览

| 文档路径 | 职责边界 |
| :--- | :--- |
| [PROJECT_CHARTER.md](PROJECT_CHARTER.md) | 锁定目标场景、唯一 1 步高频动作、0.3s 魔力帧、48h 跨天变式复测钩子及 `≤8` 核心页面硬上限 |
| [STATUS.md](STATUS.md) | 主干与线上发布 SHA 水位、6 项外部真值漏斗指标、当前阻塞首单的最小工程清单与工作树卫生台账 |
| [DECISIONS.md](DECISIONS.md) | 单主干开发流 v3、V23 课程无关微内核、1,150 分自然月三桶防火墙及已永久否决方向账本 |
| [RESEARCH_INDEX.md](RESEARCH_INDEX.md) | `docs/research/YYYY-MM-DD-*.md` 全量调研报告索引（开工前通过 `t3.py search-index` 检索，勿整文件冷读） |
| [operations/ci.md](operations/ci.md) | 分层 CI 门禁（`check:fast` 本地 `<8s` 内环、4 路 Node 集成 shard、按需 `integration-docling`）与发版检查 |
| [operations/launch-0108-0117-runbook.md](operations/launch-0108-0117-runbook.md) | `0108–0117` 生产迁移基线、逻辑备份与磁盘 `≥6 GiB` 发布空间核查规程 |
| [operations/compliance-2026-checklist.md](operations/compliance-2026-checklist.md) | 18+ 成人门禁、GB 45438-2025 显隐双标识、区域隐私隔离与数据导出合规核查 |
| [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md) | 应用服务层边界、纯包隔离（`domain/contracts/ui`）与 Worker `model-gateway.ts` 路由结构参考 |
| [design/study-pack-agent-compiler-spec.md](design/study-pack-agent-compiler-spec.md) | `StudyPackIR` 试卷/讲义编译与母模板适配规格 |

## 路径保持稳定的历史/测试引用目录（禁作当前方向依据）

以下目录包含仍被 `scripts/ci/checks.py`、`scripts/validate-opening-plan.mjs` 或历史单元/契约测试直接读取的固定路径文件，仅作回归兼容保留，**一切现行方向以顶表 4 份活文档为准**：

- `docs/brainstorm/2026-11-18-knowledge-assets-examples.json`（供 `asset-graph` 单测读取）
- `docs/superpowers/` 与 `docs/quality/`（历史自动化校验任务图与阶段评测件）
- `docs/archive/`（含 `archive/2026-12/` 已归档的旧版 `roadmap/`、重复 `decisions/DECISIONS.md`、`ADR-v3-open-core` 与早期设计稿；Agent 严禁编辑或引用 `docs/archive/**`）
