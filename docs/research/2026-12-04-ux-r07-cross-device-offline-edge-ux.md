<!--
- Model: 4 Neon
-->

---

# AIstudy v4.6 前端交互标准：跨端人体工学与极端边界体验工程契约（R7）

严格继承 R1–R5 既定约束（单流画布 `≤2` 栏、顶栏 `≤4` 控件、单条 AI 回复可见操作 `≤3`、执行胶囊 `≤36px`、零新增 DB 迁移 D16、Next.js App Router + React 18 + Tailwind CSS only，严禁自定义 `.css` 与 JSX `style={{}}`）。

## 1. 跨端人体工学矩阵（Mobile 390px vs Desktop 1440px）

### 1.1 场景分流与布局降维矩阵

响应式断点以 `lg`（`1024px`）作为单栏与双栏的硬切换线。移动端严禁将 `SPLIT_WORKBENCH` 等比缩放塞入 `390px` 视口。

| 核心场景 | Mobile 390px（单手 5 分钟碎片化） | Desktop 1440px（键盘 60 分钟沉浸式） | 移动端降维策略与 Tailwind 布局契约 |
| :--- | :--- | :--- | :--- |
| **今日简报（≤3 卡）** | **主力场景**，首屏单列纵向流 | 居中单栏 `max-w-3xl mx-auto` | `grid-cols-1 gap-3 px-4`，单卡操作区沉底 |
| **5 分钟到期刷卡** | **主力场景**，单手拇指评分 | 居中卡片 + `Space/1-4` 键盘流 | 题干区独立滚动，评分 4 键吸底 `grid-cols-4 gap-2` |
| **手写拍照盲转录** | **主力场景**，一键拉起后置镜头 | 拖拽/粘贴图片 + 左侧原图右侧转录 | 拍照直传压缩后全屏预览，确认即入流 |
| **通勤口语 / 费曼反讲** | **主力场景**，3s 本地分片保片 | 桌面麦克风 + 实时波形与文稿对照 | 下半屏大尺寸按住/切换录音键 `min-h-[48px]` |
| **PDF 精读（含答案封印）** | 辅助场景，禁止双栏挤压 | **主力场景**，`SPLIT_WORKBENCH` | 顶部 Segmented Control 切换 `[PDF 原卷] / [AI 解析]`，答案封印弹层用全屏 Sheet `fixed inset-0 z-40` |
| **雅思长文多稿精修** | 轻度复盘，禁止左右 Diff 并排 | **主力场景**，多稿并排 + 句级诊断 | 单栏 Inline Diff（红删绿增），点击高光句唤起底部半屏 Sheet 展示批注 |
| **408 代码 / 数据结构追踪** | 轻度速查，代码区独立横滚 | **主力场景**，双栏代码与状态树 | 代码块与追踪表各自包裹独立横滚容器，切 Tab 查看解析 |

### 1.2 Mobile 390px 五条刚性工程守则

1. **拇指区触控热区守则**
   - 所有高频交互控件强制 `min-h-[44px] min-w-[44px]`；主输入提交、录音启停、刷卡翻面/评分按钮强制 `min-h-[48px]`。
   - 相邻可点击元素最小间距 `gap-2`（`8px`），避免单手拇指误触；主操作栏固定在视口下半屏（底部吸底）。
   - 视觉图标较小（如 `20px`）时，用 `p-3 -m-1.5` 扩大实际热区而不撑破视觉排版。

