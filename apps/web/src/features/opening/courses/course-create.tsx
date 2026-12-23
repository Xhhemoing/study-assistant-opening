"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { ArrowLeft, FileText, Save, Upload, X } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { PageHeader, ContentGrid, ContentBlock, LoadError, ui } from "../design/ui";
import { coursePath, normalizeCourseSlug } from "./course-model";
import { openingUploadAccept, uploadFileRejection } from "../inbox/upload-preflight";
import { createSuperAgentApi } from "../super-agent/api";
import { createMaterialOrganizationClient } from "../library/material-organization-client";
import { userFacingMessage } from "../../../lib/user-facing-error";

type CourseDraft = { title: string; slug: string; description: string };
const EMPTY_DRAFT: CourseDraft = { title: "", slug: "", description: "" };
const COURSE_SCENE_PRESETS = [
  {
    id: "calc-finals",
    label: "高数(上)期末极限与积分排雷",
    title: "高数(上)期末极限与积分排雷",
    description: "聚焦麦克劳林展开与等价无穷小禁区、洛必达前提与换元积分上下限高频扣分步；讲义解析默认防剧透，受助题 48 小时后换参复测夺实心章。",
    handout: [
      "# 高数(上)期末极限与积分排雷",
      "",
      "## 核心公式与麦克劳林展开",
      "$$\\sin x = x - \\frac{x^3}{6} + o(x^3)$$",
      "$$\\tan x = x + \\frac{x^3}{3} + o(x^3)$$",
      "$$e^x = 1 + x + \\frac{x^2}{2} + o(x^2)$$",
      "$$\\ln(1+x) = x - \\frac{x^2}{2} + o(x^2)$$",
      "注意：等价无穷小仅在乘除因子位置可直接替换，加减法中切忌过早用一阶等价项替换导致主项误消为 0。",
      "注意：洛必达法则仅在 0/0 或 ∞/∞ 未定式且导数极限存在的前提下成立，分母非零时不能求导。",
      "注意：定积分换元时务必同步更换上下限，不能沿用原变量区间。",
      "",
      "## 闭卷自测例题（无剧透）",
      "例 1：求极限 lim(x->0) (tan(x) - sin(x)) / x^3。",
      "例 2：求极限 lim(x->0) (exp(x) - 1 - x) / x^2。",
      "例 3：求极限 lim(x->0) (x - ln(1 + x)) / x^2。",
    ].join("\n"),
  },
  {
    id: "linalg-proof",
    label: "线性代数期末行列式与特征值采分锁",
    title: "线性代数期末行列式与特征值采分锁",
    description: "围绕行列式按行展开、秩的不等式、基础解系与正交相似对角化建立闭卷采分检查清单，受助过关题自动排入 48 小时盲测。",
    handout: [
      "# 线性代数期末行列式与特征值采分锁",
      "",
      "## 核心公式与定理",
      "$$|AB| = |A||B|$$",
      "$$\\dim \\ker(A) = n - r(A)$$",
      "$$A^T A = E$$",
      "$$P^{-1}AP = \\Lambda$$",
      "注意：矩阵乘法不满足交换律，提取特征值前提是先把方程化成标准型。",
      "注意：实对称矩阵特征值必为实数，不同特征值对应的特征向量正交，但重根特征向量仍需先正交化再单位化。",
      "注意：可相似对角化的充要条件是每个特征值的几何重数等于代数重数，不能只看特征值是否为实数。",
      "",
      "## 闭卷自测题干（无剧透）",
      "例 1：设三阶矩阵 A 的特征值为 1, 2, 3，求 |A - E| 的行列式与可逆性判断依据。",
      "例 2：判断实对称矩阵能否直接用任意特征向量拼出正交矩阵 Q，写出缺失步骤。",
    ].join("\n"),
  },
  {
    id: "cs408-drill",
    label: "操作系统与计网期末核心计算排雷",
    title: "操作系统与计网(408)期末核心计算排雷",
    description: "覆盖虚拟页表/TLB 置换、LRU 命中率、TCP 拥塞窗口 Reno/NewReno 步进推导，重点清理“看懂解析却算不对中间态”盲区。",
    handout: [
      "# 操作系统与计网(408)期末核心计算排雷",
      "",
      "## 核心公式与状态转移",
      "$$EAT = \\alpha (t_{TLB} + t_m) + (1 - \\alpha)(t_{TLB} + 2t_m)$$",
      "$$ssthresh = \\max(2, \\lfloor \\text{FlightSize} / 2 \\rfloor)$$",
      "注意：页表已有有效映射不等于快表已有缓存，首次访问或 unmap 冲刷后必须先走页表回填。",
      "注意：收到 3 个冗余 ACK 触发快重传与快恢复时不能把 cwnd 归 1，只有超时重传 RTO 才把 cwnd 打回 1。",
      "注意：快表置换务必按最近最少使用顺序更新槽位，命中时要把该页移至最新端。",
      "",
      "## 闭卷自测题干（无剧透）",
      "例 1：快表容量 2，按 LRU 顺序跟踪依次访问虚页 4, 5, 6, 4 时的 hit/walk 状态。",
      "例 2：TCP Reno 初始 cwnd = 8, ssthresh = 16，在途 16 收到 3 个冗余 ACK 后写出 cwnd 与 ssthresh。",
    ].join("\n"),
  },
] as const;

