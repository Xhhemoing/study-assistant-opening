<!--
- Model: 4 Neon
-->

---

1. **非 HTTPS 与存储受限环境存在硬阻断**：离线租约强依赖仅限安全上下文的 `navigator.locks` 导致 HTTP 环境整条链路锁死，易错点页在 `try/catch` 外直读 `window.localStorage` 会在隐私/禁用存储模式下直接崩溃。
2. **复习中心存在多处真实状态死锁与丢状态缺陷**：离线卡包刷新失败未回滚 `replacementPending`、离线重试 `duplicate` 漏通知限时复习、清完到期卡后暂存新卡箱永不解锁，以及连续复习切窗刷新直接卸载答题卡片。
3. **教学作答与知识库存在输入法破坏及异步竞态**：作答表单对输入法合成态 `Enter` 误调 `preventDefault()`、非诊断模式下空技能标签导致提交死锁，另有 `hintRestoring` 永久卡死、`compare()` 无守卫回写及材料库筛选清零被踢回笔记页。

- **[B3-01][P0] 离线租约强依赖 Web Locks API，非 HTTPS 环境下离线复习与同步全部锁死**
  - **位置**：`apps/web/src/features/opening/review/offline-lease-storage.ts:37-49`（`return typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";`）及 `apps/web/src/features/opening/review/offline-lease-bar.tsx:81,104,350-353,366`（`const writesLockedOut = locksAvailable === false;`）
  - **现象与触发**：在非 HTTPS（如局域网 IP）访问时，`navigator.locks` 为 `undefined`，`writesLockedOut` 恒为 `true`，导致“下载离线卡包”、“开始离线复习”、卡片评分和“同步离线记录”按钮全部禁用，底层 `withOfflineLeaseBundleLock` 也直接 reject，整条离线链路不可用。
  - **根因与最小修复**：Web Locks API 仅在安全上下文可用。`navigator.locks?.request` 缺失时应降级为同标签页 Promise 串行队列（辅以 `localStorage` 租约锁或仅提示单页模式），而不是直接锁死全部操作。

- **[B3-02][P0] 教学作答表单对输入法合成态 `Enter` 调用 `preventDefault()`，阻断中文/CJK 选词确认**
  - **位置**：`apps/web/src/features/opening/teaching/inline-attempt.tsx:385-391`（`if (event.nativeEvent.isComposing || event.keyCode === 229) { event.preventDefault(); return; }`）
  - **现象与触发**：学生在作答框内使用拼音/日文等输入法时，按 `Enter` 确认输入法候选词或提交原始字母会被 `preventDefault()` 拦截，导致输入法合成无法正常上屏。
  - **根因与最小修复**：表单仅在 `Ctrl/Cmd + Enter` 时触发 `requestSubmit()`，对合成态调用 `preventDefault()` 反而吞掉了 IME 原生按键。改为 `if (event.nativeEvent.isComposing || event.keyCode === 229) return;`。

- **[B3-03][P1] 离线卡包重下失败未回滚 `replacementPending`，已有有效离线卡包被永久暂停**
  - **位置**：`apps/web/src/features/opening/review/offline-lease-bar.tsx:131-141,175-183,198-203`（`const paused = setOfflineLeaseReplacementPending(identity, existing.lease.leaseId, true);` / `catch { ... setBundle(loadOfflineLeaseBundle(identity)); }`）
  - **现象与触发**：本地已有可用卡包时点击重新下载，若遇到网络中断、15 秒超时或 5xx，`replacementPending: true` 会持久留在 `localStorage`，使“开始离线复习”永久禁用；后续重试若遇 `403` 或 `no_due_cards`，因 `hadPlayableExisting` 已为 `false`，旧卡包也再无法自动解冻。
  - **根因与最小修复**：`download()` 仅在 `403`/`no_due_cards` 且首次暂停时回滚标志，遗漏了 `catch` 与二次重试路径。应在确认未替换或请求失败时提供回滚 `setOfflineLeaseReplacementPending(..., false)` 或显式“恢复旧卡包”操作。