2. **虚拟键盘与动态视口避让守则**
   - 在 Next.js App Router `app/layout.tsx` 导出 `viewport` 配置启用现代浏览器内容区自动缩放：
     ```ts
     import type { Viewport } from 'next';
     export const viewport: Viewport = {
       width: 'device-width',
       initialScale: 1,
       viewportFit: 'cover',
       interactiveWidget: 'resizes-content',
     };
     ```
   - 针对 iOS Safari（`100dvh` 在软键盘弹起时不收缩）的工程解法：通过 `useVisualViewport` Hook 监听 `window.visualViewport` 的 `resize` / `scroll`，将实测高度写入根元素 CSS 变量 `--vvh` 并设置 `data-kb-open="true|false"`（当 `window.innerHeight - vv.height > 150` 判定键盘展开）。JSX 严禁 `style={{}}`，一律通过 Tailwind 任意值消费：
     ```tsx
     // 页面外壳：精确贴合可见视口，键盘弹起时自动收起安全区底部冗余
     <div className="flex h-[var(--vvh,100dvh)] w-full flex-col overflow-x-clip">
       <main className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">...</main>
       <footer className="shrink-0 border-t bg-white px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] data-[kb-open=true]:pb-2">
         ...
       </footer>
     </div>
     ```

3. **宽内容防横向撑爆守则**
   - 根布局强制 `overflow-x-clip`（禁止使用 `overflow-x-hidden`，以免破坏内部 `sticky` 定位）。
   - 超长 KaTeX/LaTeX 联立公式、408 宽缓存表、代码块必须包裹在独立滚动容器内，并在右侧挂载渐变提示层指示可横向滑动：
     ```tsx
     <div className="relative my-3 w-full max-w-full">
       <div className="w-full overflow-x-auto overscroll-x-contain pb-2">
         {/* 宽公式 / 宽表格 / 代码块 */}
       </div>
       <div
         aria-hidden="true"
         className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-white to-transparent dark:from-zinc-950"
       />
     </div>
     ```
   - 自动化校验硬指标：任意页面在 `390x844` 视口下，`document.documentElement.scrollWidth <= window.innerWidth`。

4. **手势防误触守则**
   - 所有主滚动区、抽屉内容区、卡片列表强制 `overscroll-y-contain`，防止 iOS 橡皮筋滚动穿透至底层页面或误触发浏览器下拉刷新。
   - 严禁在可滚动阅读区、对话流、闪卡列表中绑定左滑直接删除/归档手势；破坏性操作统一收纳至单条 `···` 更多菜单并触发 L2 确认。

5. **拍照直传客户端压缩预检契约**
   - 表单控件强制使用 `<input type="file" accept="image/*" capture="environment" className="sr-only" />`。
   - 上传前必须经过 `prepareHandwritingImage(file: File)` 管道：
     - **体积硬拦截**：原始文件 `> 20MB` 直接前端拒收并提示“图片体积超过 20MB，请重新拍摄或裁剪后上传”。
     - **客户端降采样**：使用 `createImageBitmap(file, { imageOrientation: 'from-image' })`（兼容自动读取 EXIF 旋转）绘制至 `OffscreenCanvas` / 离屏 `<canvas>`，长边缩放至 `≤ 2048px`，导出 `image/jpeg`（`quality: 0.82`），目标输出体积 `≤ 1.5MB`；若压缩后仍大于 `2MB`，二次降质至 `0.68`。
     - **内存释放**：绘制完毕立即调用 `bitmap.close()` 并清空 canvas 宽高为 `0`，防止 iOS Safari 连续拍题触发 WebKit 内存崩溃（Jetsam）。

## 2. 全局快捷键、分层 `Escape` 焦点栈与 CJK IME 安全契约

### 2.1 全局快捷键单一真源（Single Registry）

全站禁止在业务组件中零散绑定 `window.addEventListener('keydown')`，所有快捷键必须向 `ShortcutRegistry` 注册并声明 `allowInInput` 策略。

```ts
export type ShortcutScope = 'global' | 'review' | 'stream' | 'workbench';

export interface ShortcutBinding {
  id: string;
  combo: string;               // 规范化键值，如 'Mod+k', 'Space', '1', 'Escape'
  scope: ShortcutScope;
  allowInInput: boolean;       // 焦点在输入控件内时是否允许触发
  requireImeSafe: boolean;     // 是否必须经过 IME 合成态安全门禁
  description: string;
  handler: (e: KeyboardEvent) => void;
}
```

