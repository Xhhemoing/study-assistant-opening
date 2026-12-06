<!--
- Model: 4 Neon
-->

---

本次审计在主工作区、会话提交管线及 Free-Explore 模块中共核实 **1 个 P0 级**与 **8 个 P1 级**真实运行时缺陷。最严重风险在于 `AssistantView` 提交流程中存在 `pending` 永久锁死路径，且共享会话读取器的取消操作会跨副作用误杀正在进行的初始化或轮询请求。Free-Explore 模块在命令面板检索、互动讲解公式/代码块渲染、思维图谱 SVG 布局及多模态框键盘焦点管理上均存在明确的功能失效与无障碍断裂。

**[B2-01][P0] `submitRequest` 在获取会话 ID 失败时漏置 `pending = false`，导致界面永久卡死且无法取消**
- **位置**：`apps/web/src/features/opening/assistant/assistant-view.tsx:1277, 1351-1354, 1450-1457, 1101`
  ```tsx
  // 1277
  setPending(true);
  // 1351-1354
  const id = options?.gradedAttempt
    ? await gradedExplanation.prepareConversation(input.clientKey, ensureConversation, () => saved.stopRequested)
    : await ensureConversation();
  if (!id || saved.stopRequested) return { accepted: false };
  // 1454-1457 (finally)
  if (saved.stopRequested && !saved.dispatched) {
    setPending(false);
    setPendingHint("已停止，提问尚未发送。");
  }
  ```
- **现象与触发**：在批改作答讲解（`gradedAttempt: true`）等路径下，若 `prepareConversation` 未抛错但返回空/假值 `id`（且用户未点击停止），提交提前返回后输入框与操作栏永久锁死在 `pending` 等待态；点击「停止/取消」因 `savedSubmission.current` 已清空、`activeJobId` 为 `null` 且 `privacy === "saved"`（1101 行直接 `return`），用户无法解除锁定，只能刷新页面。
- **根因与最小修复**：`finally` 仅在 `saved.stopRequested && !saved.dispatched` 时调用 `setPending(false)`，遗漏了 `!saved.dispatched && !saved.stopRequested`（即未发请求即提前返回）的分支。在 `finally` 中将条件放宽为 `if (!saved.dispatched) { setPending(false); if (saved.stopRequested) setPendingHint("已停止，提问尚未发送。"); }`，或在 1354 行 `!id` 分支先执行 `setPending(false)` 后返回。

**[B2-02][P1] `gradedExplanation` 恢复副作用清理时误杀共享 `conversationReader`，且缺失 `AbortSignal` 引发异步回写竞态**
- **位置**：`apps/web/src/features/opening/assistant/assistant-view.tsx:403, 917-936`
  ```tsx
  // 403
  const conversationReader = useMemo(() => createConversationReader(api), [api]);
  // 930-935
  void refreshConversation(id).then(ok => {
    if (active && ok) setConversationId(id);
  }).catch(() => { ... });
  return () => { active = false; conversationReader.cancel(); };
  ```
- **现象与触发**：当 `reload` 递增或 `gradedExplanation` 状态切换触发该 `useEffect` 清理时，正在进行的主初始化拉取（874/889/901 行）或作业轮询恢复（951 行）会被意外中止；同时因未传 `AbortSignal`，`refreshConversation` 内部后续的 `api.getPendingJob`（735 行）和 `api.listTurns`（763 行）在清理后仍可能继续执行并回写旧状态。
- **根因与最小修复**：组件内所有读取路径共用同一个 `conversationReader` 实例，局部 effect 清理直接调用 `conversationReader.cancel()` 会波及其他并发调用方。改为在该 effect 内创建局部 `const controller = new AbortController()`，调用 `refreshConversation(id, controller.signal)`，并在清理函数中执行 `controller.abort()`，移除此处的 `conversationReader.cancel()`。

**[B2-03][P1] 临时对话模式下触发未知轮次恢复，输入框草稿被清空且临时分支草稿被污染**
- **位置**：`apps/web/src/features/opening/assistant/assistant-view.tsx:505-513, 1545-1551`
  ```tsx
  // 1549-1551
  setDraft(next);
  changePrivacy("saved");
  draftStore.write(draftScope, next);
  // 508-511 (changePrivacy)
  branchDrafts.current[privacy] = draftRef.current;
  const restored = branchDrafts.current[next];
  setPrivacy(next); setDraftState(restored); draftRef.current = restored; draftEdited.current = true;
  ```
