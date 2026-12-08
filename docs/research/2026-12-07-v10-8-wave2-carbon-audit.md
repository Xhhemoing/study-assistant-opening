<!--
- Model: 4 Carbon
- Source: https://gemini.google.com/app/3178bb58f22da344
-->

---

### P0 Findings (SQL Data Drops/Distortions, CAS 409 Self-Sabotage, State Corruption)

1. **`[P0 | SQL Revision-Chain Drop]` `insights-service.ts:51–65` (`observationHeads`) — Revised or rolled-back observation chains completely vanish (`0` rows)**
   - **Failure mode**: `observationHeads` requires **both** `COALESCE(root.effective_head_id, root.id) = o.id` (`line 57`) **and** `NOT EXISTS (... r.revises_observation_id = o.id)` (`lines 60–64`).
     1. On any append-only revision chain where `root.effective_head_id` is `NULL`, `root` fails `NOT EXISTS` (because a child revises it) and the leaf fails `COALESCE(NULL, root.id) = o.id` — dropping the entire chain from all 4 observation-backed widgets.
     2. On a pointer rollback where `root.effective_head_id` points back to an earlier row `A` that still has a historical child row `B` (`B.revises_observation_id = A.id`), `A` fails `NOT EXISTS` — also dropping the chain.
   - **Minimal fix**: Use `root.effective_head_id` as primary authority when non-null, falling back to `NOT EXISTS` only when `root.effective_head_id IS NULL`:
     ```sql
     AND (
       (root.effective_head_id IS NOT NULL AND root.effective_head_id = o.id)
       OR (root.effective_head_id IS NULL AND NOT EXISTS (
         SELECT 1 FROM opening_learning_observations r
         WHERE r.workspace_id = o.workspace_id AND r.owner_user_id = o.owner_user_id
           AND r.revises_observation_id = o.id
       ))
     )
     ```

2. **`[P0 | SQL Failure Inflation, Yield Dilution & `insufficient_data` Leak]` `insights-service.ts:185, 251, 406–429` (`readRootCauses`, `readFlow`, `flowWidget`) — Assisted passes & ungraded submissions counted as failures; circadian yield diluted by unscored attempts; `goldenWindow` leaks `"ready"` when `effectiveFlow` is `"insufficient_data"`**
   - **Failure mode**:
     1. In `readRootCauses` (`line 185`), `WHERE NOT (${passed(sql)}) OR o.evidence_verdict IS DISTINCT FROM 'MASTERY_ESTABLISHED'` captures **every assisted pass** (`outcome = 'correct'`, `evidence_verdict = 'MASTERY_NOT_ESTABLISHED'`) and **every pending ungraded attempt** (`outcome = 'unverified'`), inflating `unclassifiedFailures` (`"练习失分记录"` in `scale-one-insights.tsx:742, 837`) and polluting the 4 error buckets if evaluation tags exist.
     2. In `readFlow` (`line 251`), `ROUND(100.0 * COUNT(*) FILTER (WHERE is_ind_established) / COUNT(*))` divides by **all** attempts (`COUNT(*)`) rather than scored attempts (`COUNT(*) FILTER (WHERE is_scored)`), depressing `independentYieldPct` whenever unscored/retracted attempts exist.
     3. In `flowWidget` (`lines 407–429`), `goldenReady` does not check `ready` (`validAttempts >= 5 && total_minutes >= 15`). If a user has $\ge 8$ short scored attempts totaling $< 15$ minutes, the API payload emits `effectiveFlow.status: "insufficient_data"` alongside `goldenWindow: { status: "ready", peakBucket: "...", buckets: [...] }`.
   - **Minimal fix**: In `readRootCauses`, filter `WHERE NOT (${passed(sql)}) AND LOWER(TRIM(o.outcome)) <> 'unverified'`. In `readFlow`, divide by `NULLIF(COUNT(*) FILTER (WHERE is_scored), 0)` with `COALESCE(..., 0)`. In `flowWidget`, gate `const goldenReady = ready && scored.length >= 2 && ...`.

