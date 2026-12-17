# AIstudy

AIstudy 是专注 **18+ 硬核理工闭卷推导考试**（高等数学/微积分、线性代数、计算机 408 / CS Systems）的确定性排错与防假学会工作台——用「手写草稿二阶段盲转录 + 符号/字节码验算 + 受助零权双账本 + 48 小时同族变式盲测」，解决考生看懂解析以为会了、一上闭卷考场换参数就挂的核心痛点。

## 核心开发目标与产品原则（2026-12 竞品对标升级版）

- **三层价值与算力漏斗：** 匿名访客打开 `/` 秒进 `/try` 免登录闯 3 道零成本规则排雷题并获 PNG 战报；凭 `ASP1.` 签名体验码/买断冲刺卡一键开户后，免费开放 **3 次**本人手写草稿盲转录 + 考场把握度反差体检单；第 **4 次**触发清爽买断冲刺卡核销或分享反差海报续额。
- **三波段考季现金流接力：** Wave 1（12.18–01.20）国内高校理工期末周 21 天买断急救卡 → Wave 2（02.01–04.15）28 考研高数+408 一轮防假会早鸟季卡 + 海外春考 Midterm → Wave 3（04.16–06.30）海外 Spring Finals + 408 强化冲刺。
- **证据纯度与防剧透隔离：** 一阶段手写盲转录物理禁传标准答案与评分细则（防大模型顺着答案脑补对步）；任何看提示/受助通关仅点亮开卷识破环 `○`（`noEvidence`），48 小时后无提示独立解出同族变式才升级考场封印实心章 `●`。
- **双轨研发与反元建造纪律：** 核心轨（符号/字节码验算、盲转录防泄密、`0076` 自然月 1,150 分三桶成本防火墙）严测慢改；增长体验轨围绕 6 项外部真值漏斗（访客、3 题完赛、本人草稿验算、48h 复测、买断收款、海报回流）敏捷迭代，严禁无外部受益人的框架扩建。

## 当前状态与活文档唯一真源

当前唯一开发主干为 `feat/opening-release`。实时主干/生产水位、外部真值漏斗与待办优先级记录在 [项目状态看板](docs/STATUS.md)：

- **灵魂契约与阶段目标：** [AIstudy 项目章程（Single Source of Truth）](docs/PROJECT_CHARTER.md)
- **实时进度与发布水位：** [一屏项目状态（Living Status）](docs/STATUS.md)
- **长期决策与否决红线：** [长期架构与商业否决账本](docs/DECISIONS.md)
- **竞品对标与变现总方案：** [调研索引](docs/RESEARCH_INDEX.md) · [工作区升级与能力变现总方案](docs/research/2026-12-16-workspace-upgrade-and-value-monetization-plan.md) · [ThetaWave 生产包逆向对标](docs/research/2026-12-16-thetawave-competitive-analysis.md)
- **架构、CI 与运维手册：** [文档总导航](docs/README.md) · [系统架构](docs/architecture/ARCHITECTURE.md) · [CI 与测试说明](docs/operations/ci.md) · [0108–0117 上线手册](docs/operations/launch-0108-0117-runbook.md) · [仓库协作红线](AGENTS.md)

数据库迁移保存在 `packages/database/src/migrations/`，以代码中的迁移文件和数据库已应用记录为准；README 不维护易失效的迁移编号或任务数量。

## 本地启动

需要 Node.js 20+、npm 和 Docker Compose；CI 使用 Node.js 22。已有环境文件应保留，仅在首次配置时将 `.env.example` 复制为 `.env`，按需填写配置。

```bash
npm ci
npm run compose:up
npm run db:migrate
npm run dev
```

Web 默认在 `http://localhost:3000`。需要处理后台任务时，在另一终端运行：

```bash
npm run worker:dev
```

资料解析还需要 Python 解析服务的依赖与离线模型，具体安装步骤见 [parser README](services/parser/README.md)。外部模型和导入连接按环境配置启用，勿将真实密钥提交到仓库。

## 开发验证

日常修改优先运行对应测试与所属包的类型检查，例如：

```bash
npx vitest run --project unit packages/ui/src/workspace-navigation.test.tsx
npm run typecheck -w @aistudy/ui
```

集成和路由测试必须使用隔离测试数据库，并设置 `OPENING_TEST_DB=1` 与 `OPENING_TEST_DATABASE_URL`；启动和安全限制见 [CI 说明](docs/operations/ci.md#opening-parser-and-isolated-test-bootstrap)。浏览器 E2E 使用独立的 `_e2e` 数据库。

CI 保留 lint、类型检查、工具脚本、单元与契约、数据库集成、路由、浏览器和构建检查。合并与发布以对应提交的 CI 结果为准。`HERMES_HEAVY_ENABLED=0` 可在隔离环境跳过共享开发主机的本地锁和 CPU/IO 调度限制；默认保留这些保护。
