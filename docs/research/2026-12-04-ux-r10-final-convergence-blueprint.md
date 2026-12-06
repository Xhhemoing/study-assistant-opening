<!--
- Round: R10 (Final Convergence & Repo-Mapped Implementation Blueprint)
- Execution Mode: Code-grounded local architectural convergence (resolving all 18 R9 red-team findings RT-01..RT-18 and mapping directly to real apps/web/src files & existing APIs under D16)
-->

# 第 10 轮深度调研：终极收敛与仓库级实施蓝图（v2.0 工程定稿依据）

> **本轮使命**：100% 闭环第 9 轮全部 18 项红队缺陷（`RT-01` ~ `RT-18`），将前 8 轮前沿交互与学习科学标准精准对齐到 `study-assistant` 真实技术栈（**Next.js 15.5.21 · React 19.1.9 · Tailwind CSS 4.1.11 · D16 0 新数据库迁移**）与既有后端 API，输出可直接开工的组件原语架构、跨设备持久化表、修正后 CI 门禁与 Phase 1 / Phase 2 逐文件改造蓝图。

---

## 一、全量红队缺陷闭环裁决表（`RT-01` ~ `RT-18` 逐项清零）

| 缺陷编号 | 终极收敛裁决（直接写入 v2.0 正式标准） |
| :--- | :--- |
| **`RT-01` 双栏与抽屉碰撞** | 在 `/opening/agent` 路由下强制禁用全局右侧 `AssistantDrawer (⌘J)`；顶栏历史抽屉（左 Overlay）与 Layer 2 三段抽屉（右 Overlay）全局互斥且采用 `fixed` 覆盖层，绝不挤占主视口 2 栏宽度；触发抽屉内跳转 CTA 时先关抽屉再导航。 |
| **`RT-02` D16 跨设备割裂** | 严格划分「后端跨设备持久化（复用既有 API，0 迁移）」与「客户端本机瞬态」，详见第二节矩阵；断联计划、休眠、冷暂存、多稿、WOOP 冷却与 Snooze 全部落后端，换设备 100% 同步。 |
| **`RT-03` `G-01` 误伤** | 手写原图 `bbox` 框选一律使用与原图等比的 `<svg viewBox="0 0 1000 1000">` 渲染（0 inline `style`）；`G-01` 禁止业务组件新增 `.css` 与视觉类 `style={{}}`，仅对 `features/opening/v3/primitives/` 下的虚拟滚动/三方缩放画布允许带 `// style-lint-allow: dynamic-geometry` 注释的几何定位属性。 |
| **`RT-04` 技术栈与主题同源** | 对齐真实技术栈：**React 19.1.9 原生 JSX `inert={boolean}`**；视觉体系直接复用并扩展既有 `v3` Tailwind v4 语义变量（`bg-bg`/`bg-surface`/`border-line`/`text-text*`/`min-h-(--control-h-sm)`），在 `features/opening/v3/ui/semantic-badges.ts` 集中定义四状态词、三态证据徽章与双模式顶边线，彻底消除双套色板撕裂。 |
| **`RT-05` 390px 横幅雪崩** | 确立 **Single System Strip（单槽系统条 ≤40px）**：离线、无痕/存储降级与连接异常合并为单一高优胶囊（点击展开详情）；断联重启卡激活时自动静音 WOOP 微卡，Today 总卡数收敛为 `≤2` 张，确保 390px 首屏必见主 CTA。 |
| **`RT-06` `G-03` DOM 口径** | `G-03` 严格作用于 `[data-testid="assistant-primary-actions"]`：核心可见动作按钮 **`≤ 3`**（`继续追问` / `考考我` / `存笔记或闪卡`）+ 至多 1 个 `···` 溢出触发器；内嵌 `Inline Artifact` 与 `≤36px` 轨迹胶囊独立校验，不互相污染。 |
| **`RT-07` 路由与口径唯一真源** | 统一全站规范路由（见第三节）；冷暂存箱唯一主落点锁定为 **`/opening/review?tab=staging`**（资料库保留快捷直达）；慢响应时间轴唯一锁定为 `0–0.2s` / `0.2–3s` / `3–15s` / `>15s`；合并去重全站 28 条唯一标准文案。 |
| **`RT-08` 盲转录 × Steer** | Step 2 每次修改低置信符号 `300ms` 节流落草稿；未点击「确认并验算」前，`ArtifactContextBridge` 维持 `blindLock: true`，允许自由插话探讨概念但物理禁止解锁标准答案或触发验算。 |
| **`RT-09` 独立验证 8s 超时挂起** | 不新增第 5 个状态词，引入临时挂起回执 `⚠ 已收卷待核验 · 你的独立作答已安全锁定并保存`；后台 3 次指数退避自动补验算（保留原始闭卷指纹），通过后补记 `E2/E3`；仍超时提供对照解析诚实自核（标明自核来源）。 |
| **`RT-10` Agent 多标签并发** | 复用 `BroadcastChannel('aistudy_agent_bus')` + 既有 `/api/opening/conversations/[id]/pending-job`；Tab A 流式期间 Tab B 同一会话自动进入只读跟随态，支持 `[在此接管查看]`，流结束后广播同步最新 turns。 |
| **`RT-11` Today 4 路仲裁** | 断联重启卡直接**替代 P2 到期卡**占槽位 1 并静音 WOOP；`P4 Capstone (≤3d)` 优先于常规 P3 必保 1 槽；48h–14d 重大未完草稿收入底部折叠条首条，严格守住 `≤3` 卡上限。 |
| **`RT-12` 独立验证离场诚实契约** | 零流氓锁屏；刷新自动保草稿；若同账号主动打开关联笔记/PDF 解析，返回时平和切为「辅助练习」并提供 `[没查答案，继续独立验证]` 成人自驱入口。 |
| **`RT-13` 雅思相似度零误伤** | 改为**文档级 5-gram 比对（仅比对本会话展示过的 AI 参考示范卡文本）**，绝不误伤用户本地 Word 原创粘贴；累计重叠 `>45%` 在回执诚实标为辅助改写练习。 |
| **`RT-14` 批量免修摸底** | 课程页提供「快速定位已知基础」入口（复用休眠唤醒摸底组件）：勾选多章 → 5–8 题高阶锚点闭卷测验（≤10 分钟）→ 通过后前置节点批量晋升 `E2 可用`（Layer 2 标注锚点推导来源）。 |
| **`RT-15` 读屏防轰炸** | 流式正文禁止挂 `aria-live`；由独立 `sr-only` `role="status"` 仅在「开始 / 停顿 >15s / 完成或中断」离散里程碑播报。 |
| **`RT-16` 长对话性能与内存** | 对话 `>40` 轮启用窗口化虚拟列表；流内手写图默认 `≤480px` 缩略图，展开工作台才加载高清原图；所有 `ObjectURL` 100% 绑定 `useEffect` 清理 `revokeObjectURL`。 |
| **`RT-17` 壳层快捷键收口** | 用全局 `ShortcutRegistry` + `useEscapeLayer` + `useImeSafeComposition` 统一替换 `OpeningShellV3`、`AgentWorkspace`、`CommandPalette`、`Sheet` 的分散键盘监听。 |
| **`RT-18` `/try` 交接真实对齐** | 登录回跳对齐 `/login?next=/opening/agent%3Fhandoff%3D<id>`，衔接既有 `/api/opening/public-try/misconception-handoff` 通道。 |