- **现象与触发**：用户处于「临时对话」（`privacy === "ephemeral"`）时，点击未知轮次提示条（`UnknownTurnNotice`）的「带回原问题」按钮，确认后输入框中的原问题瞬间消失（被旧的保存模式草稿覆盖），而原本写在临时模式里的草稿反而被原问题覆写，且页面状态与 `draftStore` 持久化内容不一致。
- **根因与最小修复**：`prepareUnknownQuestion` 先调用 `setDraft(next)` 更新 `draftRef.current`，再调用 `changePrivacy("saved")`，后者将 `draftRef.current` 存进 `branchDrafts.current.ephemeral` 并用 `branchDrafts.current.saved` 覆盖 `draft` 状态。调整执行顺序：先执行 `changePrivacy("saved")`，再更新 `branchDrafts.current.saved = next` 并调用 `setDraft(next)`（或直接写入 `draftState` 与 `draftStore`）。

**[B2-04][P1] `AgentWorkspace` 未同步 URL 中的 `?conversation=` 变更，同路由导航与浏览器前进/后退时视图与地址栏脱节**
- **位置**：`apps/web/src/features/opening/assistant/agent-workspace.tsx:132, 139-148`
  ```tsx
  const [selection, setSelection] = useState<Selection>({ id: initialConversationId, key: 0, context: initialContext, error: initialContextError });
  // 139-148
  const searchParamsKey = searchParams?.toString() ?? "";
  useEffect(() => {
    const run = searchParams?.get("run");
    const nextRunId = run && validConversationId(run) ? run : null;
    const nextMode: AgentWorkspaceMode = searchParams?.get("mode") === "super" || Boolean(nextRunId) ? "super" : "chat";
    ...
    setMode(nextMode);
  }, [searchParamsKey]);
  ```
- **现象与触发**：在已打开 `/opening/agent` 的情况下，用户通过站内链接跳转 `/opening/agent?conversation=<新ID>` 或点击浏览器前进/后退切换历史会话时，地址栏参数已变，但工作区主体与侧栏高亮仍停留在旧会话，无法加载目标会话。
- **根因与最小修复**：Next.js App Router 同路由查询参数变化不会卸载重挂组件，`selection` 仅在初始 `useState` 读取了一次 `initialConversationId`，`searchParamsKey` 副作用只处理了 `mode` 和 `run`。在该 `useEffect` 中补充读取 `const paramConv = searchParams?.get("conversation")`，经 `validConversationId` 校验后若与 `selectionRef.current.id` 不一致且处于 `chat` 模式，则递增 `key` 同步更新 `selection` 与 `current`。

**[B2-05][P1] `CommandPalette` 先截断前 8 条再按关键词过滤且未按更新时间排序，导致历史会话搜索失效**
- **位置**：`apps/web/src/features/opening/assistant/free-explore/command-palette.tsx:55-68`、`apps/web/src/features/opening/assistant/agent-workspace.tsx:406`
  ```tsx
  // agent-workspace.tsx:406
  conversations={rows ?? []}
  // command-palette.tsx:55-68
  const recent: CommandItem[] = conversations.slice(0, 8).map(row => ({ ... }));
  const needle = query.trim().toLocaleLowerCase();
  return [...actions, ...recent].filter(item => !needle || ...);
  ```
- **现象与触发**：用户按 `⌘K` 打开命令面板并输入较早历史会话的标题关键词，面板提示「没有匹配的历史或动作」，即使该会话在左侧历史列表中存在；且无关键词时展示的 8 条会话不保证按最近更新排序。
- **根因与最小修复**：外层传入了未排序的 `rows`，面板内部又在 `.filter()` 之前执行了 `.slice(0, 8)`，直接丢弃了第 9 条及之后的所有会话。改为先按 `updatedAt` 降序排序（或复用 `filterConversations(conversations, query)`），过滤匹配后再对会话分组执行 `.slice(0, 8)` 限制展示数量。

**[B2-06][P1] `CommandPalette` 键盘 `Enter` 劫持聚焦按钮且无焦点陷阱，与 `Cmd+K` / `MindScapeModal` 发生多层 `Escape` 穿透**
- **位置**：`apps/web/src/features/opening/assistant/free-explore/command-palette.tsx:86-110`、`apps/web/src/features/opening/assistant/agent-workspace.tsx:121-130`、`apps/web/src/features/opening/assistant/free-explore/mindscape-modal.tsx:20-27`
  ```tsx
  // command-palette.tsx:99-105
  } else if (event.key === "Enter" && items.length > 0) {
    const chosen = items[Math.min(activeIndex, items.length - 1)];
    if (chosen && !isItemDisabled(chosen)) {
      event.preventDefault();
      onClose();
      chosen.run();
    }
  }
  // mindscape-modal.tsx:22-24
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  };
  ```