- **[B3-04][P1] 离线同步重试返回 `duplicate` 时漏传卡 ID，限时复习会话重复出题**
  - **位置**：`apps/web/src/features/opening/review/offline-lease-bar.tsx:282-285`（`if (result.appliedCount || result.duplicate.length) { const settledCardIds = [...new Set(result.settled.map(entry => entry.cardId))]; onSynced(settledCardIds); }`）
  - **现象与触发**：离线同步首次因网络超时未拿到响应、用户重试后，服务端已落库卡片全部落在 `result.duplicate` 而 `result.settled` 为空；此时 `onSynced([])` 传入空数组，进行中的 `BudgetCardSession` 不会排除这些卡片，导致用户重复复习已同步卡片。
  - **根因与最小修复**：第 282 行已检测 `result.duplicate.length`，但第 283 行仅映射了 `result.settled`。将第 283 行改为 `[...new Set([...result.settled, ...result.duplicate].map(entry => entry.cardId))]`。

- **[B3-05][P1] 刷完到期卡片后未刷新暂存新卡箱，“纳新今日卡片”按钮在卡片页永久锁死**
  - **位置**：`apps/web/src/features/opening/review/review-hub.tsx:94-107,202,205,208`（`useEffect(..., [sessionFetch, revision])` / `<CardReviewView ... onRemainingChange={setRemainingCards} ... />`）
  - **现象与触发**：存在到期积压时暂存新卡箱因 `due_backlog_must_clear_first` 禁用按钮；用户在“记忆卡片”页刷完所有到期卡（`remainingCards === 0`）后，`stagingSummary` 不会重新拉取，按钮依旧禁用且提示仍有到期积压，且该标签页无刷新按钮，只能整页刷新浏览器。
  - **根因与最小修复**：`GET /api/cards` 仅依赖 `revision`，完成卡片复习未触发其刷新。应在 `remainingCards === 0` 或收到卡片评分完成/队列清空事件时重新拉取 `/api/cards` 更新 `stagingSummary`。

- **[B3-06][P1] 连续复习切回窗口触发阻塞加载，强制卸载进行中卡片并可能无限 loading**
  - **位置**：`apps/web/src/features/opening/review/mixed-review-view.tsx:41-49,57-60,113,116`（`setLoading(true);` / `window.addEventListener("focus", onFocus); document.addEventListener("visibilitychange", onVisible);` / `{loading ? <LoadingRows ... /> : ... <CardReviewView ... />}`）
  - **现象与触发**：用户在连续复习中展开答案或思考时，切出再切回标签页会连续触发 `visibilitychange` 和 `focus` 发出双请求，并立即 `setLoading(true)` 卸载 `<CardReviewView>`，丢失当前展开状态；若请求期间 `!stillOwned()` 成立，第 46 行提前 `return` 跳过 `setLoading(false)`，导致界面卡死在加载态。
  - **根因与最小修复**：后台刷新复用了首屏阻塞 `loading` 状态且未合并事件。拆分为首屏 `initialLoading` 与非阻塞 `refreshing`（已有 `sources` 时不卸载子组件），并在 `!stillOwned()` 分支显式 `setLoading(false)`。

- **[B3-07][P1] 易错点页在 `try/catch` 外部直读 `window.localStorage`，存储受限时直接崩溃**
  - **位置**：`apps/web/src/features/opening/review/weak-points.tsx:12,19,29-34`（`const storage = () => (typeof window === "undefined" ? null : window.localStorage);` / `setCauses(readCauses(storage()));`）
  - **现象与触发**：在禁用本地存储/Cookie 或受限隐私模式下，读取 `window.localStorage` getter 本身即抛 `SecurityError`，由于调用在 `readCauses`/`writeCauses` 的 `try/catch` 之外，打开易错点页或点击错因标签会直接触发未捕获异常崩溃。
  - **根因与最小修复**：`storage()` 未包裹异常捕获，且 `writeCauses` 混在 `setCauses` 更新函数内执行。将 `storage()` 包入 `try { ... } catch { return null; }`，并将持久化写入移出 state updater。

- **[B3-08][P1] 通过筛选链接进入知识库材料页后，清除筛选或切“全部原件”会被踢回“笔记”页**
  - **位置**：`apps/web/src/features/opening/library/library-view.tsx:33-34,46`（`const preferMaterials = Boolean(initialOpen) || (hasMaterialFilter ?? hasMaterialFilterInLocation());` / `useEffect(() => setSelected(selectedTab(tab, preferMaterials)), [tab, preferMaterials]);`）
  - **现象与触发**：用户通过不含 `tab` 的筛选链接（如 `?courseId=xxx` 或 `?q=xxx`）进入材料页后，点击“全部原件”或“清除筛选”清空 URL 筛选参数并触发重渲染，`hasMaterialFilterInLocation()` 由 `true` 变为 `false` 且 `tab` prop 仍为 `undefined`，第 46 行 `useEffect` 立刻将标签强切回 `"notes"`；同时渲染期读 `window.location.search` 也会引发 SSR/CSR 水合不一致。
  - **根因与最小修复**：`preferMaterials` 在每次渲染重算并驱动 `useEffect` 覆盖当前标签。改为仅在初始化或明确 `tab`/`initialOpen` prop 变化时同步 `selected`，不在 URL 筛选清空时反向切换标签。

