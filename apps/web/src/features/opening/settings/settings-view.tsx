"use client";

import type { LearningPreferences } from "@aistudy/contracts";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LoaderCircle, RefreshCw, Save } from "lucide-react";
import { LoadingRows, PageHeading, ui } from "../design/ui";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { SemesterSettingsForm } from "../timetable/semester-settings-form";
import { TimetableImport } from "../timetable/timetable-import";
import { PreferenceControls } from "../teaching/preference-controls";
import { AppearanceSettings, DiagnosticsSettings } from "./appearance-settings";
import { AdvancedSettingsView } from "./advanced-settings-view";
import { disabledLearningPreferences, fetchWorkspacePreferences, learningSwitches, putWorkspacePreferences } from "./settings-shared";
import { SettingsHashRedirect } from "./settings-hash-redirect";
import { createOpeningApi } from "../client/api";
import { ExplanationHabitSettingsPanel } from "../assistant/explanation-habit-controls";
import { MemoryPanel } from "../assistant/memory-panel";
import { ProtocolBridgePanel } from "../protocol-bridge/protocol-bridge-panel";

export type SettingsSection = "appearance" | "learning" | "ai";
const sections = [{ id: "appearance", label: "外观", suffix: "" }, { id: "learning", label: "学习", suffix: "/learning" }, { id: "ai", label: "AI 与数据", suffix: "/ai" }] as const;

