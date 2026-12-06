<!--
- Model: 4 Neon
-->

---

### 第 2 轮严格复审报告

本次逐行复核了第 1 轮修复涉及的 21 个前端源码与测试文件（含新增 `lib/clipboard.ts`），共发现 **4 个真实 P1 级回归/联动缺陷**（0 个 P0），其余文件未发现新的 P0/P1 运行时问题。

---

#### `[R2B-01][P1]` `useMaterialLibrary` 中 `load()` 与 `refresh()` 并发竞态导致 `loading` / `refreshing` 永久卡死为 `true`
- **精确文件与行号**：`apps/web/src/features/opening/library/use-material-library.ts:24-46`
- **现象与触发**：
  1. 组件挂载或手动触发 `load()` 调用 `executeRefresh(true)`（`sequence = 1`），此时 `loading` / `refreshing` 为 `true`。
  2. 在 `sequence = 1` 尚未返回期间，若任意操作（如上传完成、批量整理、新建课程或外部调用 `refresh()`）触发了 `refresh()`（即 `executeRefresh(false)`），`requestSequence.current` 递增为 `2`。
  3. 当 `sequence = 1` 结束进入 `finally` 时，因 `sequence !== requestSequence.current`（`1 !== 2`），跳过 `setLoading(false); setRefreshing(false)`。
  4. 当 `sequence = 2` 结束进入 `finally` 时，虽然 `sequence === requestSequence.current`，但因 `withLoadingState` 为 `false`，同样跳过 `setLoading(false); setRefreshing(false)`。
  5. 最终 `loading` 和 `refreshing` 永久停留在 `true`，页面一直处于加载/刷新态。
- **根因与最小修复**：
  - **根因**：第 1 轮将 `setLoading(false); setRefreshing(false)` 收敛到 `executeRefresh` 的 `finally` 中时，额外加上了 `withLoadingState &&` 条件，导致后发的 `refresh()` 取代先发的 `load()` 后无人复位加载态。
  - **最小修复**：在 `use-material-library.ts:37` 移除 `withLoadingState &&`，只要当前结束的是最新序号请求即复位状态：
    ```ts
    if (mounted.current && sequence === requestSequence.current) {
      setLoading(false); setRefreshing(false);
    }
    ```

---

#### `[R2B-02][P1]` `AgentWorkspace` 的 `⌘K / Ctrl+K` 被外层 `OpeningShellV3` 彻底截获失效，且自由探索弹窗缺少 `data-state="open"` 导致双弹窗叠加与专注模式误退出
- **精确文件与行号**：
  - `apps/web/src/features/opening/assistant/agent-workspace.tsx:121-131`
  - `apps/web/src/features/opening/shell/opening-shell-v3.tsx:61-82`
  - `apps/web/src/features/opening/assistant/free-explore/command-palette.tsx:157-162`
  - `apps/web/src/features/opening/assistant/free-explore/mindscape-modal.tsx:84-88`
- **现象与触发**：
  1. **工作区 `⌘K` 完全失效**：`OpeningShellV3` 在 `document` 上注册 `keydown`（`opening-shell-v3.tsx:70`），冒泡顺序早于 `AgentWorkspace` 注册在 `window` 上的 `keydown`（`agent-workspace.tsx:130`）。第 1 轮在 `agent-workspace.tsx:123` 新增 `if (event.defaultPrevented || ...) return;` 后，在 `/opening/agent` 页面按下 `⌘K / Ctrl+K` 时，`OpeningShellV3` 先执行 `event.preventDefault()` 并打开全局搜索命令面板，`AgentWorkspace` 的工作区命令面板永远无法通过快捷键触发。
  2. **双弹窗叠加**：`free-explore/command-palette.tsx` 与 `mindscape-modal.tsx` 仅设置了 `role="dialog" aria-modal="true"`，未设置 `data-state="open"`；而 `OpeningShellV3`（`opening-shell-v3.tsx:66`）仅检测 `dialog[open]:not([data-study-companion]),[role="dialog"][data-state="open"]`。因此即便通过按钮打开了工作区 `CommandPalette` 或 `MindScapeModal`，此时按 `⌘K / Ctrl+K` 仍会在其上方叠加打开壳层全局 `CommandPalette`。
  3. **专注模式误退出**：处于 `focusMode` 时若打开了工作区 `CommandPalette` 或 `MindScapeModal`，按 `Escape` 会先命中更早注册在 `window` 上的 `OpeningShellV3` `handleEscape`（`opening-shell-v3.tsx:76-80`，此时 `event.defaultPrevented` 为 `false` 且 `querySelector` 未命中无 `data-state="open"` 的弹窗），导致关闭弹窗的同时误退出专注模式。
