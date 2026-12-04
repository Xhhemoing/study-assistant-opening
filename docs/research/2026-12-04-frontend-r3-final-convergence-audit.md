<!--
- Model: 4 Neon
-->

---

VERDICT: ISSUES FOUND

### `[R3-01][P1]` `apps/web/src/features/opening/cards/card-variant-review.tsx`（第 32–57 行）：`finish()` 在卸载或 `cardId` 切换时导致父级 `busy` 永久锁死及跨卡误触发 `onComplete`

- **触发路径**：
  1. **父级 `busy` 锁死**：用户在变式复习点击「完成复习，继续下一张」触发 `finish()`，调用 `onBusyChange?.(true)`（如外层 `CardReviewView` / `MixedReviewView` 将 `busyRef.current` 与 `busy` 置为 `true`）。在 `client.completeVariant(cardId, observation.id)` 尚未返回前，若组件被卸载（例如外层切换视图/刷新导致卸载），`useEffect` 清理将 `active.current = false`。待 `completeVariant` settle 后，进入 `finally` 块，第 55 行因 `if (active.current)` 为 `false` 而跳过了 `onBusyChange?.(false)`。外层（如 `MixedReviewView`）的 `busyRef.current` / `busy` 将永久卡在 `true`，导致「核对最新进度 / 重新安排本轮 / 略过」按钮永久禁用且 `refresh()` 被 `if (busyRef.current ...) return` 永久拦截。
  2. **跨卡竞态串台**：第 32–38 行专门为 `cardId` 变更不卸载的场景加入了 `loadSeq` 与状态重置；若在 `finish()` 进行中 `cardId` 从 A 切换为 B，旧 `useEffect` 清理刚把 `active.current` 置 `false`，新 `useEffect` 会同步将其重新置回 `true`。此时卡 A 的 `completeVariant` 返回后，`finish()` 未校验 `loadSeq`，会直接对卡 B 调用 `onComplete(result)`，并在 `finally` 中调用 `setBusy(false)` 提前清除卡 B 的 `load()` 加载态。
- **根因**：
  - 第 2 轮改动将原本在 `if (active.current)` 之外的 `onBusyChange?.(false)` 移入了 `if (active.current)` 分支内部（第 55 行），破坏了 `onBusyChange(true)` / `onBusyChange(false)` 的成对释放保证。
  - `finish()` 仅检查 `active.current`，未像 `load()` 一样绑定 `loadSeq.current` 序号。
- **最小修复**：
```tsx
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  async function finish() {
    if (!accepted || !observation || finishInFlight.current) return;
    const seq = loadSeq.current;
    finishInFlight.current = true; setBusy(true); setError(""); onBusyChangeRef.current?.(true);
    try {
      const result = await client.completeVariant(cardId, observation.id);
      if (active.current && seq === loadSeq.current) onComplete(result);
    } catch {
      if (active.current && seq === loadSeq.current) setError("复习还没保存好。请确认批改已经完成，再试一次。");
    } finally {
      finishInFlight.current = false;
      onBusyChangeRef.current?.(false);
      if (active.current && seq === loadSeq.current) setBusy(false);
    }
  }
```

### 其余已复核文件（未发现新的 P0/P1 缺陷）
- **第 2 轮重点修改**：`course-detail.tsx`、`course-study-workspace.tsx`、`card-review-view.tsx`、`search/command-palette.tsx`、`search-workspace.tsx`、`citation-reader-host.tsx`、`course-exam-view.tsx`、`settings-view.tsx`、`use-material-library.ts`、`library-view.tsx`、`mindscape-modal.tsx`、`opening-shell-v3.tsx`、`agent-workspace.tsx` 均已逐 hunk 核查，异步取消/序号防护、SSR/CSR 水合一致性、IME 组合态拦截、焦点回焦与弹窗快捷键互斥逻辑均成立。
- **第 1 轮其余改动与新增文件**：`backup-menu.tsx`、`export-menu.tsx`、`assistant-view.tsx`、`free-explore/command-palette.tsx`、`exploration-parser.ts`、`free-explore-side-slot.tsx`、`lecture-player.tsx`、`message-list.tsx`、`practice-draft-recovery.tsx`、`mixed-review-view.tsx`、`review-hub.tsx`、`weak-points.tsx`、`search-api.ts`、`share-pitfall-button.tsx`、`account-menu.tsx`、`focus-timer.tsx`、`page-feedback-drawer.tsx`、`inline-attempt.tsx`、`clipboard.ts` 及相关单测文件均未发现真实 P0/P1 缺陷。
