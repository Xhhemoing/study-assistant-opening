# AIstudy 多模型高并发协同开发手册（v2 · GPT 审计精简提效版）

> **修订依据：** 结合独立 GPT（`gpt-6.2-astra`，`high`）对 `03e9b3de` 源码路径与 `docs/operations/agent-workflow.md` 门禁的实核审计，**彻底砍掉 Wave 0 全局串行等待、按层拆碎导致的跨车互等、凑数 L 卡与自造审批官僚**，改为**“垂直切片 + 滚动并发 + 真实路径零冲突”**的精简高效执行版。  
> **规则红线不变：** 严格遵守仓库 L/H/U 分级、异家族双审（指定 `claude-opus-5-5 high` via `antigravity` + 独立 GPT）、精确 head required CI、唯一集成者合入与本地浏览器归用户。

---

## 一、实测可用模型路由与真实并发上限

| 角色 | 实测可用模型（渠道） | 强度 | 职责 | 并发红线 |
|---|---|---|---|---|
| **开发主控 PM** | `gemini-4-carbon`（`antigravity`） | `medium` | 稳健盯紧主线、滚动派单、核互斥路径、事件驱动归并 PR/CI/审查回执；不写业务代码 | 1 |
| **架构与风险指导** | `gpt-6.2-sol`（`codex`，按需只读委派） | `high` | 为主控做关键锁序/迁移/不变量/边界方案把关与指导，防止跑偏 | 按需（不占写者位） |
| **高难事务 / 迁移 / 判定** | `gpt-6.2-sol`（`codex`） | `xhigh` / `high` | `0109` 读写+前向迁移、资格状态机、求助退出与收据逻辑 | 项目总实现者 **≤ 5**；单顶层会话同时派发实现者 **≤ 2**；新增前本机 RAM **≥ 500 MiB** |
| **垂直全栈 / 后端与导出** | `gpt-6.2-sol`（`codex`） | `high` / `medium` | 探索存稿与 5 秒撤销闭环、带脚注与权限过滤的 Markdown 导出 | 计入上述上限 |
| **书房前端 / 导航与交互** | `gemini-4-neon`（`antigravity`） | `high` | 三工作区导航兼容、书房壳层、四档徽章与微交互 | 计入上述上限 |
| **独立 GPT 审查** | `gpt-6.2-sol`（`codex`，全新只读） | `high` | L/H 合入前审查、集成提升快审、微修轮次首道快速拦截 | **≤ 3 并发**（不占写者位） |
| **指定 Opus 审查** | `claude-opus-5-5`（`antigravity`，全新只读） | `high` | H 合入前双审之一 + L 后补审（优先级：**H 前审 → L 缺陷复查 → 普通 L 补审**） | **RAM ≥ 1.2 GiB 时 ≤ 2，否则 ≤ 1** |
| **唯一集成者** | 独占集成会话 | `high` | **唯一**合入 `integration/opening` 与 `feat/opening-release`；独占 `packages/contracts/*`、锁文件、迁移编号与 `docs/STATUS.md` | 1（唯一合并权） |

> 积压红线按原文精确执行：未合入 H 栈 **≤ 2 层**；未合入 H PR **超过 4 个**时暂停新开 H（不提前人为卡死在 4）；已达标独立 PR 立即合入，不互等凑批。

---

## 二、砍掉的 5 处“过度防御与官僚等待”

1. **砍掉「Wave 0 全员等待解锁」**：文档同步（`#510` 后续）、历史 L 类 Opus 补审（`#448`/`#477`/`#499`）与新代码开发完全并行，**只有真正消费新公共接口/新迁移编号的卡才等集成者确认**；基于既有路由和数据的卡立刻开工。
2. **砍掉「按前后端层级拆车道」**：改为**垂直切片（Vertical Slice）**，单张卡由一名 owner 端到端负责入口 + 服务/数据 + 最接近回归测试，消灭跨车道等待与口头交接失真。
3. **砍掉「凑数的第 5 张 L 类冒烟卡」**：依赖新 H 行为的冒烟/E2E 随功能 H PR 一起提交（避免先合入 `integration/opening` 测红旧行为）；仅纯测试的跨入口回归（5.1）可独立走 L（若发现并修行为则升 H）。
4. **砍掉「非关键路径塞进 R0 + 多余抽象层」**：IELTS、分享海报、反馈抽屉移出 R0 关键路径（进 R1）；**删掉自造的 `authoritative-registry.ts` 新文件任务**，直接核验既有权威读取路径。
5. **砍掉「自造额外审批单」**：在已有授权范围内只读核查现网 `schema_migrations` 无需额外起草审批单；U 级逐次审批严格聚焦于真正的高风险边界（含迁移部署、迁移执行、生产配置、真数据操作、破坏性迁移与定样）。

---

## 三、R0 五张垂直切片滚动卡（真实 `03e9b3de` 路径，零冲突）

以下 5 张均为 H 卡（直指三条真人金旅程与 5–10 名成人走查），**每卡 1 名独立 writer，使用 T3 平台 `isolation: "worktree"` 隔离**；`W` = `apps/web/src`，`O` = `W/features/opening`，`DB` = `packages/database/src`。