| 快捷键 | 作用域 | `allowInInput` | 行为说明与冲突保护 |
| :--- | :--- | :---: | :--- |
| `⌘K` / `Ctrl+K` | `global` | `true` | 打开/关闭命令面板（`e.preventDefault()` 屏蔽浏览器地址栏聚焦） |
| `Enter` | 输入框内 | `true` | 发送消息（受 IME 安全门禁保护；移动端虚拟键盘软回车默认换行，仅点发送键提交） |
| `Shift+Enter` | 输入框内 | `true` | 插入换行 |
| `Esc` | `global` | `true` | 交由**分层 `Escape` 消费栈**自顶向下消费单层 |
| `Space` | `review` | **`false`** | 闪卡翻面（焦点在任何 `input/textarea/contenteditable/[role="textbox"]` 内时 100% 静默放行） |
| `1` / `2` / `3` / `4` | `review` | **`false`** | 闪卡评分（重来/困难/良好/简单），仅翻面后生效；输入态静默屏蔽 |
| `⌘.` / `Ctrl+.` | `stream` | `true` | 立即中止当前流式生成并保留已输出内容 |
| `⌘\` / `Ctrl+\` | `workbench` | `false` | 桌面端展开/收起右侧 `SPLIT_WORKBENCH` |

**输入态判定函数（单一真源）**：
```ts
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.getAttribute('role') === 'textbox';
}
```

### 2.2 分层 `Escape` 消费栈（自顶向下，单次只消费 1 层）

```ts
export enum EscapePriority {
  WORKBENCH_OR_FOCUS_MODE = 100, // Level 6: 收起右侧 SPLIT_WORKBENCH 或退出独立专注视图
  OVERLAY_MODAL_OR_SHEET  = 200, // Level 5: 覆盖式抽屉 / ⌘K 命令面板 / 模态框 / 移动全屏 Sheet
  ACTIVE_AI_STREAM        = 300, // Level 4: 中止流式生成并保留已输出内容
  RECORDING_OR_DIRTY_FORM = 400, // Level 3: 正在录音或未保存高危操作 -> 弹出原位二次确认条
  INLINE_POPOVER_OR_MENU  = 500, // Level 2: Popover / 下拉菜单 / ··· 更多菜单 / 句级诊断浮层
  IME_COMPOSING           = 600, // Level 1: 系统 IME 候选窗（应用层零响应，直接 return）
}

export function useEscapeLayer(
  priority: EscapePriority,
  enabled: boolean,
  onEscape: () => void
): void;
```

**调度铁律**：
1. 收到 `keydown(Escape)` 时，首先检查 `isImeComposing(e)`——为 `true` 则**直接 `return`**，不调用 `preventDefault()`，把事件完整交还系统关闭输入法候选窗（Level 1）。
2. 从栈中筛选 `enabled === true` 的注册项，按 `priority` 降序、同优先级按注册顺序 LIFO（后进先出）取**唯一栈顶项**执行 `onEscape()`，随后立即 `e.preventDefault()` 与 `e.stopPropagation()` 并终止遍历，确保按一次 `Esc` 绝不连环穿透关闭多层。
3. Level 3（录音/未保存高危操作）的 `onEscape` **禁止直接销毁音轨或清空表单**，必须切出原位内联确认条（`录音进行中，确认放弃当前片段？ [继续录音] [放弃并保存草稿/销毁]`）。

### 2.3 焦点闭环与 `inert` 隔离契约（含 React 18 适配）

打开任意覆盖层（抽屉、模态框、`⌘K`、移动全屏 Sheet）时，必须挂载 `useOverlayFocusGuard`：

```ts
export function useOverlayFocusGuard(options: {
  isOpen: boolean;
  overlayRef: React.RefObject<HTMLElement>;
  appMainRef: React.RefObject<HTMLElement>;
  fallbackFocusSelector?: string; // 默认 'main h1, main h2, main'
}): void;
```

- **React 18 `inert` 隔离实现**：React 18 JSX 直接写 `inert={true}` 存在类型与属性渲染不一致问题，必须通过 `useEffect` 命令式操作原生 DOM 属性：
  ```ts
  useEffect(() => {
    const el = appMainRef.current as (HTMLElement & { inert: boolean }) | null;
    if (!el) return;
    el.inert = isOpen;
    if (isOpen) el.setAttribute('aria-hidden', 'true');
    else el.removeAttribute('aria-hidden');
    return () => {
      el.inert = false;
      el.removeAttribute('aria-hidden');
    };
  }, [isOpen, appMainRef]);
  ```
- **100% 焦点精准归还**：打开瞬间快照 `previousFocusRef.current = document.activeElement as HTMLElement | null`；关闭时在 `requestAnimationFrame` 中检查 `previousFocusRef.current && document.contains(previousFocusRef.current)`，存在则 `.focus()`；若原触发按钮已卸载，则聚焦至最近语义父容器标题（赋予 `tabIndex={-1}` 并用 `focus:outline-none` 避免视觉噪点）。

### 2.4 CJK IME 合成态绝对安全红线（覆盖 Safari 历史竞态坑）

**根因**：在 macOS / iOS Safari 上，用户使用拼音/日文输入法按 `Enter` 确认候选词时，浏览器先触发 `compositionend`，**紧接着**才触发 `keydown(Enter)`。此时 `e.nativeEvent.isComposing` 已变为 `false`，若仅检查 `isComposing || keyCode === 229` 会导致“敲回车选词却误把半句话直接发出去”。

**全站强制使用的统一 Hook**：
```ts
import { useRef, useCallback } from 'react';

