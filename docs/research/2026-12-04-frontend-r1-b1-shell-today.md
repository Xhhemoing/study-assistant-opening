<!--
- Model: 4 Neon
-->

---

本次审计共核实 **2 项 P0、7 项 P1** 真实运行时缺陷，集中在账户抽屉内的专注计时器、反馈抽屉导出/复制、非 HTTPS 剪贴板降级及壳层状态同步。最严重的阻塞为 `FocusTimer` 弹窗被父级 `overflow-hidden` 完全裁切致功能彻底不可用，以及 `PageFeedbackDrawer` 下载 JSON 时同步 `revokeObjectURL` 导致下载静默失败却误报成功。其余 P1 涵盖 `keepMounted` 抽屉下的 `Escape` 冲突与全局监听泄漏、`OpeningAccountMenu` 多槽位重复挂载状态分裂、HTTP 环境复制必败、退出登录错误被抽屉遮挡、SSR 降级 `null` 阻断首屏补拉及 React 18 布尔 `inert` 失效。

- **[B1-01][P0] 专注计时器弹窗被父容器 `overflow-hidden` 完全裁切，点击无可见响应**
  - **位置**：`apps/web/src/features/opening/shell/account-menu.tsx:53,57`、`apps/web/src/features/opening/shell/focus-timer.tsx:50-58`
    ```tsx
    // account-menu.tsx:53,57
    <div className="divide-y divide-line/70 overflow-hidden rounded-panel border border-line/80 bg-surface">
      ...
      <div className="flex min-h-11 items-center justify-between gap-3 px-3.5 py-2"><span className="text-xs font-medium text-text-2">{t.focusTimer}</span><FocusTimer /></div>
    </div>

    // focus-timer.tsx:50-52
    <div ref={containerRef} className="relative">
      <button ...>...</button>
      {expanded ? <div id="focus-timer-controls" className="absolute right-0 top-11 z-30 w-60 rounded-card border border-line bg-popover p-3.5 shadow-float">
    ```
  - **现象与触发**：打开账户菜单抽屉后点击“专注计时”行右侧的 `25:00` 按钮，界面没有任何弹窗出现，用户无法选择时长或点击开始/暂停/重置，功能彻底不可用。
  - **根因与最小修复**：`FocusTimer` 位于分组卡片最后一行，其下拉面板以 `absolute right-0 top-11` 向下弹出到行外，而被外层卡片的 `overflow-hidden` 完全裁切。最小修复：移除 `account-menu.tsx:53` 外层容器的 `overflow-hidden`（改由首尾子项通过 `first:rounded-t-panel last:rounded-b-panel` 维持圆角），或将 `FocusTimer` 展开面板改为流式内联展开（移除 `absolute right-0 top-11`，在行下方渲染）。