- **现象与触发**：(1) 在命令面板中按 `Tab` 将焦点移到右上角关闭按钮 `X` 或其他条目后按 `Enter`，会误执行当前高亮项 `items[activeIndex]`（如新建对话）而非触发聚焦按钮；(2) `CommandPalette` 与 `MindScapeModal` 均无焦点陷阱与关闭后焦点恢复，`Tab` 会穿透到底层页面；(3) 打开 `MindScapeModal` 后按 `⌘K`（未判断已有模态框及 IME `isComposing`）会叠加同级 `z-50` 命令面板，此时按 `Escape` 会导致两个弹窗同时关闭。
- **根因与最小修复**：(1) `CommandPalette` 仅在 `document.activeElement === inputRef.current` 时由全局 `Enter` 触发 `chosen.run()`，并把 `keydown` 绑定在对话框容器或使用 `stopPropagation`，同时补充 `Tab` 焦点循环与关闭回焦；(2) `agent-workspace.tsx:123` 增加 `if (event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;`；(3) `mindscape-modal.tsx:23` 检查 `if (event.defaultPrevented) return; event.preventDefault(); onClose();`，并在打开时聚焦对话框内首个可聚焦控件、关闭时恢复原焦点。

**[B2-07][P1] `exploration-parser` 误剥离代码块与数学乘号，且 `LecturePlayer` 纯文本渲染导致公式/表格损坏**
- **位置**：`apps/web/src/features/opening/assistant/free-explore/exploration-parser.ts:51-62, 117-120, 171, 188`、`apps/web/src/features/opening/assistant/free-explore/lecture-player.tsx:129`
  ```ts
  // exploration-parser.ts:51-61
  function stripMarkdown(input: string): string {
    return input
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      ...
      .replace(/\s+/g, " ")
      .trim();
  }
  // lecture-player.tsx:129
  <span className="mt-1 block text-ui leading-6">{step.body}</span>
  ```
- **现象与触发**：对包含代码块、数学公式或 Markdown 表格的 AI 回答点击「互动听讲」后：(1) 所有围栏代码块被整段抹除，若代码块内部含空行，118 行 `.split(/\n{2,}/)` 会把代码块拦腰截断并残留裸露的 ` ``` `；(2) 含多个 `*` 的数学/代码表达式（如 `a * b + c * d`）被 56 行正则误删星号，篡改算式；(3) 换行被压平且以纯文本渲染，LaTeX 公式、多行列表与表格全部变成不可读的原始符号串。
- **根因与最小修复**：`extractLectureSteps` 既没有按围栏状态安全切块，又把去除了 Markdown 的 `plain` 当作 `step.body` 直接输出。最小修复：(1) 分块时按行扫描追踪 ` ``` ` 围栏开闭状态，禁止在围栏内按空行切分；(2) `LectureStep` 保留原始 Markdown 字段 `rawBody`（仅在 `heading`/`highlightExcerpt` 使用摘要纯文本），并修正 `stripMarkdown` 中斜体正则避免匹配带空格的乘号（如 `/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g`）；(3) `LecturePlayer` 对 `rawBody` 使用既有的 `LearningProse` 渲染（或至少保留代码块与公式原样展示）。

**[B2-08][P1] `MindScapeModal` SVG 节点必然重叠、同排连线穿模，且图谱节点完全不可键盘与读屏操作**
- **位置**：`apps/web/src/features/opening/assistant/free-explore/mindscape-modal.tsx:33-45, 77-161`
  ```tsx
  // 35, 38-45
  const svgWidth = 600;
  visualQuestions.forEach((node, index) => {
    const x = ((index + 1) / (visualQuestions.length + 1)) * svgWidth;
    nodePositions.set(node.id, { x, y: 38 });
  });
  visualConcepts.forEach((node, index) => {
    const x = ((index + 1) / (visualConcepts.length + 1)) * svgWidth;
    nodePositions.set(node.id, { x, y: 142 });
  });
  // 80, 86-90, 101-112, 133-144
  <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} role="img" ...>
    <path d={`M ${from.x} ${from.y + 14} C ${from.x} ${midY}, ${to.x} ${midY}, ${to.x} ${to.y - 14}`} ... />
    <g className="cursor-pointer" onClick={...}><rect x={pos.x - 62} width={124} ... /></g>
    <g className="cursor-pointer" onClick={...}><rect x={pos.x - 44} width={88} ... /></g>
  ```