---

## 二、D16 零新增迁移：跨设备后端持久化 vs 本机瞬态分界矩阵

| 状态项 | 归属层级 | 真实持久化落点（0 新增 DB 迁移） | 跨设备行为保证 |
| :--- | :--- | :--- | :--- |
| **7 天重启分诊计划 & 当日分片** | **后端跨设备** | `/api/opening/planning/long-term/recovery` + `/card-session` | 电脑选温和重启，手机直接续刷同一日 15 项分片 |
| **课程休眠 / 唤醒诚实减记** | **后端跨设备** | `/api/opening/planning/long-term/lifecycle` | 电脑休眠课程，手机立即停止推送该课卡片 |
| **冷暂存箱（未激活候选卡）** | **后端跨设备** | `/api/opening/sources/[id]/staging` + `/api/opening/candidates` | 双端同步分诊状态与已激活队列 |
| **雅思不可变多稿历史** | **后端跨设备** | `/api/opening/writing` + `/api/opening/writing/[documentId]` | 桌面精修 Draft 2，手机随时只读复盘与对比 |
| **费曼反讲轮次与双账本回执** | **后端跨设备** | `/api/opening/courses/[id]/teachback` + `/api/opening/attempts` | 双端共享 `E1/E2/E3` 掌握状态词 |
| **当日 Snooze & WOOP 14 天冷却** | **后端跨设备** | `/api/opening/plans/day-adjustment` + `/api/opening/intervention-settings` | 电脑点「明天再做」或跳过 WOOP，手机绝不重弹 |
| **手写拍照盲转录确认与纠错** | **后端跨设备** | `/api/opening/practice/recognition` + `/api/opening/observations/regrade` | 手机拍图确认后，电脑直接展开工作台复盘 |
| **Agent 活跃流任务状态** | **后端跨设备** | `/api/opening/conversations/[id]/pending-job` + `/api/opening/agent-runs/[id]` | 刷新或换窗口可续接正在运行的推理任务 |
| **离线刷卡租约与待同步回执** | **本机缓存 + 联网对账** | IndexedDB + Web Locks + `/api/opening/review/offline-lease/reconcile` | 断网本机刷卡，联网按幂等键自动上云 |
| **未发送草稿 / PDF 像素滚动 / 3s 录音分片 / `/try` 匿名暂存** | **本机瞬态** | `SafeStorageAdapter`（IDB → `localStorage` → 内存 Map） | 刷新零丢失；无痕模式降级内存时单槽提示 |

