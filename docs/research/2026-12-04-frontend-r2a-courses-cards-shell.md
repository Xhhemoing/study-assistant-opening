<!--
- Model: 4 Neon
-->

---

本轮审计在课程工作区、卡片复习、全局命令面板与引用阅读器中共核实 **3 项 P0 级** 与 **8 项 P1 级** 真实运行时缺陷，集中爆发于跨路由/切课状态残留、异步竞态击穿并发锁，以及 IME/全局快捷键冲突。最致命的风险来自 `useCourseBundle` 切课时未清理旧课程状态，同时导致 `CourseDetail` 404/失败时永久卡死在加载骨架屏，以及 `CourseStudyWorkspace` 用上一门课的 `title`/`archived` 触发新课学习会话。次高风险集中在 `CardReviewView`/`CardVariantReview`/`CourseExamView` 的异步清理未按请求序号隔离，以及 `CommandPalette`/`CitationReaderHost`/`SearchWorkspace` 缺失完整的 IME 与模态层隔离守卫。

- **[R2A-01][P0] 切换课程遇 404 或加载失败时，详情页永久卡死在加载骨架屏**
  - **位置**：`apps/web/src/features/opening/courses/course-detail.tsx:253-273, 363-365`
    ```ts
    useEffect(() => {
      let active = true;
      setLoading(true);
      setError("");
      // 未重置 course / assets，也无 AbortController
      ...
        if (courseReadMissing(courseResponse.status)) { if (active) setError(COURSE_NOT_FOUND); return; }
      ...
      .catch(() => { if (active) setError("课程内容加载失败，请重试。"); })
      .finally(() => { if (active) setLoading(false); });
    ```
    ```tsx
    if (loading || (course && course.id !== id)) return <LoadingRows label={t.loadingCourse} />;
    if (error === COURSE_NOT_FOUND) return <section className="p-5"><EmptyState ... /></section>;
    if (error || !course) return <section className="p-5">...<LoadError ... /></section>;
    ```
  - **现象与触发**：用户从课程 A 导航至已删除/无权访问（404/400）或请求失败的课程 B 时，页面永久停留在“正在读取课程”骨架屏，既不显示“找不到这门课程”空态，也不出现错误提示与重试/返回按钮。
  - **根因与最小修复**：`useCourseBundle` 在 `id` 变化时未清空上一次的 `course` 与 `assets`，失败分支结束后 `loading` 为 `false` 但 `course` 仍是课程 A（`course.id !== id`），被第 363 行优先拦截导致 364–365 行不可达。在 `useCourseBundle` 的 `useEffect` 开头检测 `id` 变化时立即 `setCourse(null); setAssets([]);` 并接入 `AbortController` 取消前序请求；同时在 `CourseDetail` 中将 `error` 分支提前于 `course && course.id !== id` 判断。

- **[R2A-02][P0] 学习工作区切课时误用旧课程 `title`/`archived` 立即触发 `openCourseStudy`**
  - **位置**：`apps/web/src/features/opening/courses/course-study-workspace.tsx:59, 79, 81-103`
    ```ts
    const { course, loading, error, reload } = useCourseBundle(courseId, { includeAssets: false });
    ...
    const archived = Boolean(course?.archivedAt);
    useEffect(() => {
      if (!course) { setBusy(false); return; }
      ...
      void openCourseStudy(api, { courseId, courseTitle: course.title, ..., archived, ... }, routeApi)
    ```
  - **现象与触发**：从课程 A 的学习台直接切换到课程 B 的学习台时，在新课程元数据尚未返回前，系统会用新 `courseId` 搭配旧课程 A 的 `course.title` 与 `archived` 状态发起 `openCourseStudy` 请求；若 A 未归档而 B 已归档，可能向已归档课程错误触发学习活动创建/编译；反之则把正常课程 B 误判为已归档。
  - **根因与最小修复**：`useCourseBundle` 切课时保留旧 `course`，而第 82 行仅判断 `if (!course)`，未校验 `loading` 与 `course.id === courseId`。除修复 `[R2A-01]` 在 `useCourseBundle` 切课重置 `course` 外，在第 82 行改为 `if (loading || !course || course.id !== courseId) { setBusy(false); return; }`，并在 `useEffect` 依赖中加入 `loading`。