const SAFARI_IME_RACE_WINDOW_MS = 100;

export function useImeSafeComposition() {
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);

  const onCompositionStart = useCallback(() => {
    isComposingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(() => {
    isComposingRef.current = false;
    lastCompositionEndAtRef.current = performance.now();
  }, []);

  const isImeBusy = useCallback((e: React.KeyboardEvent | KeyboardEvent): boolean => {
    const native = 'nativeEvent' in e ? e.nativeEvent : e;
    const withinSafariGrace =
      performance.now() - lastCompositionEndAtRef.current < SAFARI_IME_RACE_WINDOW_MS;
    return (
      native.isComposing === true ||
      native.keyCode === 229 ||
      isComposingRef.current ||
      withinSafariGrace
    );
  }, []);

  return { onCompositionStart, onCompositionEnd, isImeBusy };
}
```
所有 `input` / `textarea` / `contenteditable` 处理 `Enter` 提交与 `Escape` 响应前，**必须**校验 `if (isImeBusy(e)) return;`。

## 3. 流式响应、慢模型与断网中断的“透明等待”编排

### 3.1 毫秒级延迟时间轴状态机（严禁假进度条百分比）

```ts
export type StreamPhase =
  | 'IDLE'
  | 'ACK_PENDING'         // 0–200ms：乐观插入用户消息，输入框立即解锁
  | 'THINKING_CAPSULE'    // 0.2–3s：≤36px 单行折叠胶囊展示真实阶段
  | 'DEEP_REASONING'      // 3–15s：首字慢/深度推理，显性 [停止] 控件
  | 'STREAMING'           // 收到首字 chunk，逐字渲染
  | 'STALLED_STREAM'      // >15s 无新 chunk（心跳看门狗触发）
  | 'INTERRUPTED_PARTIAL' // 中途断流/502，保留已输出正文 + L1 恢复条
  | 'COMPLETED';
```

| 延迟区间 | 状态枚举 | UI 表现与 Tailwind 契约 | 严禁行为 |
| :--- | :--- | :--- | :--- |
| `0–200ms` | `ACK_PENDING` | 乐观插入用户气泡，气泡右下角极轻等待点；输入框立即解锁或转入 Steer 排队态 | 严禁禁用整个页面或弹全屏 Spinner |
| `0.2–3s` | `THINKING_CAPSULE` | 单行折叠胶囊 `inline-flex h-9 max-w-full items-center gap-2 rounded-full px-3 text-sm`（`≤36px`），仅展示真实后端 SSE 阶段文案：`正在梳理思路…` / `正在检索你的资料…` / `正在验算步骤…` | 严禁伪造 `45%` / `88%` 假进度条 |
| `3–15s` | `DEEP_REASONING` | 随真实 SSE `stage` 事件推进文案；右侧常驻显性 `[停止]` 按钮（支持 Level 4 `Esc`） | 严禁卡死在单一静态文案且无中止入口 |
| `>15s` 无新 chunk | `STALLED_STREAM` | 心跳看门狗触发，末尾展开温和内联条：`当前回复较慢，仍在等待连接…` + `[继续等待]`（重置 15s 计时） `[停止并保留已生成内容]` `[重新发送]` | 严禁自动静默超时并清空对话 |

### 3.2 中途断流/报错“零清空”数据与 UI 铁律

- **正交状态建模**：单条 AI 消息中 `content: string` 与 `interruption: { reason: 'network' | 'server' | 'aborted'; recoverable: boolean } | null` 严格分离。`StreamManager` 在捕获 `TypeError: Failed to fetch`、SSE 意外 EOF 或 HTTP 502/504 时，**只写 `interruption`，严禁修改或清空 `content`**。
- **渲染契约**：当 `content.length > 0 && interruption !== null` 时，完整渲染已生成的全部正文（含已闭合的 Markdown/LaTeX），仅在气泡末尾追加 L1 内联恢复条：
  - 文案：`连接意外中断，已保留以上内容`
  - 操作（≤3 原则）：`[继续生成/重试]` + `[复制已有内容]`。

### 3.3 防滚动劫持协议（Anti-Scroll-Hijack）

```ts
export function useAutoFollowScroll(
  scrollContainerRef: React.RefObject<HTMLElement>,
  streamVersion: number // 每次 append chunk 递增
): {
  isPinnedToBottom: boolean;
  showJumpToLatest: boolean;
  jumpToLatest: () => void;
};
```

**判定逻辑**：
1. 底部吸附阈值固定为 `48px`：`const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;`。
2. **区分“用户上滚”与“内容撑高”**：监听 `wheel`（`deltaY < 0`）、`touchstart/touchmove` 及 `pointerdown` 标记 `userInteractingRef = true`；仅当用户主动向上滚动使 `distanceToBottom > 48` 时，立即置 `isPinnedToBottom = false`，彻底停止流式跟随，防止把正在回看高数推导步骤的用户强行拉回底部。
3. **克制回底入口**：当 `isPinnedToBottom === false` 且仍在流式输出时，在输入框正上方居中浮现 1 个胶囊按钮 `↓ 回到最新`（`min-h-[36px] rounded-full shadow-sm border bg-white/95 px-3 text-xs font-medium`）；点击后执行 `el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })` 并重新置 `isPinnedToBottom = true`。

## 4. 离线刷卡租约、多标签页同步、纯 HTTP 与无痕模式降级清单

### 4.1 离线刷卡租约与重连对账（零 DB 迁移）

1. **断网瞬态切换**
   - 监听 `window` 的 `online` / `offline` 事件及关键请求的网络层失败；顶栏下方或页内挂载非阻断温和胶囊：`离线模式 · 进度暂存本机`（严禁全屏弹窗阻断）。
2. **离线能力边界诚实透明**
   - **离线可用**：已缓存的到期闪卡复习（本地暂存评分队列）、离线笔记与雅思草稿编辑。
   - **离线受限**：若用户尝试发送 AI 对话、手写拍照盲转录或雅思云端批改，发送按钮置禁用态，输入框上方内联显示：`当前未联网：你可以继续复习已缓存的 {N} 张闪卡，联网后自动同步进度`，已输入文字完整保留。
3. **多标签页租约冲突处理（复用 Web Locks + BroadcastChannel）**
   - 主通道使用 `navigator.locks.request('aistudy_review_lease', { ifAvailable: true })`；获取失败时判定存在活跃复习标签页，界面显示清晰成人化提示条：
     `另一个窗口正在进行本轮复习，点此切回当前窗口继续` + `[在此窗口继续]`。
   - 点击 `[在此窗口继续]` 后，通过 `BroadcastChannel('aistudy_lease_bus')` 广播 `{ type: 'LEASE_TAKEOVER', tabId }`，原标签页释放锁并切换为只读待机条：`本轮复习已切换至其他窗口，刷新或点击可重新接管`。全程禁止透出 `LockAcquisitionError` / `leaseId` 等底层异常。
4. **联网自动幂等对账**
   - 每条离线刷卡回执在本地生成确定性幂等键 `attemptKey = "${cardId}:${scheduledDueAt}:${clientSeq}"`（无需新增后端表，复核既有同步接口幂等去重或客户端状态机校验）。
   - 恢复联网后串行回放待同步队列；全部成功后在顶栏下方静默展示 3 秒轻回执：`离线复习的 {N} 条记录已同步`。

### 4.2 纯 HTTP（`http://<ip>:3000` 非安全上下文）全量能力降级矩阵