3. **`[P0 | Single-Tab 409 Conflict Loop, Lost Edits & Undo Corruption]` `scale-two-mindmap.tsx:397–398, 517–568, 584–595` (`persistLayoutMutation`, `handleUndo`) — Rapid mutations send duplicate `expectedRevision`, trigger 409 rollbacks, and corrupt `undoStack`**
   - **Failure mode**: `persistLayoutMutation` reads `previous = layoutRef.current`, applies `setLayout(nextCandidate)` **without** incrementing `layoutRevision` or queuing requests, and sends `expectedRevision: previous.layoutRevision`. Any second edit within one network RTT (dragging two nodes, toggling heatmap + `V` mode, clicking two archetypes, or pressing `Ctrl+Z` twice) reads the **same** stale `layoutRevision`:
     1. When `PUT #1` resolves, `setLayout(persisted)` (`line 551`) overwrites Edit #2's optimistic state.
     2. `PUT #2` hits `graph-layout-service.ts:60` with stale `expectedRevision`, receives `409`, re-fetches `Revision + 1`, and permanently discards Edit #2.
     3. On a genuine cross-tab `409` (`lines 554–561`), `undoStack` is not cleared (so `Ctrl+Z` overwrites the remote tab's layout with stale local state), and on a `409`/network error during `handleUndo` (`line 587`), the popped `undoStack` entry is permanently lost.
   - **Minimal fix**: Serialize `persistLayoutMutation` through an in-flight mutation queue (each queued mutation rebases onto the latest `persisted.layoutRevision`, coalescing queued updates), clear `undoStack` when a cross-tab `409` replaces `layout` via `fetchGraphLayout`, and only pop `undoStack` (or push back on failure) appropriately.

4. **`[P0 | Mindmap-Mode Drag Rubber-Band & DAG Coordinate Corruption]` `scale-two-mindmap.tsx:450–472, 823–850` (`effectivePositions`, `handleCanvasPointerUp`) — Dragging a node in `"导图树"` mode writes `pinned: true` to DB and immediately snaps back on release**
   - **Failure mode**: While dragging in `viewMode === "mindmap"`, `effectivePositions` (`line 454`) renders `dragState.currentX/Y`. On `pointerup` (`line 827`), `setDragState(null)` runs and `persistLayoutMutation` persists `{ x, y, pinned: true }` to Postgres (`"已保存排布"`). Immediately on that render, `effectivePositions` skips `if (!isMindmap && saved?.pinned)` (`line 459`) and returns `mindmapPositions[node.id]` (`line 464`) — snapping the node straight back to its auto-radial coordinates while overwriting its `"架构图"` DAG coordinates in `layout.nodes`.
   - **Minimal fix**: Either honor `saved?.pinned` in mindmap mode via separate per-mode coordinates (or disable node dragging when `layout.viewMode === "mindmap"` so `"架构图"` coordinates aren't silently overwritten by invisible radial drags).

5. **`[P0 | Course-Switch Layout Bleed/Overwrite & Unpersisted Viewport Snap-Back]` `scale-two-mindmap.tsx:405–442, 517–568, 665–700, 740–750, 795–807, 1526–1539`**
   - **Failure mode**:
     1. **Course-switch race**: `useEffect([courseId])` (`line 405`) does not reset `layout` to `DEFAULT_LAYOUT` or clear `dragState` before fetching the new course's layout, and `persistLayoutMutation` does not check whether `courseId` changed while `await putGraphLayout` / `await fetchGraphLayout` was in flight — allowing Course A's layout response (or an edit during loading) to overwrite Course B's state.
     2. **Lost & snapping `viewport`**: `handleZoomBy`, `handleFitCenter`, `handleWheel`, canvas pan (`finished.kind === "pan"`), and minimap click mutate `layout.viewport` via raw `setLayout` without ever persisting to `putGraphLayout`, and any in-flight node/toggle `PUT` response (`setLayout(persisted)` at line 551) violently snaps the camera back to its pre-pan/pre-zoom coordinates.
   - **Minimal fix**: Reset `setLayout(DEFAULT_LAYOUT)` and `setDragState(null)` synchronously when `courseId` changes; capture `targetCourseId = courseId` and abort state updates if `activeCourseIdRef.current !== targetCourseId`; preserve live `viewport` across `PUT` responses and debounce-persist `viewport` (`{ recordUndo: false }`) on pan-end / wheel-settle / fit-center.

### P1 Findings (500 Layout Brick, Wild-Graph Lock Misattribution, PG Version/Filter Bugs, SVG/IME/A11y)

6. **`[P1 | Unrecoverable 500 Brick on Invalid Stored Layout]` `graph-layout-service.ts:34–38, 51` (`readLayout`, `putGraphLayout`)**
   - **Failure mode**: `readLayout` throws an unhandled `Error("Invalid stored course graph layout")` (`500`) whenever stored JSONB fails `courseGraphLayoutSchema`. Because `putGraphLayout` calls `readLayout(tx, scope, courseId)` (`line 51`) before overwriting, any legacy/corrupted row bricks **both `GET` and `PUT`** permanently (the client catches the `GET` error and resets to `expectedRevision: 0`, then every `PUT` 500s at `readLayout`). *(Note: `subject_type = 'document'` at lines 32 and 57 correctly satisfies the `library_properties` CHECK constraint.)*
   - **Minimal fix**: If `!parsed.success` in `readLayout`, extract `layoutRevision` safely if numeric (else `0`) and fall back to default layout fields instead of throwing `500`, allowing subsequent `PUT`s to self-heal the row.

7. **`[P1 | Wild-Graph Lock Misattribution & Unmarked Unconfirmed Nodes]` `scale-two-mindmap.tsx:1156, 1230–1321, 1337–1405`**
   - **Failure mode**: Line 1156 sets `const isUnconfirmedEdge = hasUnconfirmedGraph || edge.status !== "supported"`, which marks **every confirmed edge** in the entire course as unconfirmed whenever a single node/edge is unconfirmed. Meanwhile, actual unconfirmed nodes (`node.status !== "supported"`) receive **zero** visual differentiation on the canvas (`lines 1230–1321`) or in `selected-node-inspector` (`lines 1337–1405`), rendering solid mastery borders and accepting `"公理"`/`"定理"` role tags identically to verified nodes.
   - **Minimal fix**: Scope `isUnconfirmedEdge` to `edge.status !== "supported" || unconfirmedNodeIds.has(edge.from) || unconfirmedNodeIds.has(edge.to)`, render dashed ochre borders + a `"待确认"` indicator on nodes with `node.status !== "supported"`, and surface the unconfirmed lock notice inside `selected-node-inspector`.

8. **`[P1 | PG <=15 Parse Failure, Archived-Course Leakage, Missing Zero-Count Funnel Tracks & Hidden Filter Errors]` `insights-service.ts:86–97, 111–126, 182, 279–322` + `scale-one-insights.tsx:224–227, 264, 998–1103`**
   - **Failure mode**:
     1. `readDecay` (`lines 120, 125`) uses `pg_input_is_valid(...)`, which is **PostgreSQL 16+ only** and fails SQL parsing (`42883`) on PG 14/15.
     2. When `courseId IS NULL` (`"全部课程"`), none of the 5 SQL queries exclude archived courses (`courses.archived_at IS NOT NULL`), leaking archived-course stats that `ScaleOneInsights`'s dropdown and `requireOwnedContinuumCourse` (`404`) exclude.
     3. `readFunnel` only returns tracks with $\ge 1$ uploaded source, omitting `0`-count tracks from the 3-column grid and leaving `scale-one-insights.tsx:1098` (`"暂无此类资料"`) unreachable.
     4. In `scale-one-insights.tsx:264`, `if (error && !data)` suppresses all error UI when switching `#insights-course-filter` fails after an initial load — leaving the filter selector and `"去课程精练"` button pointing at Course A while all 5 widgets silently display stale `"全部课程"` numbers.
   - **Minimal fix**: Replace `pg_input_is_valid` with strict regex + safe ISO/numeric bounds if PG <16 is supported; exclude `archived_at IS NOT NULL` courses when `a.course_id IS NULL`; pad missing `["document", "video", "audio"]` zero-tracks in `funnelWidget` when `totalSources >= 1`; and render an explicit error banner (or clear stale `data`) when `error` is set during course-filter switches.

9. **`[P1 | SVG Pointer-Capture Leak, Passive `onWheel`, 300ms Drag Lag, Duplicate Chinese `<pattern>`/SVG IDs, IME & Keyboard Trap]` `scale-two-mindmap.tsx:740, 752, 766, 1074–1117, 1241–1259, 1432, 1484` + `scale-one-insights.tsx:479, 505`**
   - **Failure mode**:
     1. **Stuck drag & lag**: `handleCanvasPointerDown` (`line 752`) and `handleNodePointerDown` (`line 766`) omit `setPointerCapture(event.pointerId)` (releasing outside `<svg>` drops `pointerup` and locks dragging on); `transition-all duration-300` (`line 1257`) stays active on the dragged `<g>` causing 300ms drag lag; and React's synthetic `onWheel` (`line 1076`) cannot reliably `preventDefault()` in passive wheel listeners.
     2. **Chinese `<pattern id>` & split-pane `<marker id>` collisions**: In `scale-one-insights.tsx:479, 505`, `row.groupKey.replace(/[^a-zA-Z0-9_-]/g, "")` strips 100% of CJK characters to `""` when scoped to a course (`groupKey = skill_label`), giving every row the exact same duplicate `<pattern id>`. In `scale-two-mindmap.tsx:1085–1107, 1433, 1485`, static `vellum-arrow-*` and input IDs collide across split panes.
     3. **IME & `role="application"` keyboard trap**: Both popover `<input>`s (`lines 1432, 1484`) lack `<form>`/`Enter` handlers and `useImeSafeComposition`; `<svg role="application">` (`line 1074`) hijacks screen-reader browse keys while `<g data-graph-node>` / `<g data-graph-edge>` lack `tabIndex={0}`, `role="button"`, and `onKeyDown` activation.
   - **Minimal fix**: Capture/release `event.pointerId` on `<svg>`, disable `transition-all` on the actively dragged node, attach `{ passive: false }` native `wheel` on `svgRef`, hoist one shared `<pattern id={ochreStripePatternId}>` in `ScaleOneInsights`, namespace `ScaleTwoMindmap` marker/input IDs via `useId()`, wrap popover inputs in IME-safe `<form>`s, and switch `<svg>` to `role="region"` with focusable `tabIndex={0}` + `Enter`/`Space` handlers on nodes.