- **[R2A-03][P0] 学习工作区 URL 查询参数（`mode` / `activity`）与本地状态脱节，导致页面空白或视图错乱**
  - **位置**：`apps/web/src/features/opening/courses/course-study-workspace.tsx:63, 70, 75-76, 84, 93-99, 152, 167-168`
    ```ts
    const [allowCurrentAnchor, setAllowCurrentAnchor] = useState(false);
    ...
    const [continuationTail, setContinuationTail] = useState<string>();
    ...
    const [practice, setPractice] = useState(!teachingEnabled || Boolean(initialMode));
    const [practiceVisited, setPracticeVisited] = useState(!teachingEnabled || Boolean(initialMode));
    ...
    if (initialMode) { setEntry({ kind: "practice" }); setBusy(false); return; }
    ```
    ```tsx
    {!busy && activity && !archived ? <div hidden={practice} className={practice ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
    ...
    {!busy && !archived && entry?.kind !== "retest-review" && practiceVisited ? (
      <section hidden={!practice && teachingEnabled} id="course-practice" ...>
    ```
  - **现象与触发**：
    1. 用户在 `/opening/courses/[id]/study`（讲解态）通过路由跳到 `?mode=practice` 或 `?mode=matrix` 时，`practiceVisited` 仍为 `false`、`activity` 为 `null`，练习区完全不渲染，界面错误落入第 203 行的“尚未生成讲解”兜底。
    2. 反向从 `?mode=practice` 跳到 `?activity=xxx` 时，`practice` 仍为 `true`，新加载的讲解区被 `className="hidden"` 永久隐藏，屏幕仍停留在练习表单。
    3. 切换课程/活动时 `allowCurrentAnchor` 与 `continuationTail` 不重置，会把上一节的续节/断点确认态泄漏到新会话。
  - **根因与最小修复**：`practice`、`practiceVisited` 仅在首次挂载由 `useState` 初始化，未随 `initialMode`/`activityId`/`courseId` 同步。在第 84 行 `if (initialMode)` 分支补齐 `setPracticeVisited(true); setPractice(true);`；在 `next.kind === "activity"` 等非练习分支补齐 `setPractice(false);`；新增 `useEffect` 在 `courseId`/`activityId`/`historicalAnchor?.blockId` 变化时重置 `allowCurrentAnchor` 为 `false`、`continuationTail` 为 `undefined`。

- **[R2A-04][P1] 卡片复习 `gradeCard` 的 `finally` 未校验队列序号击穿并发锁，`classify` 缺失序号守卫**
  - **位置**：`apps/web/src/features/opening/cards/card-review-view.tsx:252-307, 453`
    ```ts
    } finally {
      gradeInFlight.current = false;
      setExitingGrade(null);
      setGrading(false);
      onBusyChange?.(false);
    }
    ```
    ```ts
    async function classify(reviewKind: "question" | "concept") {
      if (!current || grading || gradeInFlight.current) return;
      gradeInFlight.current = true; setGrading(true); setGradeError("");
      try { await client.classify(current.card.id, reviewKind); await refresh(); }
      catch (error) { setGradeError(userFacingMessage(error, "选择未保存，请再试一次。")); }
      finally { gradeInFlight.current = false; setGrading(false); }
    }
    ```
  - **现象与触发**：用户提交评分后（请求或 200ms 退场动画进行中），若 `CardObservationOrigin` 触发 `onChanged={() => void refresh()}`（第 453 行）刷新队列并开始对新卡片评分，前一次过期的 `gradeCard` 结束时会无条件把 `gradeInFlight.current`、`grading`、`exitingGrade` 与父级 `onBusyChange` 重置为 `false`，破坏新请求的防重并发锁，导致重复提交或状态闪烁；`classify` 在卸载或刷新并发时仍会触发 `refresh()` 或向新队列写入过期错误。
  - **根因与最小修复**：`gradeCard` 的 `finally` 遗漏 `if (queueRequest === requestId.current)` 守卫；`classify` 未捕获 `requestId.current` 且未同步 `onBusyChange`。将 `gradeCard` 的 `finally` 包裹在 `if (queueRequest === requestId.current)` 内；为 `classify` 捕获 `const queueRequest = requestId.current`，在 `await client.classify` 后与 `catch`/`finally` 中均校验 `queueRequest === requestId.current` 后再执行 `refresh()` 或状态更新，并对称调用 `onBusyChange?.(true/false)`。