| 卡 & 推荐模型 | 精确写集合（经 `03e9b3de` 核实，绝不越界） | 交付目标与自带回归 | 依赖与共享文件约束 |
|---|---|---|---|
| **卡 A：盲测发题与 `0109` 纠正**<br>`gpt-6.2-astra (xhigh)` | `O/teaching/course-route-service.ts`、`DB/repositories/opening-course-{route-reserved-start,reserved-selection,question-exposure}.ts`、新增前向纠正迁移、`tests/integration/opening-course-reserved-*.test.ts` | 读/写/前向迁移一次改齐（保留历史 `0109` 文件）；移除 12 表连坐失效与 19 表锁；重复发题幂等、曝光未知降级普通练习；同测笔记并发写入锁冲突 | 仅新迁移编号与公共语义由集成者确认 |
| **卡 B：三工作区导航与旧书签兼容**<br>`gemini-4-neon (high)` | `W/app/page.tsx`、`W/app/(opening)/opening/{assistant,suggestions,agent}/page.tsx`、`O/{shell/navigation,v3/shell/features}.ts`、`O/planning/suggestions-view.tsx` | 恒定 3 工作区（`学习 / 探索 / 笔记与资料`）+ 9→5 二级收口；确保旧会话、上下文、待确认建议与 `?tab=memory` 书签均落到真实可用功能，不裸 308 丢功能 | 既有路由即可开工；独占导航表（注意主工作区已有未提交改动，须在干净基线或续接原 owner 候选上推进） |
| **卡 C：探索存稿与 5 天找回闭环**<br>`gpt-6.2-sol (high)` | `O/assistant/{agent-workspace.tsx,save-snippet.ts,snippet-save-receipt.ts}`、`O/snippets/snippet-service.ts`、`W/app/api/opening/snippets/route.ts` | 同一 owner 端到端交付：选中探索片段存正式笔记、5 秒快捷撤销、其余对话留草稿不污染库、跨日从原处找回 | `/opening/agent` 已存在，可与卡 B 独立并发（B 写 `page.tsx`，C 写组件与接口） |
| **卡 D：带脚注与封存过滤的 Markdown 导出**<br>`gpt-6.2-sol (high)` | `W/features/library/{export-menu.tsx,markdown-export-service.ts}`、`packages/domain/src/portability/markdown/`、`tests/integration/handler/markdown-export-route.test.ts` | 从真实导出入口输出可读页码/来源脚注（不再丢弃文档关系），严格过滤撤权来源与封存答案，支撑「第二读者按导出稿改稿」旅程 | 用既有带出处文档即可开工，无需等卡 C |
| **卡 E：求助退出、四徽章与三行收据**<br>`gpt-6.2-astra (high)` | `O/teaching/{hint-ladder.tsx,teaching-hint-service.ts,learner-state-card.tsx}`、`packages/domain/src/opening/learner-state.ts`、`DB/repositories/opening-learner-state-read.ts` | 自愿验证中一键「结束本次验证，查看提示」保留草稿；展示四档事实徽章（`○ 尚未验证 / ◔ 练过 / ◕ 独立做对 / ● 隔后仍会`）与 3 行收据；`●` 只认合资格新题（通用更正另确写入对象，不硬接需 `edgeId` 的 `bitemporal-correction`） | 求助与收据可先开工；最高档资格口径衔接卡 A |

> **共享文件单写者硬约束**：`apps/web/src/features/opening/client/api.ts`、`tests/e2e/fixtures.ts`、`packages/contracts/*`、`docs/STATUS.md` 均设唯一 writer（其他消费方只复用，严禁多卡同时改同一共享文件）。

---

## 四、滚动调度顺序与双阶段审查（把周期压到最短）

### 1. 滚动起跑顺序（不搞僵硬波次互等）
1. **立刻起跑 `卡 A + 卡 C`**（单顶层会话满载 2 名实现者；跨会话多线可扩展至总计 ≤5）：
   - 卡 A 最重、最决定部署切换，越早起跑越不拖尾；
   - 卡 C 交付后立刻让首位成人走查用户存下第一条草稿，**提前点燃“5 天后找回”的自然日倒计时**（等待 5 天期间，其余卡与 R1 独立工作正常推进，绝不干等！）。
2. **任一卡进审释放写者位 → 立即滚动补入 `卡 B` 与 `卡 D`**（互不依赖，写集合零交集）。
3. **卡 A 资格语义落地 → 补入 `卡 E`**，合拢三条金旅程交付用户浏览器验收。

### 2. 审查与验证省时纪律
- **子树轻量验证**：每卡只在独占 worktree 跑 1–3 个最接近测试 + 所属包 `typecheck` + 改动文件 `eslint`（改 e2e 补 `tsc -p tsconfig.e2e.json --noEmit`）；共享 PG/全量构建走 `run-heavy` 串行，重门禁全交给远端 GitHub Actions 并发跑；交回前清理本轮自装且无进程占用的 `node_modules`。
- **双阶段省配额审查**：首次完整 H 候选并跑 `远端 CI ∥ 独立 GPT ∥ 指定 Opus 5.5`；若遇阻塞进入修复轮次，**先跑快速 GPT + CI**，确认零阻塞后再派全新只读 Opus 5.5 终审精确 `headRefOid`。
- **效率度量**：以既有同类卡 `Ready → Merged` 实际中位数作基线，检验本滚动方案是否达到**缩短 30%–50% 交付周期**的目标，同时记录三条真人旅程的实际验收日期。