- **现象与触发**：(1) 对话达到 4 个问题时，节点中心间距 `600 / 5 = 120` 小于矩形宽度 `124`，相邻问题胶囊相互重叠 `4px`；达到 6 个概念时，间距 `600 / 7 ≈ 85.7` 小于矩形宽度 `88`，相邻概念胶囊相互重叠 `2.3px`；(2) 相邻问题间的水平边（`from.y === to.y === 38`）从前节点下缘 `y=52` 连到后节点上缘 `y=24`，贝塞尔曲线直接斜穿两个节点文字；(3) `<svg role="img">` 隐藏所有子节点且 `<g>` 无 `tabIndex`/`role="button"`/`onKeyDown`，键盘与读屏用户完全无法聚焦或激活图谱节点。
- **根因与最小修复**：静态 `svgWidth = 600` 与固定胶囊宽度不匹配，边路径未区分同排水平边与跨排纵边，且 SVG 交互元素缺少键盘语义。最小修复：(1) 按节点数动态计算 `svgWidth = Math.max(600, visualQuestions.length * 144, visualConcepts.length * 108)`，使相邻节点保留明确间距；(2) 同排 `from.y === to.y` 的问题边改为从 `from.x + 62, from.y` 连到 `to.x - 62, to.y`；(3) 将 `<svg>` 的 `role="img"` 改为 `role="group"`，为每个可点击 `<g>` 补充 `role="button" tabIndex={0} aria-label={node.label}`、`focus-visible:outline-none` 及 `Enter`/`Space` 键盘触发（或在已有下方按钮列表基础上将 SVG 标记为 `aria-hidden="true"` 仅作视觉辅助，避免双份无障碍语义冲突）。

**[B2-09][P1] `LecturePlayer` 与 `FreeExploreSideSlot` 焦点未移入导致 `Escape` 失效，且自动播放与插话状态不同步**
- **位置**：`apps/web/src/features/opening/assistant/free-explore/lecture-player.tsx:59-67, 160-171, 172-204`、`apps/web/src/features/opening/assistant/free-explore/free-explore-side-slot.tsx:201-208`、`apps/web/src/features/opening/assistant/message-list.tsx:547, 568-578`
  ```tsx
  // lecture-player.tsx:59-67
  <section aria-label="互动分步讲解" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onExit(); } }}>
  // lecture-player.tsx:164-167, 177, 201
  onClick={() => { onPlayingChange(false); onInterruptToAsk(current); }}
  onClick={() => onStepChange(safeIndex - 1)}
  onClick={() => onStepChange(safeIndex + 1)}
  // free-explore-side-slot.tsx:201-208
  <aside aria-label="概念下钻子卡" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
  ```
- **现象与触发**：(1) 点击「互动听讲」后该按钮因 `!isLectureActiveHere`（`message-list.tsx:547`）立即卸载，焦点跌落到 `document.body`，随后按 `Escape` 无法退出讲解；桌面端点击概念芯片打开右侧 `FreeExploreSideSlot` 时焦点仍停留在消息列表，按 `Escape` 同样无法关闭侧栏；(2) 讲解自动播放中点击「上一步/下一步」未暂停 `playing`（与点击步骤条目/进度点行为不一致），用户回看上一步后 5.5 秒被强行跳回下一步；(3) 在 `composerBusy` 期间点击「举手插话」，因按钮未受 `disabled` 禁用，会直接退出播放器（`assistant-view.tsx:1612`）但 `setPrompt` 被静默拦截（1490 行），插话文本丢失。
- **根因与最小修复**：组件挂载后未将焦点移入自身容器，且控制栏按钮遗漏了暂停同步与 `disabled` 透传。最小修复：(1) 为 `LecturePlayer` 的 `<section>` 与 `FreeExploreSideSlot` 的 `<aside>` 添加 `tabIndex={-1}` 及挂载时 `ref.current?.focus({ preventScroll: true })`，确保 `Escape` 可达；(2) `LecturePlayer` 的「上一步/下一步」点击时同步调用 `onPlayingChange(false)`；(3) 给 `LecturePlayer` 透传 `disabled` 并在 `disabled` 时禁用「举手插话」按钮。