- **[R2A-05][P1] `CardVariantReview` 共享布尔 `active`/`inFlight` 竞态导致新卡请求被跳过且被旧卡数据覆盖**
  - **位置**：`apps/web/src/features/opening/cards/card-variant-review.tsx:17-26, 36-42`
    ```ts
    const active = useRef(true), inFlight = useRef(false);
    const load = useCallback(async (retry = false) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true); setError("");
      try { const value = await client.startVariant(cardId, retry); if (active.current) setReview(value); }
      catch { if (active.current) setError("题目还没准备好，请再试一次。"); }
      finally { inFlight.current = false; if (active.current) setBusy(false); }
    }, [cardId, client]);
    useEffect(() => { active.current = true; void load(); return () => { active.current = false; }; }, [load]);
    ```
  - **现象与触发**：在 `startVariant` 进行中若 `cardId` 或 `client` 变化（或 React 19 StrictMode 二次挂载），新 effect 将 `active.current` 置回 `true` 后调用 `load()`，但被旧请求的 `inFlight.current === true` 直接拦截丢弃；旧请求随后返回时因 `active.current` 为 `true` 而把旧卡的变式题覆盖渲染到新卡界面。另 `finish()` 第 41 行在组件卸载后仍无条件执行 `onBusyChange?.(false)`。
  - **根因与最小修复**：使用跨请求共享布尔 `active` 与全局 `inFlight` 锁而未按请求序号隔离。新增 `loadSeq = useRef(0)`：每次 `load()` 递增并捕获 `seq`，仅当 `seq === loadSeq.current` 时允许写状态与释放 `busy`；在 `useEffect` 清理函数中递增 `loadSeq.current++`（无需用 `inFlight` 阻止新 `cardId` 的加载，仅保留 `finish` 独立防重锁）；`finish()` 的 `finally` 中仅在 `active.current` 为 `true` 时调用 `onBusyChange?.(false)`。

- **[R2A-06][P1] `CourseMediaSection` 受资产轮询影响强行覆盖用户当前选中的音视频，且 URL 深链不同步**
  - **位置**：`apps/web/src/features/opening/courses/course-detail.tsx:157-185, 333-352`
    ```ts
    const sources = useMemo(
      () => assets.flatMap((asset) => (asset.source ? [{ id: asset.source.id, name: asset.source.name }] : [])),
      [assets],
    );
    ...
    useEffect(() => {
      if (typeof window === "undefined") return;
      const { sourceId, seekMs: deepSeek } = readCourseMediaDeepLink(window.location.search);
      if (sourceId && sources.some((s) => s.id === sourceId)) {
        setSelectedId(sourceId);
        setSeekMs(deepSeek);
        ...
      } ...
    }, [sources]);
    ```
  - **现象与触发**：用户通过带 `?mediaSource=A&seekMs=30000` 的深链进入课程后，手动点击切换到音视频 B 播放；只要同页有材料处于解析中触发 `CourseDetail` 的 `startSourceRefresh` 轮询（333–352 行）或手动刷新材料（319–330 行），播放器会突然跳回音视频 A 并重建 `<MediaReader key={selected.id} />`，中断播放。反之，客户端路由跳转到同课新的 `?mediaSource=B` 深链时，因 `sources` 未变，页面完全不响应新的定位参数。
  - **根因与最小修复**：直接读 `window.location.search` 且以每次 `setAssets` 都会变更引用的 `sources` 作为唯一 effect 依赖。改用 Next.js `useSearchParams()` 监听 `mediaSource`/`seekMs` 变化，并用 `appliedDeepLinkRef` 记录已应用过的 `${sourceId}:${seekMs}` 键，仅在 URL 深链键实际变化（或首次出现于 `sources`）时同步 `selectedId`/`seekMs`，避免资产轮询覆盖用户主动选择。