| 能力项 | 运行时探针 | 降级实现（零崩溃） | 用户可见文案 |
| :--- | :--- | :--- | :--- |
| **1. 剪贴板复制** | `!window.isSecureContext \|\| !navigator.clipboard?.writeText` | 动态创建离屏只读 `<textarea>`（`fixed -left-[9999px] opacity-0`）→ `select()` → `document.execCommand('copy')` → 立即移除；若仍返回 `false`，展开内联选中框 | 降级成功：静默显示 `已复制`；双双失败：`当前 HTTP 环境限制自动复制，请按 ⌘C / Ctrl+C 复制下方内容` |
| **2. 麦克风（衔接 R4）** | `!navigator.mediaDevices?.getUserMedia` | 禁用直接录音，切换为“文字作答 / 上传本地音频文件（`<input accept="audio/*">`）”入口 | `当前为非加密 HTTP 连接，浏览器限制麦克风调用；请切换 HTTPS 访问，或改用文字输入 / 上传本地音频` |
| **3. UUID 生成** | `typeof crypto?.randomUUID !== 'function'` | 统一调用 `safeRandomUUID()`：优先 `crypto.randomUUID()` → 次选 `crypto.getRandomValues(new Uint8Array(16))` 拼装 RFC 4122 v4 → 兜底时间戳 + `Math.random` 十六进制 | 静默透明，无用户打扰 |
| **4. SW 与 Web Locks** | `!('serviceWorker' in navigator)` 或 `!('locks' in navigator)` | 多标签页租约自动降级为 `BroadcastChannel` + `localStorage` 心跳锁（5s TTL + `storage` 事件监听）；离线缓存降级为 `IndexedDB` / `localStorage` 热数据层 | 离线时补充说明：`当前网络环境不支持离线页面刷新，请保持页面开启继续刷卡` |

