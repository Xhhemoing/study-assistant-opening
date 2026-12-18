"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { ArrowLeft, Save } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { PageHeader, ContentGrid, ContentBlock, LoadError, ui } from "../design/ui";
import { coursePath, normalizeCourseSlug } from "./course-model";

type CourseDraft = { title: string; slug: string; description: string };
const EMPTY_DRAFT: CourseDraft = { title: "", slug: "", description: "" };
const COURSE_SCENE_PRESETS = [
  {
    id: "calc-finals",
    label: "高数期末 21 天急救",
    title: "高等数学期末闭卷冲刺",
    description: "聚焦极限未定式、换元积分上下限与中值定理高频扣分步；讲义解析默认防剧透，受助题 48 小时后换参复测夺实心章。",
  },
  {
    id: "cs408-drill",
    label: "计算机 408 闭卷排雷",
    title: "计算机 408 核心大题排雷",
    description: "覆盖二级页表/TLB 置换、C 指针结构、TCP 拥塞窗口与树图算法步进推导，重点清理“看懂解析却算不对中间态”盲区。",
  },
  {
    id: "linalg-proof",
    label: "线性代数真题精推",
    title: "线性代数方程组与特征值精推",
    description: "围绕秩的不等式、基础解系与正交相似对角化真题建立错因清单，每道受助过关题排入 48 小时同族变式盲测。",
  },
] as const;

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
  const currentDraft = useRef(EMPTY_DRAFT);
  const draftEdited = useRef(false);
  const draftStorageKey = useRef<string | null>(null);
  const requestPending = useRef(false);
  const created = useRef(false);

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
    setError("");
    setNameConflict(false);
    saveCourseDraft(draftStorageKey.current, next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current) return;
    const nextTitle = title.trim();
    if (!nextTitle) {
      setError("请填写课程名称。");
      return;
    }
    // Keep the generated URL key with the input so an uncertain retry cannot create a duplicate.
    const nextSlug = normalizeCourseSlug(currentDraft.current.slug) || `course-${safeRandomUUID()}`;
    if (currentDraft.current.slug !== nextSlug) updateDraft("slug", nextSlug);
    requestPending.current = true;
    setSaving(true);
    setError("");
    setNameConflict(false);
    try {
      const response = await fetch("/api/courses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: nextTitle, slug: nextSlug, description: description.trim() }) });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) { setNameConflict(response.status === 409); setError(courseCreationError(response.status, body)); return; }
      const course = body && typeof body === "object" && "course" in body ? body.course : null;
      if (!course || typeof course !== "object" || !("id" in course) || typeof course.id !== "string" || !course.id) {
        setError("服务器返回的课程信息不完整，请先检查课程列表。该课程可能已创建。");
        return;
      }
      created.current = true;
      try { if (draftStorageKey.current) window.sessionStorage.removeItem(draftStorageKey.current); } catch { /* Storage is optional. */ }
      router.push(opening ? `/opening/courses/${encodeURIComponent(course.id)}` : coursePath(course.id));
    } catch {
      setError("网络连接异常，未能确认创建结果。请先检查课程列表，再决定是否重试。");
    } finally {
      requestPending.current = false;
      setSaving(false);
    }
  }

  return <div className="flex min-h-full flex-col bg-bg text-text"><PageHeader title="新建课程" action={<Link className={ui.quiet} href={coursesPath}><ArrowLeft aria-hidden="true" size={14} />全部课程</Link>} /><div className="flex-1"><ContentGrid className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6"><ContentBlock width="prose"><form className="space-y-5 rounded-card border border-line bg-surface p-6 shadow-card" onSubmit={submit} aria-busy={saving}><div data-testid="course-scene-presets" className="space-y-2 rounded-ctl border border-line bg-surface-2/65 p-3.5"><p className="text-xs font-medium text-text-2">一键套用理工备考模板（点击即填，创建后可直接导入 PDF 讲义与真题）：</p><div className="flex flex-wrap gap-2" role="group" aria-label="理工备考建课模板">{COURSE_SCENE_PRESETS.map(preset => <button key={preset.id} type="button" disabled={saving} data-testid={`course-preset-${preset.id}`} aria-pressed={title === preset.title} onClick={() => applyScenePreset(preset)} className={`min-h-10 rounded-pill px-3.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 ${title === preset.title ? "bg-studio-pine text-studio-on-pine" : "border border-line-strong bg-surface text-text hover:bg-surface-2"}`}>{preset.label}</button>)}</div></div><div className="space-y-1.5"><label className={ui.label} htmlFor="course-title">课程名称</label><input className={ui.input} id="course-title" required maxLength={120} disabled={saving} onChange={(event) => updateDraft("title", event.target.value)} placeholder="例如：高等数学" value={title} /></div><div className="space-y-1.5"><label className={ui.label} htmlFor="course-description">描述</label><textarea className={`${ui.input} min-h-28 leading-7`} id="course-description" maxLength={500} disabled={saving} onChange={(event) => updateDraft("description", event.target.value)} placeholder="想学会什么？（选填）" value={description} /></div>{error ? <LoadError message={error} /> : null}{nameConflict ? <div className="flex flex-wrap gap-2"><Link className={ui.quiet} href={coursesPath}>查看课程列表</Link><button className={ui.secondary} type="button" onClick={() => { updateDraft("slug", `course-${safeRandomUUID()}`); setNameConflict(false); setError(""); }}>另建一门课程</button></div> : null}<button className={ui.primary} disabled={saving} type="submit"><Save aria-hidden="true" size={14} />{saving ? "创建中" : "创建课程"}</button></form></ContentBlock></ContentGrid></div></div>;
}