- **[B1-02][P0] 反馈抽屉下载 JSON 时同步调用 `URL.revokeObjectURL`，导致下载静默失败却误报成功**
  - **位置**：`apps/web/src/features/opening/shell/page-feedback-drawer.tsx:461-478`
    ```tsx
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = `aistudy-feedback-${bundle.capturedAt.slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setCopiedAction(null);
      setStatusNotice(copy.downloadedJson);
    } finally {
      URL.revokeObjectURL(url);
    }
    ```
  - **现象与触发**：在 Safari、Firefox 或移动端 WebView 中填写反馈并点击“下载 JSON”，页面提示“已下载脱敏 JSON 诊断包。”，但浏览器下载静默失败或产出一个空/损坏文件。
  - **根因与最小修复**：浏览器对 `<a download>` 的 Blob 拉取是异步的，在 `link.click()` 同一事件循环中同步执行 `URL.revokeObjectURL(url)` 会提前销毁 Blob URL（同仓 `share-card.tsx:29` 已用 `setTimeout(..., 1000)` 规避）。最小修复：将 `finally` 中的释放改为 `window.setTimeout(() => URL.revokeObjectURL(url), 1000)`，且仅在 `catch` 捕获异常时提示下载失败而非误报成功。

- **[B1-03][P1] `FocusTimer` 在 `Drawer` 内 `Escape` 快捷键永久失效，且 `keepMounted` 导致关闭抽屉后全局监听泄漏与状态残留**
  - **位置**：`apps/web/src/features/opening/shell/focus-timer.tsx:16-33`、`apps/web/src/features/opening/shell/account-menu.tsx:50,57`
    ```tsx
    // focus-timer.tsx:21-26
    const dismissWithKeyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !containerRef.current?.isConnected || document.querySelector('dialog[open],[role="dialog"][data-state="open"]')) return;
      event.preventDefault();
      setExpanded(false);
      triggerRef.current?.focus();
    };
    ```
  - **现象与触发**：在账户抽屉中展开 `FocusTimer` 后按 `Escape`，计时器面板不会先收起，而是整个账户抽屉直接关闭；关闭抽屉后全局 `pointerdown`/`keydown` 监听器仍挂在 `document` 上，且再次打开抽屉时计时器面板仍处于上次残留的展开态。
  - **根因与最小修复**：`FocusTimer` 嵌套在 `<Drawer open={open} ... keepMounted>` 内，只要抽屉打开，DOM 中必然存在匹配 `dialog[open],[role="dialog"][data-state="open"]` 的祖先节点，导致 `dismissWithKeyboard` 恒定早退；同时 `keepMounted` 使抽屉关闭时组件不卸载、`expanded` 不重置。最小修复：向 `FocusTimer` 传入 `active={open}`，在 `!active` 时重置 `setExpanded(false)`；`dismissWithKeyboard` 中将弹窗检测改为检查“是否存在不包含 `containerRef.current` 的其它打开弹窗”，并在关闭时调用 `event.stopPropagation()`。

- **[B1-04][P1] `OpeningAccountMenu` 在 `OpeningShellV3` 被同时挂载到 4 个槽位，导致重复 DOM `id`、计时器状态分裂与专注模式切换丢失进度**
  - **位置**：`apps/web/src/features/opening/shell/opening-shell-v3.tsx:117,155,159,163,174`、`apps/web/src/features/opening/shell/focus-timer.tsx:51-52`
    ```tsx
    // opening-shell-v3.tsx:117,155,159,163,174
    const accountMenu = <OpeningAccountMenu pathname={pathname} ... />;
    // 分别传入 mobileTrailing、account、mobileMenuExtra 与 focusMode 浮条 4 处
    // focus-timer.tsx:51-52
    aria-controls="focus-timer-controls"
    <div id="focus-timer-controls" ...>
    ```
  - **现象与触发**：用户在桌面侧栏账户菜单里启动 25 分钟专注计时，随后点击“进入专注”；进入专注模式后打开右上角浮条中的账户菜单，计时器重置为未启动的 `25:00`，而原实例若仍挂载则在后台继续空跑 `setInterval`；同时页面 DOM 存在多个重复 `id="focus-timer-controls"`，破坏无障碍 `aria-controls` 关联。
  - **根因与最小修复**：同一 `accountMenu` JSX 节点被复用到 4 个不同挂载点，React 会创建多份独立组件实例与多份 `keepMounted` 抽屉及 `FocusTimer` 本地状态。最小修复：将账户抽屉 `open` 状态提升到 `OpeningShellV3`（仅在壳层底部渲染单个 `<Drawer>` 与单个 `FocusTimer`），4 个槽位只渲染轻量触发按钮；同时在 `FocusTimer` 中用 `useId()` 替换硬编码 `focus-timer-controls`。

- **[B1-05][P1] 非 HTTPS（HTTP 局域网/公网 IP）环境下反馈抽屉复制失效，且“复制脱敏 JSON”给出误导性指引、旧成功态未清除**
  - **位置**：`apps/web/src/features/opening/shell/page-feedback-drawer.tsx:446-459,607-612,624-631`
    ```tsx
    // page-feedback-drawer.tsx:446-458
    async function copyText(text: string, action: "status" | "json") {
      if (!validateInputs()) return;
      try {
        if (!navigator.clipboard?.writeText) {
          setStatusNotice(copy.clipboardUnavailable);
          return;
        }
        await navigator.clipboard.writeText(text);
        setCopiedAction(action);
        ...
      } catch {
        setStatusNotice(copy.clipboardUnavailable);
      }
    }
    ```
  - **现象与触发**：通过局域网或公网 IP 的 HTTP 地址访问时，点击“复制 STATUS 反馈行”或“复制脱敏 JSON”均失败；点击“复制脱敏 JSON”会提示“请从下方预览区手动复制”，但下方预览区（607-612 行）只渲染 `bundle.statusRow` 根本没有 JSON；此外若之前成功复制过一次，后续失败未重置 `copiedAction`，按钮文字仍停留在“已复制”。
  - **根因与最小修复**：非安全上下文中 `navigator.clipboard` 为 `undefined`，且代码缺少 `execCommand("copy")` 降级与失败态清理。最小修复：在 `copyText` 失败分支先调用 `setCopiedAction(null)`；当 `!navigator.clipboard?.writeText` 或写入抛错时，通过临时只读 `textarea` + `document.execCommand("copy")` 降级复制，若仍失败则对 `action === "json"` 提示用户使用“下载 JSON”而非指向不存在的预览区。

- **[B1-06][P1] 非 HTTPS（HTTP 局域网/公网 IP）环境下易错点分享“复制链接”必败，且页面仅展示截断的相对路径**
  - **位置**：`apps/web/src/features/opening/share/share-pitfall-button.tsx:101-112,164-166`
    ```tsx
    // share-pitfall-button.tsx:104-111
    const fullUrl = new URL(sharePath, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError("无法自动复制，请直接打开或手动复制链接。");
    }
    // 164-166
    <code className="min-w-0 flex-1 truncate ...">{sharePath}</code>
    ```
  - **现象与触发**：在 HTTP 局域网/公网 IP 环境下生成易错点海报后点击“复制链接”，每次必报“无法自动复制”；用户按提示想手动复制，但页面 `<code>` 内仅展示被 `truncate` 截断的相对路径 `/s/...`，缺少域名无法直接分享。
  - **根因与最小修复**：`handleCopy` 直接依赖仅在 HTTPS/`localhost` 可用的 `navigator.clipboard.writeText`，无 HTTP 降级；且展示值仅为 `sharePath`。最小修复：在 `navigator.clipboard?.writeText` 不可用或抛错时降级使用 `textarea` + `select()` + `document.execCommand("copy")`；若仍不可用，将可全选的完整 `fullUrl` 展示在只读输入框中供手动复制。

- **[B1-07][P1] 退出登录失败时错误横幅被未关闭的账户抽屉遮挡，且 `logoutError` 会永久覆盖离线与能力降级提示**
  - **位置**：`apps/web/src/features/opening/shell/account-menu.tsx:73`、`apps/web/src/features/opening/shell/opening-shell-v3.tsx:104-115,164-169`
    ```tsx
    // account-menu.tsx:73
    <button type="button" ... onClick={onLogout} disabled={logoutPending}>
    // opening-shell-v3.tsx:164-169
    banner={logoutError
      ? <div className="mx-3 mt-2 rounded-pill bg-danger-soft px-4 py-2 text-meta text-danger" role="alert">{logoutError}</div>
      : <><ConnectionNotice /><OpeningCapabilityNotice /></>}
    ```
  - **现象与触发**：断网或 `/api/auth/logout` 返回非 2xx 时，用户在账户抽屉中点击退出登录，按钮短暂变为“正在退出”后恢复原状，抽屉内没有任何错误反馈（错误被渲染在抽屉背面的 `banner` 中）；关闭抽屉后，`logoutError` 无关闭按钮且路由切换不清空，导致 `<ConnectionNotice />` 与 `<OpeningCapabilityNotice />` 被永久替换隐藏。
  - **根因与最小修复**：`logoutError` 未传入 `OpeningAccountMenu` 展示，且与 `ConnectionNotice`/`OpeningCapabilityNotice` 写了互斥三元表达式。最小修复：将 `logoutError` 透传到 `OpeningAccountMenu` 退出按钮下方以 `role="alert"` 展示（并在抽屉关闭或 `pathname` 变化时清空 `logoutError`），同时将 `banner` 改为并列渲染而非三元互斥。

- **[B1-08][P1] SSR 引导阶段获取复习计数失败返回 `null` 时，客户端跳过首次补拉，导致待复习红点永久空态**
  - **位置**：`apps/web/src/features/opening/shell/load-shell-bootstrap.ts:30-38`、`apps/web/src/features/opening/shell/review-count.ts:21-45`
    ```tsx
    // load-shell-bootstrap.ts:32,38
    countDueReviewsForPrincipal(runtime, principal).catch(() => null),
    summary: { userLabel: user.displayName, dueCount: dueReviews?.count ?? null },

    // review-count.ts:43-45
    const pathnameChanged = pathname !== mountedPathnameRef.current;
    mountedPathnameRef.current = pathname;
    if (initialCount === undefined || pathnameChanged) void refresh();
    ```
  - **现象与触发**：SSR 首屏渲染时若 `countDueReviewsForPrincipal` 瞬时异常，服务端会吞错并下发 `dueCount: null`；客户端挂载后不会补拉 `/api/reviews/count`，导航栏与页面复习计数一直显示为空（无红点），直到用户切换路由或切出再切回浏览器标签页。
  - **根因与最小修复**：`useReviewCountRequest` 将 `initialCount === null`（服务端获取失败）等同于已拿到有效数值，仅在 `initialCount === undefined` 时触发首屏拉取。最小修复：将 45 行条件改为 `if (initialCount == null || pathnameChanged) void refresh();`；并在 25 行避免用后续 `router.refresh()` 返回的 `null` 覆盖已有有效计数（`if (typeof initialCount === "number") setCount(initialCount);`）。

- **[B1-09][P1] React 18 中 `OpeningShellSession` 传入布尔值 `inert={expired}` 会被 ReactDOM 剥离并触发告警，导致过期态背景隔离失效**
  - **位置**：`apps/web/src/features/opening/shell/opening-shell-session.tsx:150`
    ```tsx
    <div className="contents" inert={expired}>
    ```
  - **现象与触发**：在 React 18 运行时，渲染 `OpeningShellSession` 时控制台输出 `Received false/true for a non-boolean attribute inert` 告警，且当 `expired` 变为 `true` 时，DOM 节点上并不会挂载 `inert` 属性，会话过期弹窗打开前或弹窗异常关闭时背景交互未受 `inert` 保护。
  - **根因与最小修复**：React 18 尚未将 `inert` 纳入原生布尔属性白名单（React 19 才支持），传入布尔值会被 ReactDOM 直接过滤移除；此外 `className="contents"`（`display: contents`）在部分浏览器与 `inert` 存在兼容性问题。最小修复：通过 `ref` 在 `useEffect` 中同步命令式属性（`contentRef.current.inert = expired`），或按 React 18 兼容写法在 `inert={expired ? "" : undefined}` 上显式传空字符串，并避免将 `inert` 挂在 `display: contents` 容器上（改用 `className="min-h-dvh"`）。