- **[B3-09][P1] 材料库并发 `load()` 竞态导致提前关闭 `loading`/`refreshing` 并误闪空态**
  - **位置**：`apps/web/src/features/opening/library/use-material-library.ts:24-40`（`if (!mounted.current || sequence !== requestSequence.current) return;` / `finally { if (mounted.current) { setLoading(false); setRefreshing(false); } }`）
  - **现象与触发**：首屏 `load()` 与手动“刷新状态”或粘贴讲解触发的 `load()` 重叠时，旧请求虽在 `refresh()` 中被序号拦截，但 `load()` 的 `finally` 未校验序号，会提前将 `loading` 和 `refreshing` 设为 `false`，在新请求返回前闪现空列表并误触发 `onEmptyChange(true)`。
  - **根因与最小修复**：`load()` 的状态收尾缺少请求序号判断。在 `load()` 内记录当前 `sequence`（或让 `refresh()` 仅在 `sequence === requestSequence.current` 时复位状态），避免过期请求提前结束加载态。

- **[B3-10][P1] 教学作答非诊断模式隐藏技能输入框，技能标签为空时提交与准备永久死锁**
  - **位置**：`apps/web/src/features/opening/teaching/inline-attempt.tsx:394-401,420,464`（`{diagnostics ? <details ...><input ... value={skillLabel} ... /></details> : null}` / `disabled: ... || !skillLabel.trim() || ...`）
  - **现象与触发**：普通用户默认 `diagnostics === false`，界面不渲染技能输入框；若题目上下文缺失技能名或草稿曾清空技能名导致 `skillLabel` 为空，用户写完答案后“提交”和“准备本题”按钮均永久禁用，且无任何入口或错误提示。
  - **根因与最小修复**：提交强校验依赖了隐藏字段。当 `!skillLabel.trim()` 时强制展示技能输入控件，或在提交/准备时回退使用 `prompt.trim().slice(0, 200)` 兜底。

- **[B3-11][P1] 教学提示恢复中途状态切换导致 `hintRestoring` 永不复位，提示区无限 loading**
  - **位置**：`apps/web/src/features/opening/teaching/inline-attempt.tsx:194-207,461,465`（`if (!ready || restoring || restoreFailed || draftConflict || !attempt) return;` / `.finally(() => { if (active) setHintRestoring(false); })`）
  - **现象与触发**：`readReleasedTeachingHints` 请求在途时，若 `restoring`、`restoreFailed` 或 `draftConflict` 变更触发 cleanup（`active = false`），旧请求的 `finally` 跳过 `setHintRestoring(false)`；随后新 effect 命中第 195 行直接 `return`，`hintRestoring` 永久卡在 `true`，一直显示“正在读取已查看的提示…”并禁用下一级提示按钮。
  - **根因与最小修复**：提前返回与清理阶段均未复位 `hintRestoring`。在第 195 行提前 `return` 前及 effect 清理函数中显式调用 `setHintRestoring(false)`。

- **[B3-12][P1] 教学自对照 `compare()` 缺少卸载与记录 ID 守卫，旧请求回写污染父级状态**
  - **位置**：`apps/web/src/features/opening/teaching/inline-attempt.tsx:325-342`（`const result = await client.reviseObservation(input); if (result.observation) updatedObservation(result.observation); setChecked(true);`）
  - **现象与触发**：点击“我答对了/我答错了”后，若请求返回前当前观测记录已被重评/修订更新（`currentRecordId.current` 变化）或组件已卸载，`compare()` 仍会调用 `updatedObservation` 触发 `context.onObservationReady` 用旧数据覆盖父组件，且即使未返回 `observation` 也强行置 `checked = true`。
  - **根因与最小修复**：与同文件其他异步动作相比漏掉了生命周期与目标守卫。在 `await` 后增加 `if (!mounted.current || currentRecordId.current !== recorded.id) return;`，且仅在存在有效 `result.observation` 时更新 `checked`。