---

## 三、全站唯一规范路由与共享原语架构

### 3.1 唯一规范路由表（严格对齐 `apps/web/src/features/opening/v3/shell/features.ts`）

| 一级导航 / 类别 | 规范路由 | 页面唯一职责 | 历史/别名兼容策略 |
| :--- | :--- | :--- | :--- |
| **今日**（Core 1） | `/opening/today` | 纯粹「1 句简报 + ≤3 张行动卡 + 48px 轻启动条 + 1 行折叠余项」 | 保留旧 `?task=` 与助手参数重定向 |
| **学习台**（Core 2） | `/opening/agent` | 统一单流画布 + 流内产物卡 + 按需右侧 `SPLIT_WORKBENCH`（禁用 `⌘J` 抽屉） | `/opening/assistant`、`/opening/suggestions` 继续重定向收敛至此 |
| **资料库**（Core 3） | `/opening/library` & `/opening/library/[id]` | 课程空间总览、PDF/照片阅读（含答案封印）、笔记、14 天 Capstone 归档 | 划词追问携带 `ctxId` 与 `spoiler_fence` 无损往返 |
| **复习（二级主闭环）** | `/opening/review`（`?tab=due\|staging\|weak`）& `/opening/review/session` | 到期刷卡（Due-Before-New）、**冷暂存箱唯一落点**、断联回归分诊、离线租约 | 废除文档中 `/library?tab=staging` 与 `/workbench?mode=review` 漂移写法 |
| **课程深学与专项** | `/opening/courses/[id]/study` · `/teachback` · `/exam` | 单元深学、费曼反讲独立入口、休眠/批量免修摸底、14 天 Capstone 交付 | 与学习台共享同一 `MasteryBadge` 与 `StudyModeBanner` |
| **设置与数据主权** | `/opening/settings`（`/learning` · `/export` · `/advanced`） | 三级隐私模式（人类语言）、一键全量导出（GB 45438）、L2 账号注销、Layer 3 诊断开关 | 100% 承接低频合规与隐私控件，0 污染前厅 |
| **公网试用与认证** | `/try` · `/login` · `/register` | 零漏斗 60 秒冷启动体验；登录后 `/login?next=/opening/agent%3Fhandoff%3D<id>` 无损交接 | 废除 `/auth/signin` 漂移写法 |

### 3.2 新增/收敛共享原语目录（全部位于 `apps/web/src/features/opening/v3/`）