export function SettingsView({ basePath = "/settings", section = "appearance", planning }: { basePath?: string; section?: SettingsSection; planning?: ReactNode } = {}) {
  const memoryApi = useMemo(() => createOpeningApi(), []);
  return <div className="min-w-0 bg-bg">
    <PageHeading title="设置" />
    <SettingsHashRedirect basePath={basePath} />
    <div className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6 lg:grid lg:grid-cols-[10.5rem_minmax(0,1fr)] lg:items-start lg:gap-10">
      <nav aria-label="设置分区" className="no-scrollbar mb-5 flex gap-1.5 overflow-x-auto lg:mb-0 lg:flex-col">
        {sections.map(item => <Link key={item.id} href={`${basePath}${item.suffix}`} aria-current={section === item.id ? "page" : undefined}
          className={`inline-flex min-h-10 shrink-0 items-center rounded-ctl px-3.5 text-sm transition-[background-color,color,box-shadow,transform] duration-150 ease-out-strong active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${section === item.id ? "keycap font-medium text-text" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}>{item.label}</Link>)}
      </nav>
      <div className="min-w-0 space-y-6">
        {section === "appearance" ? <AppearanceSettings /> : section === "learning" ? <LearningSettingsSection planning={planning} /> : <>
          <SprintPassRedeemSection />
          <section id="connections" className="scroll-mt-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5 rounded-card border border-line bg-surface p-4 shadow-card">
              <Link className={ui.secondary} href={`${basePath}/connections`}>外部资料连接</Link>
              <Link className={ui.secondary} href={`${basePath}/export`}>导出数据</Link>
              <a className={ui.quiet} href="#daily-budget">每日用量</a>
            </div>
            <ProtocolBridgePanel />
          </section>
          <section
            aria-labelledby="data-boundary-heading"
            data-testid="settings-data-boundary"
            className="space-y-2.5 rounded-card border border-line bg-surface p-4 shadow-card"
          >
            <h2 id="data-boundary-heading" className="text-sm font-semibold text-text">数据与学习边界说明</h2>
            <p className="text-xs leading-6 text-text-2">
              本工作台面向 18 岁及以上自主学习者设计，默认不设打卡惩罚、连日焦虑提示与外部排名对比。
            </p>
            <p className="text-xs leading-6 text-text-3">
              存储分层：界面偏好与错因标注「仅本地阅览」；离线复习包「本地优先」；笔记与卡片经「区域云端同步」，导出 Markdown 自动携带 AI 辅助内容标识。
            </p>
          </section>
          <DiagnosticsSettings />
          <ExplanationHabitSettingsPanel />
          <section id="memory" aria-label="AI 记忆设置" className="scroll-mt-6 border-b border-line pb-6">
            <MemoryPanel api={memoryApi} />
          </section>
          <AdvancedSettingsView basePath={basePath} embedded />
        </>}
      </div>
    </div>
  </div>;
}
export function LearningSettingsSection({ planning }: { planning?: ReactNode } = {}) {
  const [learningPreferences, setLearningPreferences] = useState<LearningPreferences>(disabledLearningPreferences);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);

  const loadSettings = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setReady(false);
    setError("");
    try {
      const body = await fetchWorkspacePreferences();
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLearningPreferences(body.learningPreferences ?? disabledLearningPreferences);
      setReady(true);
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setError("设置暂时无法读取，请重试。");
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSettings();
    return () => {
      mountedRef.current = false;
      loadSeqRef.current++;
    };
  }, [loadSettings]);

  async function saveLearningPreferences() {
    if (!ready || loading || saving) return;
    const seq = loadSeqRef.current;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const body = await putWorkspacePreferences({ learningPreferences });
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLearningPreferences(body.learningPreferences ?? learningPreferences);
      setNotice("学习偏好已保存。");
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setError("学习偏好保存失败，请重试。");
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  return <div className="space-y-6">
        <section id="preferences" className="scroll-mt-6 grid gap-4 border-b border-line pb-6 sm:grid-cols-[12rem_minmax(0,1fr)]" aria-labelledby="learning-preferences-heading">
          <div>
            <h2 className="text-sm font-semibold text-text" id="learning-preferences-heading">学习偏好</h2>
            <p className="mt-1 text-xs leading-6 text-text-3">评价、补测与提醒，直接影响学习闭环。</p>
          </div>
          <div className="space-y-3">
            {loading ? <LoadingRows label="正在读取设置" /> : null}
            {error ? (
              <div className="flex flex-wrap items-center gap-3 rounded-card border border-danger/25 bg-danger-soft p-3.5" role="alert">
                <p className="text-sm text-danger">{error}</p>
                <button className={ui.secondary} onClick={() => void loadSettings()} type="button">
                  <RefreshCw aria-hidden="true" size={14} />重新读取
                </button>
              </div>
            ) : null}
            {!loading && ready ? (
              <>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">
                  {learningSwitches.map(({ key, label }) => (
                    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-sm text-text transition-colors duration-150 hover:bg-surface-2/60 focus-within:ring-2 focus-within:ring-inset focus-within:ring-accent" key={key}>
                      <span>{label}</span>
                      <input
                        checked={learningPreferences[key]}
                        className="size-5 rounded accent-accent"
                        disabled={saving || (key !== "assessmentEnabled" && key !== "autoGradeOnSave" && !learningPreferences.assessmentEnabled)}
                        onChange={(event) => setLearningPreferences((current) =>
                          key === "assessmentEnabled" && !event.target.checked
                            ? { ...disabledLearningPreferences, autoGradeOnSave: current.autoGradeOnSave }
                            : { ...current, [key]: event.target.checked },
                        )}
                        type="checkbox"
                      />
                    </label>
                  ))}
                </div>
                <p className="text-xs leading-6 text-text-3">首次提交自动批改独立于自动评价；关闭不影响手动批改。改答案后需手动重新批改；无可用模型或达到每日自动额度时只保存答案。</p>
                <button className={ui.primary} disabled={saving || !ready} onClick={() => void saveLearningPreferences()} type="button">
                  {saving ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" size={14} /> : <Save aria-hidden="true" size={14} />}
                  保存学习偏好
                </button>
              </>
            ) : null}
          </div>
        </section>

        <section id="intervention" className="scroll-mt-6 grid gap-4 border-b border-line pb-6 sm:grid-cols-[12rem_minmax(0,1fr)]" aria-labelledby="intervention-preferences-heading">
          <div>
            <h2 className="text-sm font-medium text-text" id="intervention-preferences-heading">教学介入偏好</h2>
            <p className="mt-1 text-xs leading-6 text-text-3">选择主动提醒的程度；你主动提问时始终可以获得帮助。</p>
          </div>
          <div className="min-w-0">
            <PreferenceControls scope="global" simplified />
          </div>
        </section>

        <section id="planning" className="scroll-mt-6 grid gap-4 border-b border-line pb-6 sm:grid-cols-[12rem_minmax(0,1fr)]" aria-labelledby="opening-planning-heading">
          <div>
            <h2 className="text-sm font-medium text-text" id="opening-planning-heading">开学排程</h2>
            <p className="mt-1 text-xs leading-6 text-text-3">导入课表并确认学期设置后，可在学习安排里调整可用时间和任务。</p>
          </div>
          <div className="space-y-8">
            {planning ?? <Link className={ui.secondary} href="/opening/settings/learning?planning=1#planning">调整学习安排</Link>}
            <SemesterSettingsForm />
            <TimetableImport />
          </div>
        </section>

    {notice ? <p className="text-sm text-accent" role="status">{notice}</p> : null}
  </div>;
}


function SprintPassRedeemSection() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  async function handleRedeem() {
    const trimmed = code.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/opening/pass-redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activationCode: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as {
        activeSku?: string | null;
        expiresAt?: string | null;
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setMessage({ kind: "err", text: data?.error?.message ?? "激活码核销失败，请检查后重试。" });
        return;
      }
      const until = data?.expiresAt ? new Date(data.expiresAt).toLocaleDateString("zh-CN") : "限期内";
      setCode("");
      setMessage({ kind: "ok", text: `冲刺卡密已激活，有效期至 ${until}。` });
    } catch {
      setMessage({ kind: "err", text: "网络异常，暂时无法核销激活码。" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="sprint-pass"
      aria-labelledby="sprint-pass-heading"
      className="scroll-mt-6 space-y-3 rounded-card border border-line bg-surface p-4 shadow-card"
    >
      <div>
        <h2 id="sprint-pass-heading" className="text-sm font-semibold text-text">冲刺卡密激活与续期</h2>
        <p className="mt-1 text-xs leading-6 text-text-2">
          粘贴期末或考季买断冲刺卡密（ASP1. 开头）即可解锁深度手写盲转录与排错额度。买断制零自动续费，开通 3 天内判题有数学错误凭截图全额退。
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          value={code}
          onChange={e => setCode(e.target.value)}
          placeholder="ASP1...."
          aria-label="冲刺卡密激活码"
          autoComplete="off"
          maxLength={512}
          className="min-h-11 min-w-[14rem] flex-1 rounded-ctl border border-line-strong bg-surface px-3 py-2 font-mono text-base text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 sm:min-h-10 sm:text-xs"
        />
        <button type="button" className={ui.primary} disabled={busy || !code.trim()} onClick={() => void handleRedeem()}>
          {busy ? "正在核销…" : "核销激活"}
        </button>
      </div>
      {message ? (
        <p role={message.kind === "err" ? "alert" : "status"} className={`text-xs ${message.kind === "err" ? "text-danger" : "text-accent"}`}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