- **[R2A-07][P1] 全局命令面板 `CommandPalette` 在 IME 输入法组合态下按 Enter/Escape 误触发跳转或关闭**
  - **位置**：`apps/web/src/features/opening/search/command-palette.tsx:36, 80-87, 96`
    ```ts
    const [composing, setComposing] = useState(false);
    ...
    function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
      const action = getPaletteKeyAction(event.key, event.nativeEvent.isComposing);
      if (action === "none") return;
      event.preventDefault();
      if (action === "close") return onClose();
      if (action === "select") return selectOption(activeIndex);
    ```
  - **现象与触发**：在 Safari/WebKit 或部分 Linux/Chromium 中文输入法下，用户在命令面板输入拼音并按 `Enter` 上屏候选词时，面板直接执行 `selectOption(activeIndex)` 关闭并跳转到当前高亮页面/结果；按 `Escape` 取消候选词时会直接关掉整个命令面板。
  - **根因与最小修复**：组件已维护 `composing` 状态并在全局快捷键（41 行）检查了 `event.keyCode !== 229`，但 `handleKeyDown`（81 行）仅传递了 `event.nativeEvent.isComposing`。将第 81 行改为：
    `const isComposing = composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;`
    并传入 `getPaletteKeyAction(event.key, isComposing)`。

- **[R2A-08][P1] `CitationReaderHost` 全局 Escape 监听忽略 `defaultPrevented`、IME 与上层模态框，造成快捷键冲突与焦点劫持**
  - **位置**：`apps/web/src/features/opening/inbox/citation-reader-host.tsx:555-560, 769-775`
    ```ts
    function onKeyDown(event: KeyboardEvent) {
      const active = requestRef.current;
      if (event.key === "Escape" && active?.mode === "peek") {
        event.preventDefault();
        closePeek(active.peekTrigger === "button");
        return;
      }
    ```
  - **现象与触发**：用户通过按钮打开非模态的“出处暂看”浮层（`<aside role="region">`）后，再按 `Cmd+K` 打开 `CommandPalette`（因暂看浮层不是 `dialog[open]`，命令面板会正常叠在其上方）或在页面输入法组合期间按 `Escape`，本应仅关闭上层弹窗或取消输入法候选词，结果同时关掉了暂看浮层并触发 `restoreReaderReturnPoint` 抢走当前焦点。
  - **根因与最小修复**：`document` 级 `keydown` 监听对 `Escape` 未校验事件是否已被消费、是否处于 IME 组合态以及是否存在顶层打开的模态对话框。在 771 行增加前置守卫：
    `if (event.key === "Escape" && active?.mode === "peek" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && !document.querySelector('dialog[open],[role="dialog"][data-state="open"]'))`