const PLAIN_TEXT_MATERIAL_RE = /\.(md|markdown|txt|tex|latex|csv|py|c|cpp|java|sql)$/i;
const PLAIN_TEXT_MAX_BYTES = 200 * 1024;
const SUPPORTED_EXT_RE = /\.(pdf|docx|pptx|html|htm|md|markdown|tex|latex|ipynb|txt|csv|tsv|py|c|cpp|h|hpp|java|sql|png|jpg|jpeg|webp|mp3|m4a|wav|mp4|webm)$/i;

function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

function deriveCourseTitleFromMaterial(rawText: string, fileName?: string): string {
  const headingMatch = /^\s*#{1,4}\s+([^\r\n#]+)/m.exec(rawText);
  if (headingMatch?.[1]?.trim()) return headingMatch[1].trim().slice(0, 80);
  if (fileName) {
    const cleanName = fileName.replace(SUPPORTED_EXT_RE, "").replace(/^\d+[-_.\s]+/, "").trim();
    if (cleanName) return cleanName.slice(0, 80);
  }
  const firstLine = rawText.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? "";
  return firstLine.slice(0, 48);
}

function saveCourseDraft(key: string | null, draft: CourseDraft) {
  if (!key) return;
  try { window.sessionStorage.setItem(key, JSON.stringify(draft)); } catch { /* Storage is optional. */ }
}

function courseCreationError(status: number, body: unknown): string {
  if (status === 401) return "登录状态已过期，请重新登录后继续创建。";
  if (status === 403) return "当前账号没有创建课程的权限。";
  if (status === 409) return "课程可能已创建，请先查看课程列表。";
  if (status >= 500) return "服务暂时不可用，请稍后重试。";
  if (body && typeof body === "object" && "error" in body) {
    const error = body.error;
    // Repository messages are English ("Course slug must be lowercase kebab-case"); only localized copy passes.
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && /[\u4e00-\u9fff]/.test(error.message)) return error.message.trim();
  }
  return "课程信息还有不完整的地方，请检查后再试。";
}