### 4.3 Safari 无痕模式 / 存储配额满（`QuotaExceededError`）/ IndexedDB 禁用降级

应用启动时执行一次性探针 `probeStorageTier()`，按三级优先级实例化统一 `SafeStorageAdapter`：
1. **Tier 1**：`IndexedDB`（大体积草稿、3s 口语分片、离线闪卡包）+ `localStorage`（轻量偏好）。
2. **Tier 2**：`IndexedDB` 不可用/抛 `SecurityError` 或 `InvalidStateError` → 自动降级至 `localStorage`（并启用单条容量裁剪）。
3. **Tier 3**：捕获 `QuotaExceededError` 或 `localStorage` 读写抛错（如极端无痕策略）→ 自动降级至进程内 `Map<string, string>`（内存临时存储）。

**诚实告知红线**：一旦触发 Tier 3 内存降级，严禁静默吞错让用户误以为草稿/音轨已安全落盘！必须在顶栏下方挂载 1 条可关闭的琥珀色轻提示条：
`当前浏览器处于无痕模式或存储空间不足，进度与草稿仅暂存于本次会话，关闭页面后将丢失` + `[我知道了]`。

## 5. 文案正反例对照与 PR 阻断级验收标准

### 5.1 边界场景文案正反例（10 条）

| 场景 | ❌ 崩溃 / 黑盒 / 工程报错文案 | ✅ 冷静透明兜底文案 |
| :--- | :--- | :--- |
| 1. 流式响应 >15s 卡死 | `Request Timeout (504)` 或无限旋转圈 | `当前回复较慢，仍在等待连接…`（附 `[继续等待]` `[停止并保留已生成内容]` `[重新发送]`） |
| 2. 800 字中途断流 | 整段清空替换为 `Stream Error: unexpected EOF` | 保留前 800 字正文，末尾追加：`连接意外中断，已保留以上内容`（附 `[继续生成/重试]` `[复制已有内容]`） |
| 3. 离线发起 AI 提问 | `TypeError: Failed to fetch` 红色 Toast | `当前未联网：你可以继续复习已缓存的 12 张闪卡，联网后自动同步进度` |
| 4. 多标签页复习冲突 | `LockAcquisitionError: leaseId_9f2a busy` | `另一个窗口正在进行本轮复习，点此切回当前窗口继续` |
| 5. 离线回执同步完成 | 静默无反馈或弹出阻塞式 Alert | 3 秒自动消失轻回执：`离线复习的 8 条记录已同步` |
| 6. 纯 HTTP 调麦克风 | 点击无反应或控制台报错 `getUserMedia is undefined` | `当前为非加密 HTTP 连接，浏览器限制麦克风调用；请切换 HTTPS 访问，或改用文字输入 / 上传本地音频` |
| 7. 纯 HTTP 复制失败 | `DOMException: Clipboard write blocked` | `当前 HTTP 环境限制自动复制，请按 ⌘C / Ctrl+C 复制下方内容` |
| 8. 无痕模式/配额满 | 白屏崩溃或静默丢弃草稿 | `当前浏览器处于无痕模式或存储空间不足，进度与草稿仅暂存于本次会话，关闭页面后将丢失` |
| 9. 手机原图超 20MB | 页面卡死/上传 413 报错 | `图片体积超过 20MB，请重新拍摄或裁剪后上传` |
| 10. 录音中误按 `Esc` | 瞬间关闭弹窗并销毁 2 分钟口语录音 | 原位内联确认条：`录音进行中，确认放弃当前口语片段？`（`[继续录音]` `[放弃]`） |