- **[R2A-09][P1] 考前练习 `CourseExamView` 的 `restore()` 共用布尔 `mounted` ref，并发恢复会提前解锁表单**
  - **位置**：`apps/web/src/features/opening/exam-sprint/course-exam-view.tsx:76, 104-122`
    ```ts
    const mounted = useRef(true);
    ...
    useEffect(() => {
      mounted.current = true;
      async function restore() {
        ...
        try { await readResponse(await fetch(endpoint, { cache: "no-store" })); }
        ...
        finally { if (mounted.current) setRecovering(false); }
      }
      void restore();
      return () => { mounted.current = false; };
    }, [store, endpoint]);
    ```
  - **现象与触发**：在 React StrictMode 双挂载或 `endpoint` 切换时，前一次 `restore()` 请求尚未结束，新的 `useEffect` 已将共享的 `mounted.current` 置回 `true`；旧请求先完成时会直接执行 `setData` 并调用 `setRecovering(false)`，在新一次恢复核对完成前提前解除表单 `locked` 状态并覆写状态。
  - **根因与最小修复**：用跨 effect 共享的 `mounted.current` 代替按次隔离的取消与序号守卫，削弱了恢复期并发锁。在 `useEffect` 内创建局部变量 `let active = true; const controller = new AbortController();`，向 `fetch(endpoint, { cache: "no-store", signal: controller.signal })` 传入 `signal`，仅在 `active && mounted.current` 时写状态与 `setRecovering(false)`，清理函数设置 `active = false; controller.abort();`。

- **[R2A-10][P1] 设置页 `LearningSettingsSection` 读写偏好缺失序号守卫与取消机制，存在旧响应覆盖用户修改**
  - **位置**：`apps/web/src/features/opening/settings/settings-view.tsx:56-89`
    ```ts
    const loadSettings = useCallback(async () => {
      setLoading(true);
      setReady(false);
      setError("");
      try {
        const body = await fetchWorkspacePreferences();
        setLearningPreferences(body.learningPreferences ?? disabledLearningPreferences);
        setReady(true);
      } catch {
        setError("设置暂时无法读取，请重试。");
      } finally {
        setLoading(false);
      }
    }, []);
    ```
  - **现象与触发**：在 StrictMode 双触发、快速切换设置分区或点击“重新读取”与保存交错时，较慢的旧 `fetchWorkspacePreferences()` 响应返回后会覆盖较新的偏好数据或用户刚勾选的开关，也可能在后发请求仍进行中时提前将 `loading` 置为 `false` 或把已成功的页面覆盖为失败告警。
  - **根因与最小修复**：`loadSettings` 与 `saveLearningPreferences` 均无请求序号守卫与卸载保护。新增 `loadSeq = useRef(0)` 与 `mounted = useRef(true)`（在 `useEffect` 清理中置 `false` 并递增 `loadSeq.current++`），`loadSettings` 仅在 `seq === loadSeq.current && mounted.current` 时更新状态，`saveLearningPreferences` 同样校验 `mounted.current` 与 `loadSeq.current` 一致后再回写 `learningPreferences`/`notice`/`error`。

- **[R2A-11][P1] 搜索工作区 `SearchWorkspace` 缺失防抖、IME 组合态拦截与请求取消，输入中文逐键轰炸搜索接口**
  - **位置**：`apps/web/src/features/opening/search/search-workspace.tsx:24-48, 63-71`
    ```ts
    useEffect(() => {
      if (!query.trim()) { ... return; }
      let active = true;
      setLoading(true); setError(""); setHits([]);
      searchApi.search(query, 40)
        .then((nextHits) => { if (active) setHits(nextHits); })
        ...
      return () => { active = false; };
    }, [query, reloadToken, searchApi]);
    ```
  - **现象与触发**：用户在搜索框输入中文（如拼音输入 4 个汉字约 12 次击键）时，每个未上屏拼音字母都会立即清空结果列表、闪烁“正在搜索…”并发起一次无取消的 `limit=40` 搜索请求，造成持续抖动与无效并发请求堆积；且仅在按回车时同步 `?q=`，直接输入得到的搜索结果刷新页面即丢失。
  - **根因与最小修复**：与同目录 `command-palette.tsx` 相比，遗漏了 `composing` 状态、`SEARCH_DEBOUNCE_MS` 防抖与 `AbortController` 取消。为输入框补齐 `onCompositionStart`/`onCompositionEnd` 维护 `composing`，在 `useEffect` 中于 `composing` 期间跳过请求并使用 `window.setTimeout(..., SEARCH_DEBOUNCE_MS)` 防抖（清理函数 `clearTimeout`），如 `searchApi.search` 支持则透传 `AbortSignal`。