1. **`v3/ui/semantic-badges.ts`**：基于现有 `v3` Tailwind v4 变量导出 `MasteryBadge`（Layer 1 四词 + 四几何图标 + `aria-label`）、`EvidenceBadge`（`✓ 已验算` / `✦ AI 辅助评语·未验算` / `⚠ 未核验`）、`StudyModeBanner`（辅助态 vs 独立验证/撤梯态 2px 顶线）与 `AiProvenanceTag`（GB 45438-2025 视觉三权分立）。
2. **`v3/ui/mastery-drawer.tsx`**：全站唯一 Layer 2 固定三段式覆盖抽屉（为什么 / 怎么提升+分钟数 / 其他操作含 2 分钟快测或批量摸底路由），全局互斥、React 19 原生 `inert` 隔离。
3. **`v3/input/keyboard-system.tsx`**：全局单一 `ShortcutRegistry`、`useEscapeLayer(EscapePriority)`（6 级单层消费）、`useOverlayFocusGuard` 与 `useImeSafeComposition`（Safari `100ms` 竞态保护）。
4. **`v3/layout/system-strip.tsx`**：全站唯一 `Single System Strip`（高度 ≤40px，自动合并离线/无痕/连接状态，杜绝 390px 顶部横幅雪崩）+ `useVisualViewport`（`--vvh` + `data-kb-open`）。
5. **`v3/storage/safe-storage.ts`**：`SafeStorageAdapter`（IndexedDB → `localStorage` → 内存 Map + 诚实提示）与 `prepareHandwritingImage`（`createImageBitmap` + `bitmap.close()`）。
6. **`assistant/stream-manager.ts`**：App Shell 级单流托管（切会话后台保流 + `BroadcastChannel('aistudy_agent_bus')` 多标签页防写冲突 + `content`/`interruption` 正交零清空 + `>15s` 心跳看门狗 + `useAutoFollowScroll` 48px 防滚动劫持 + `sr-only` 里程碑播报）。

---

## 四、修正后 CI 自动化门禁总表（PR 阻断级）

| 门禁 | 精确检查规则（零误伤版本） |
| :--- | :--- |
| **`G-01` 样式铁律** | 禁止新增 `.css`/`.scss` 文件（仅允许维护唯一全局主题变量入口）；禁止业务组件出现视觉类 `style={{}}`（`bbox` 用 `<svg viewBox>`；仅 `v3/primitives/` 下动态几何定位支持显式 `// style-lint-allow: dynamic-geometry` 白名单）。 |
| **`G-02` 禁用词扫描** | 扫描前厅文案文件，命中 5 类禁用模式（工程黑话/游戏化 PUA/虚假精确/爹味说教/黑盒报错）直接阻断。 |
| **`G-03` 回复动作上限** | 断言 `[data-testid="assistant-primary-actions"]` 默认可见核心动作按钮 **`≤ 3`**（`···` 溢出触发器至多 1 个，独立于轨迹胶囊与内嵌产物卡）。 |
| **`G-04` 顶栏与分栏上限** | 1440px 顶栏直接可见控件 `≤ 4`、主视口内容栏 `≤ 2`（开工作台时左导航自动折叠）；390px 顶栏 `≤ 3`、内容栏 `= 1`、整页 `scrollWidth <= 390`、系统状态条高度 `≤ 40px`、核心热区 `≥ 44px/48px`。 |
| **`G-05` 无障碍与键盘** | 所有纯图标按钮必含 `aria-label`；覆盖层采用 React 19 `inert` + 关闭焦点归还；流式文本禁止直接挂 `aria-live`；输入组件 100% 接入 `useImeSafeComposition`。 |
| **`G-06` 合规与数据主权** | Markdown / PDF / Web Share 导出必含 GB 45438-2025 显隐双标识；设置页 DOM 零底层隐私枚举字符串；L2 注销含导出前哨与短语确认。 |
| **`G-07` 动效与 D16** | 禁止 `animate-bounce`/`animate-ping`/`shadow-lg+`/超 `200ms` 过渡，所有过渡配 `motion-reduce`；CI 校验 `0` 个新增 `0118+` 数据库迁移文件。 |

---

## 五、真实仓库文件级 Phase 1 → Phase 2 实施蓝图