### 5.2 PR 阻断级 Given-When-Then 验收标准（8 条）

任何涉及布局、键盘交互、流式渲染、本地存储或上传的 PR，未通过以下全部验收项直接阻断合并：

1. **【IME Safari 竞态阻断】**
   - **Given** 在 macOS/iOS Safari 中焦点位于 AI 对话输入框且处于中文拼音 IME 合成态；
   - **When** 用户敲击 `Enter` 确认候选词（触发 `compositionend` 后 `< 100ms` 内紧跟 `keydown(Enter)`）；
   - **Then** 候选词上屏至输入框，**零网络请求发出**；仅当用户再次独立敲击 `Enter` 时才发送消息。
   - *验证方式*：Vitest 模拟 `compositionend` + `performance.now() + 20ms` 触发 `keydown(Enter)` 断言 `onSubmit` 调用次数为 `0`。

2. **【分层 `Escape` 单层消费与 `inert` 焦点闭环】**
   - **Given** 桌面端同时打开右侧 `SPLIT_WORKBENCH`（Level 6）、`⌘K` 命令面板（Level 5），且面板内打开一个下拉菜单（Level 2）；
   - **When** 用户连续按 3 次 `Esc`，且在第 1 次按下前尝试按 `Tab`；
   - **Then** 按 `Tab` 时焦点严格锁定在覆盖层内、主内容树 `inert === true` 不可聚焦；第 1 次 `Esc` 仅关闭下拉菜单，第 2 次仅关闭 `⌘K` 并将焦点 100% 归还至原触发元素，第 3 次才收起 `SPLIT_WORKBENCH`。
   - *验证方式*：Playwright E2E 键盘序列断言 + `document.activeElement` 精确比对。