- **根因与最小修复**：
  - **根因**：两层快捷键监听目标（`document` vs `window`）优先级与模态选择器契约（`[role="dialog"][aria-modal="true"]` vs `[role="dialog"][data-state="open"]`）不一致。
  - **最小修复**：
    1. 为 `free-explore/command-palette.tsx:157` 与 `mindscape-modal.tsx:84` 的 `role="dialog"` 容器补齐 `data-state="open"`，同时在 `opening-shell-v3.tsx:66,77` 的选择器中补充 `[role="dialog"][aria-modal="true"]`。
    2. 统一 `AgentWorkspace` 与 `OpeningShellV3` 的 `⌘K` 接管顺序：例如将 `agent-workspace.tsx:130` 改为 `document.addEventListener("keydown", onKeyDown, true)`（capture 阶段先于 `OpeningShellV3` 冒泡监听执行并调用 `event.preventDefault()`），或在 `OpeningShellV3` 中检测存在工作区级命令面板宿主标记时让出 `⌘K`。

---

#### `[R2B-03][P1]` `LibraryView` 从 `?tab=materials` 路由切回默认 `/opening/library` 时标签页无法回退到 `"notes"`
- **精确文件与行号**：`apps/web/src/features/opening/library/library-view.tsx:45-53`
- **现象与触发**：
  1. 用户先进入 `/opening/library?tab=materials`（此时 `selected === "materials"`）。
  2. 用户通过侧边栏或链接客户端导航到默认 `/opening/library`（`tab` 变为 `undefined`，`initialOpen` 为 `null`，且无材料筛选参数）。
  3. 界面仍停留在「材料」标签页，未切回默认的「笔记」标签页，导致 URL 与当前展示标签页脱节。
- **根因与最小修复**：
  - **根因**：第 1 轮为消除 SSR 水合差异重写该 `useEffect` 时，只处理了 `tab === "materials" || tab === "notes"` 以及存在材料筛选条件时切到 `"materials"`，遗漏了默认回退到 `"notes"` 的 `else` 分支。
  - **最小修复**：在 `library-view.tsx:50-52` 补全 `else` 分支（`changeTab` 仅调用 `history.replaceState` 不会触发此 effect 重跑，不影响用户手动切 tab）：
    ```tsx
    setSelected(
      Boolean(initialOpen) || (hasMaterialFilter ?? hasMaterialFilterInLocation())
        ? "materials"
        : "notes",
    );
    ```

---

#### `[R2B-04][P1]` `MindScapeModal` 将焦点保存/恢复与 `onClose` 依赖耦合在同一 `useEffect`，父组件重渲染时持续抢夺焦点
- **精确文件与行号**：`apps/web/src/features/opening/assistant/free-explore/mindscape-modal.tsx:24-62`
- **现象与触发**：当 `MindScapeModal` 打开且父组件因任意状态变化（如流式消息更新、计数刷新、计时器等）重渲染并传入新的 `onClose` 内联函数引用时，`useEffect([open, onClose])` 会执行 cleanup，先将焦点强行恢复到弹窗外的 `previousFocusRef`，再重新执行 effect 并通过 `requestAnimationFrame` 将焦点拉回右上角关闭按钮 `closeButtonRef`，打断用户当前在弹窗内的键盘导航。
- **根因与最小修复**：
  - **根因**：与同轮修复的 `CommandPalette`（`command-palette.tsx:88-101`）和 `PageFeedbackDrawer`（`page-feedback-drawer.tsx:358-374`）不同，`MindScapeModal` 将焦点保存/聚焦/恢复与依赖 `onClose` 的键盘监听合并在了同一个 `useEffect` 中。
  - **最小修复**：将焦点管理拆分为独立 `useEffect(..., [open])`，或用 `onCloseRef` 持有最新回调并使该 `useEffect` 仅依赖 `[open]`。

---

### 其余已复核无新 P0/P1 问题的范围
- `assistant-view.tsx`（独立 `AbortController`、`!saved.dispatched` 兜底清除 `pending`、`prepareUnknownQuestion` 隐私分支与草稿同步）
- `exploration-parser.ts`、`lecture-player.tsx`、`message-list.tsx`、`free-explore-side-slot.tsx`（代码块分块、原始 Markdown 渲染、`disabled` 透传、IME 与 `Escape` 防护）
- `mixed-review-view.tsx`、`review-hub.tsx`、`weak-points.tsx`（`refreshInFlightRef` 防重入与后台刷新不闪烁、`dueCardsCleared` 触发暂存箱刷新、`storage()` 异常兜底与纯函数状态更新）
- `account-menu.tsx`、`focus-timer.tsx`、`page-feedback-drawer.tsx`、`page-feedback-drawer.test.tsx`、`practice-draft-recovery.tsx`、`share-pitfall-button.tsx`、`lib/clipboard.ts`（单 Drawer 实例解耦、`logoutError` 展示与清理、`FocusTimer` 跨弹窗 `Escape` 判定、非 HTTPS 剪贴板降级与延迟 `revokeObjectURL`）
- `inline-attempt.tsx`（`hintRestoring` 清理复位、`compare` 过期记录与空 `observation` 守卫、IME `Enter` 修复与空技能编辑器自动展开）