### Phase 1：打透核心痛点（Agent 单流合一 + Today 纯粹简报 + v4.6 核心闭环 + 键盘/存储底座）
1. **底座与壳层收口**
   - 新增 `features/opening/v3/input/keyboard-system.tsx`、`v3/ui/semantic-badges.ts`、`v3/ui/mastery-drawer.tsx`、`v3/layout/system-strip.tsx`、`v3/storage/safe-storage.ts`。
   - 改造 `features/opening/shell/opening-shell-v3.tsx` 与 `v3/shell/app-shell.tsx`：接入统一 `ShortcutRegistry` / 6 级 `Escape` 栈、单槽 `SystemStrip`、`/opening/agent` 自动禁用 `⌘J` `AssistantDrawer`、`SPLIT_WORKBENCH` 开启时自动将左侧导航折叠至 `compact`。
2. **后端真规划打通（0 新迁移）**
   - 升级 `apps/web/src/lib/server/super-agent/`（`step-planner.ts` / `super-agent-executor.ts`）：以真实 LLM 工具规划替代 5 条硬编码正则（保留确定性规则兜底），绑定 `conversationId` 使产物卡作为消息原生段落嵌入同一会话流。
3. **`/opening/agent` 极简统一重构**
   - 重构 `features/opening/assistant/agent-workspace.tsx`、`assistant-view.tsx`、`composer.tsx`、`message-actions.tsx`、`ai-response.tsx`：移除「对话深挖 / 多步编排」模式切换；清除常驻正则概念芯片/互动听讲/脉络图噪音条；落地主操作栏 `≤3` + `···`、`≤36px` 轨迹胶囊、`StreamManager`（保流 + 多标签广播 + 零清空断流 + 防滚动劫持）、流内 `Inline Artifact`（盲测卡/候选卡/费曼反讲卡/手写 3 步盲转录 SVG `bbox` 卡）与右侧按需 `SPLIT_WORKBENCH`（`ArtifactContextBridge`）。
4. **`/opening/today` 彻底剥离重型聊天框**
   - 改造 `app/(opening)/opening/today/page.tsx`：解除对 `<SuperAgentWorkspace mode="today" />` 的错误挂载，落地全新纯粹 `features/opening/planning/today-briefing-workspace.tsx`（1 句简报 + 确定性 `≤3` 张 `TodayActionCard` + 48px 轻启动条直达 `/opening/agent?intake=` + 1 行折叠余项 + 乐观完成无闪烁回环）。
5. **零漏斗 `/try` 对齐**
   - 改造 `app/try/` 冷启动首屏为「1 句导语 + 全画布 Dropzone 输入框 + 3 张双旗舰真实样本卡」，交接对齐 `/login?next=/opening/agent%3Fhandoff%3D<id>`。

### Phase 2：全站一致性收口（双旗舰深度工作台 + 复习债阻断 + 合规导出）
1. **复习与防雪崩（`/opening/review`）**：改造 `features/opening/review/review-hub.tsx`、`mixed-review-view.tsx`、`offline-lease-bar.tsx`，统一落地冷暂存箱（`?tab=staging`）、Due-Before-New + 30% 平静节奏条、断联 ≥7 天 3 选 1 无愧疚重启分诊卡（接 `/planning/long-term/recovery`，分母严格隔离）、休眠与 5 分钟摸底抽检（接 `/planning/long-term/lifecycle`）。
2. **双旗舰专项工作台**：在 `SPLIT_WORKBENCH` 内统一承载 PDF 答案封印阅读器（`features/opening/library/`）、雅思不可变多稿原地 Diff + 5-gram 参考卡隔离（接 `/api/opening/writing`）、3s 分片保片口语录音器（升级 `assistant/use-web-audio-recorder.ts` 与 `audio-record-button.tsx`，锁定 `acousticEngine: "none"` 诚实边界）与 14 天 Capstone 交付归档。
3. **课程深学与合规设置**：向 `features/opening/courses/`、`teaching/` 推广 `MasteryBadge` / `StudyModeBanner` / 批量免修摸底与反鸡汤 WOOP 微卡；在 `app/(opening)/opening/settings/` 收口三级隐私人类语言说明、GB 45438-2025 双标识导出管线（`api/exports/markdown`、`api/opening/share`、`api/backups/export`）与无暗黑模式 L2 账号注销。