3. **【流式防滚动劫持】**
   - **Given** AI 回复正在高速流式输出且内容超过 2 屏，初始处于底部跟随态；
   - **When** 用户向上滚动 `120px` 回看上方公式推导；
   - **Then** 后续新 chunk 到达时 `scrollTop` 保持静止（绝不拉回底部），且输入框上方出现 `↓ 回到最新` 胶囊；点击该胶囊后平滑滚回底部并恢复自动跟随。
   - *验证方式*：Playwright Mock SSE 持续推流 + `mouse.wheel(0, -120)` 断言 `scrollTop` 不变与胶囊可见性。

4. **【中途断流零清空】**
   - **Given** AI 回复已流式输出 800 字（含未闭合或已闭合公式块）；
   - **When** 后端返回 HTTP 502 或网络连接突然中断；
   - **Then** 页面完整保留已输出的 800 字正文，仅在末尾追加包含 `[继续生成/重试]` 与 `[复制已有内容]` 的 L1 内联恢复条。
   - *验证方式*：Playwright `route.abort('failed')` 在第 N 个 chunk 截断连接，断言 DOM 正文文本长度 `>= 800` 且恢复条存在。

5. **【纯 HTTP 非安全上下文降级】**
   - **Given** 页面运行于 `[http://192.168.](http://192.168.)x.x:3000`（`window.isSecureContext === false`、`navigator.clipboard === undefined`、`crypto.randomUUID === undefined`）；
   - **When** 用户点击代码/回复的 `[复制]` 按钮、创建本地草稿并点击口语录音按钮；
   - **Then** 复制通过降级路径成功或弹出手动复制框、草稿 ID 正常生成不抛错、录音按钮展示清晰 HTTP 降级引导且控制台无未捕获异常。
   - *验证方式*：Playwright 以非 `localhost` HTTP 域名或注入 `Object.defineProperty(window, 'isSecureContext', { value: false })` 实测。

6. **【无痕模式与 `QuotaExceededError` 防崩溃】**
   - **Given** 浏览器禁用 IndexedDB 且 `localStorage.setItem` 抛出 `QuotaExceededError`；
   - **When** 用户打开页面、刷新今日简报并输入雅思作文草稿；
   - **Then** 应用零白屏、零未捕获异常，自动切至内存临时存储，且顶栏下方展示 1 条可关闭的诚实轻提示。
   - *验证方式*：Playwright `addInitScript` 覆写 `Storage.prototype.setItem` 抛 `DOMException('QuotaExceededError')` 断言页面可交互且提示条可见。

7. **【Mobile 390px 零横向溢出与热区达标】**
   - **Given** `390x844` 移动端视口下加载包含超长 LaTeX 联立方程组与 8 列 408 缓存状态表的 AI 回复；
   - **When** 页面渲染完成；
   - **Then** `document.documentElement.scrollWidth <= 390`（整页零横向滚动条），公式与表格在各自独立容器内可横滚，且底部主操作按钮实测高度 `>= 48px`。
   - *验证方式*：Playwright Mobile Safari/Chrome 仿真视口 `boundingBox()` 与 `scrollWidth` 自动化断言。

8. **【多标签页离线租约接管与幂等同步】**
   - **Given** 标签页 A 正在进行离线闪卡复习，此时用户打开标签页 B 进入同一复习页；
   - **When** 标签页 B 展示冲突横幅并由用户点击 `[在此窗口继续]`，完成 3 张刷卡后恢复网络；
   - **Then** 标签页 A 静默切为只读待机态，标签页 B 联网后幂等回放 3 条记录且仅计分 1 次，界面展示 3 秒轻回执 `离线复习的 3 条记录已同步`。
   - *验证方式*：Playwright 同 BrowserContext 双 Page 协同测试 + `context.setOffline(true/false)` 校验同步请求载荷去重。