export function CourseCreate({ opening = false }: { opening?: boolean }) {
  const router = useRouter();
  const coursesPath = opening ? "/opening/courses" : "/learn/courses";
  const [draft, setDraft] = useState<CourseDraft>(EMPTY_DRAFT);
  const { title, description } = draft;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [nameConflict, setNameConflict] = useState(false);
  const [initialMaterial, setInitialMaterial] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [pendingCourseId, setPendingCourseId] = useState<string | null>(null);
  const currentDraft = useRef(EMPTY_DRAFT);
  const draftEdited = useRef(false);
  const draftStorageKey = useRef<string | null>(null);
  const requestPending = useRef(false);
  const created = useRef(false);
  const createdCourseIdRef = useRef<string | null>(null);
  const importRequestKeyRef = useRef<string | null>(null);
  const importedSourceIdRef = useRef<string | null>(null);
  const uploadedSourceIdRef = useRef<string | null>(null);
  const attachedSourceIdRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/me", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const body = await response.json() as { user?: { id?: unknown; workspaceId?: unknown } };
      if (controller.signal.aborted || typeof body.user?.id !== "string" || typeof body.user.workspaceId !== "string") return;
      const key = `aistudy.course-draft.v1:${encodeURIComponent(body.user.workspaceId)}:${encodeURIComponent(body.user.id)}`;
      draftStorageKey.current = key;
      if (created.current) {
        try { window.sessionStorage.removeItem(key); } catch { /* Storage is optional. */ }
        return;
      }
      if (draftEdited.current) { saveCourseDraft(key, currentDraft.current); return; }
      try {
        const stored: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
        if (!stored || typeof stored !== "object" || !("title" in stored) || !("slug" in stored) || !("description" in stored)) return;
        if (typeof stored.title !== "string" || typeof stored.slug !== "string" || typeof stored.description !== "string") return;
        if (stored.title.length > 120 || stored.description.length > 500) return;
        const restored = { title: stored.title, slug: stored.slug, description: stored.description };
        currentDraft.current = restored;
        setDraft(restored);
      } catch { /* A missing or unreadable draft must not block course creation. */ }
    }).catch(() => undefined);
    return () => controller.abort();
  }, []);

  function updateDraft(field: keyof CourseDraft, value: string) {
    draftEdited.current = true;
    const next = { ...currentDraft.current, [field]: value };
    currentDraft.current = next;
    setDraft(next);
    saveCourseDraft(draftStorageKey.current, next);
  }

  function applyScenePreset(preset: (typeof COURSE_SCENE_PRESETS)[number]) {
    draftEdited.current = true;
    const next: CourseDraft = {
      slug: currentDraft.current.slug,
      title: preset.title,
      description: preset.description,
    };
    currentDraft.current = next;
    setDraft(next);
    if (opening) {
      setInitialMaterial(preset.handout);
      importRequestKeyRef.current = null;
    }
    setError("");
    setNameConflict(false);
    saveCourseDraft(draftStorageKey.current, next);
  }

  function updateInitialMaterial(nextText: string, fileName?: string) {
    setInitialMaterial(nextText);
    importRequestKeyRef.current = null;
    importedSourceIdRef.current = null;
    if (!currentDraft.current.title.trim() && nextText.trim()) {
      const derived = deriveCourseTitleFromMaterial(nextText, fileName);
      if (derived) updateDraft("title", derived);
    }
  }

  function clearSelectedFile() {
    setSelectedFile(null);
    uploadedSourceIdRef.current = null;
    attachedSourceIdRef.current = null;
  }

  function handleMaterialFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const rejection = uploadFileRejection(file, openingUploadAccept);
    if (rejection) {
      setError(rejection);
      return;
    }
    setError("");
    if (PLAIN_TEXT_MATERIAL_RE.test(file.name) && file.size <= PLAIN_TEXT_MAX_BYTES) {
      clearSelectedFile();
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string" && reader.result.trim()) {
          updateInitialMaterial(reader.result, file.name);
        }
      };
      reader.readAsText(file, "utf-8");
      return;
    }
    setSelectedFile(file);
    uploadedSourceIdRef.current = null;
    attachedSourceIdRef.current = null;
    if (!currentDraft.current.title.trim()) {
      const derived = deriveCourseTitleFromMaterial("", file.name);
      if (derived) updateDraft("title", derived);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current) return;
    const trimmedMaterial = opening ? initialMaterial.trim() : "";
    const fileToUpload = opening ? selectedFile : null;
    const nextTitle = title.trim() || (trimmedMaterial ? deriveCourseTitleFromMaterial(trimmedMaterial) : fileToUpload ? deriveCourseTitleFromMaterial("", fileToUpload.name) : "");
    if (!nextTitle) {
      setError("请填写课程名称。");
      return;
    }
    if (!title.trim() && nextTitle) updateDraft("title", nextTitle);
    // Keep the generated URL key with the input so an uncertain retry cannot create a duplicate.
    const nextSlug = normalizeCourseSlug(currentDraft.current.slug) || `course-${safeRandomUUID()}`;
    if (currentDraft.current.slug !== nextSlug) updateDraft("slug", nextSlug);
    requestPending.current = true;
    setSaving(true);
    setError("");
    setNameConflict(false);
    try {
      let targetCourseId = createdCourseIdRef.current;
      if (!targetCourseId) {
        const response = await fetch("/api/courses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: nextTitle, slug: nextSlug, description: description.trim() }) });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) { setNameConflict(response.status === 409); setError(courseCreationError(response.status, body)); return; }
        const course = body && typeof body === "object" && "course" in body ? body.course : null;
        if (!course || typeof course !== "object" || !("id" in course) || typeof course.id !== "string" || !course.id) {
          setError("服务器返回的课程信息不完整，请先检查课程列表。该课程可能已创建。");
          return;
        }
        targetCourseId = course.id;
        createdCourseIdRef.current = targetCourseId;
        setPendingCourseId(targetCourseId);
      }
      let sourceId: string | null = importedSourceIdRef.current ?? uploadedSourceIdRef.current;
      if (trimmedMaterial) {
        if (!importRequestKeyRef.current) importRequestKeyRef.current = safeRandomUUID();
        const importRes = await fetch("/api/opening/imports/text", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: nextTitle.slice(0, 180),
            content: trimmedMaterial,
            courseId: targetCourseId,
            providerHint: "other",
            scheduleNextDayRetell: false,
            clientKey: importRequestKeyRef.current,
          }),
        });
        if (!importRes.ok) {
          setError("课程已建好，但讲义导入暂时未完成。再次点击按钮可继续导入并直达学习，不会重复建课。");
          return;
        }
        const importBody: unknown = await importRes.json().catch(() => null);
        if (importBody && typeof importBody === "object" && "sourceId" in importBody && typeof importBody.sourceId === "string" && importBody.sourceId) {
          importedSourceIdRef.current = importBody.sourceId;
          sourceId = importBody.sourceId;
        }
      }
      if (fileToUpload) {
        let uploadedId = uploadedSourceIdRef.current;
        if (!uploadedId) {
          const uploaded = await createSuperAgentApi().uploadAttachment(fileToUpload);
          uploadedId = uploaded.id;
          uploadedSourceIdRef.current = uploadedId;
        }
        if (attachedSourceIdRef.current !== uploadedId) {
          const attachResult = await createMaterialOrganizationClient().addToCourse(targetCourseId, [uploadedId], "core");
          if (attachResult.failed.length > 0) {
            setError("课程已建好，但资料归入课程未完成。再次点击按钮可继续归入，无需重复上传。");
            return;
          }
          attachedSourceIdRef.current = uploadedId;
        }
        sourceId = uploadedId;
      }
      created.current = true;
      try { if (draftStorageKey.current) window.sessionStorage.removeItem(draftStorageKey.current); } catch { /* Storage is optional. */ }
      if (opening && autoAnalyze && sourceId) {
        router.push(`/opening/agent?sourceId=${encodeURIComponent(sourceId)}&courseId=${encodeURIComponent(targetCourseId)}&analyze=1`);
      } else if (opening && (trimmedMaterial || fileToUpload)) {
        router.push(`/opening/courses/${encodeURIComponent(targetCourseId)}/study`);
      } else {
        router.push(opening ? `/opening/courses/${encodeURIComponent(targetCourseId)}` : coursePath(targetCourseId));
      }
    } catch (cause) {
      setError(
        createdCourseIdRef.current
          ? userFacingMessage(cause, "课程已建好，但网络异常导致资料尚未确认导入。请直接重试导入，或先进入课程查看。")
          : "网络连接异常，未能确认创建结果。请先检查课程列表，再决定是否重试。",
      );
    } finally {
      requestPending.current = false;
      setSaving(false);
    }
  }

  const hasInitialMaterial = Boolean(opening && (initialMaterial.trim() || selectedFile));

  return (
    <div className="flex min-h-full flex-col bg-bg text-text">
      <PageHeader title="新建课程" action={<Link className={ui.quiet} href={coursesPath}><ArrowLeft aria-hidden="true" size={14} />全部课程</Link>} />
      <div className="flex-1">
        <ContentGrid className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">
          <ContentBlock width="prose">
            <form className="space-y-5 rounded-card border border-line bg-surface p-6 shadow-card" onSubmit={submit} aria-busy={saving}>
              <div data-testid="course-scene-presets" className="space-y-2 rounded-ctl border border-line bg-surface-2/65 p-3.5">
                <p className="text-xs font-medium text-text-2">一键套用期末急救模板（点击即填标题、无剧透讲义与自测题，点提交直达学习）：</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="理工备考建课模板">
                  {COURSE_SCENE_PRESETS.map(preset => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={saving || Boolean(pendingCourseId)}
                      data-testid={`course-preset-${preset.id}`}
                      aria-pressed={title === preset.title}
                      onClick={() => applyScenePreset(preset)}
                      className={`min-h-10 rounded-pill px-3.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 ${
                        title === preset.title ? "bg-studio-pine text-studio-on-pine" : "border border-line-strong bg-surface text-text hover:bg-surface-2"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              {opening ? (
                <div className="space-y-2 rounded-ctl border border-line bg-surface-2/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className={ui.label} htmlFor="course-initial-material">一步导入首份讲义或资料（选填，支持 PDF、Word、课件、LaTeX、代码与图片）</label>
                    <label className={`${ui.quiet} cursor-pointer`}><Upload aria-hidden="true" size={14} /><span>选择课程资料</span><input type="file" accept={openingUploadAccept} disabled={saving} onChange={handleMaterialFile} className="sr-only" /></label>
                  </div>
                  {selectedFile ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface px-3 py-2 text-xs text-text">
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText size={14} aria-hidden="true" className="shrink-0 text-accent" />
                        <span className="truncate font-medium">{selectedFile.name}</span>
                        <span className="shrink-0 tabular-nums text-text-3">{formatFileSize(selectedFile.size)}</span>
                      </span>
                      <button type="button" aria-label="移除已选文件" disabled={saving} onClick={clearSelectedFile} className="inline-flex size-6 items-center justify-center rounded-md text-text-3 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring">
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                  <textarea className={`${ui.input} min-h-28 leading-6`} id="course-initial-material" maxLength={24000} disabled={saving} value={initialMaterial} onChange={event => updateInitialMaterial(event.target.value)} placeholder="直接粘贴课堂讲义、考点提纲或 Markdown 笔记，建课后自动挂入本课并进入学习…" />
                  {hasInitialMaterial ? (
                    <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-text-2">
                      <input type="checkbox" className="size-4 accent-accent" checked={autoAnalyze} disabled={saving} onChange={event => setAutoAnalyze(event.target.checked)} />
                      <span>创建后立即生成考点拆解与闭卷快测</span>
                    </label>
                  ) : null}
                </div>
              ) : null}
              <div className="space-y-1.5"><label className={ui.label} htmlFor="course-title">课程名称</label><input className={ui.input} id="course-title" required={!hasInitialMaterial} maxLength={120} disabled={saving || Boolean(pendingCourseId)} onChange={(event) => updateDraft("title", event.target.value)} placeholder="例如：高等数学" value={title} /></div>
              <div className="space-y-1.5"><label className={ui.label} htmlFor="course-description">描述</label><textarea className={`${ui.input} min-h-24 leading-7`} id="course-description" maxLength={500} disabled={saving || Boolean(pendingCourseId)} onChange={(event) => updateDraft("description", event.target.value)} placeholder="想学会什么？（选填）" value={description} /></div>
              {error ? <LoadError message={error} /> : null}
              {pendingCourseId && error ? <div className="flex flex-wrap gap-2"><Link className={ui.quiet} href={`/opening/courses/${encodeURIComponent(pendingCourseId)}`}>先进入已建好的课程</Link></div> : null}
              {nameConflict ? <div className="flex flex-wrap gap-2"><Link className={ui.quiet} href={coursesPath}>查看课程列表</Link><button className={ui.secondary} type="button" onClick={() => { updateDraft("slug", `course-${safeRandomUUID()}`); setNameConflict(false); setError(""); }}>另建一门课程</button></div> : null}
              <button className={ui.primary} disabled={saving} type="submit"><Save aria-hidden="true" size={14} />{saving ? "创建中" : pendingCourseId && hasInitialMaterial ? "重试导入讲义并开始学习" : hasInitialMaterial ? "创建并直接开始学习" : "创建课程"}</button>
            </form>
          </ContentBlock>
        </ContentGrid>
      </div>
    </div>
  );
}
