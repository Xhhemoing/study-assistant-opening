"use client";

import type {
  ExplanationDensityValue,
  ExplanationForm,
  ExplanationLanguageValue,
  ExplanationProfilePatchRequest,
  ExplanationProfileV1,
  LearnerStage,
  NegativeRuleCode,
} from "@aistudy/contracts";
import {
  EXPLANATION_FORMS,
  LEARNER_STAGES,
  NEGATIVE_RULE_CODES,
} from "@aistudy/contracts";
import {
  EXPLANATION_FORM_SPECS,
  LEARNER_STAGE_SPECS,
  NEGATIVE_RULE_SPECS,
} from "@aistudy/domain/opening/ai-policy";
import { Check, Lock, RotateCcw, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type ProfileApiPayload = {
  profile: ExplanationProfileV1 | null;
  activeLabels: string[];
};

const REEXPLAIN_CHIPS: ReadonlyArray<{ id: string; label: string; prompt: string }> = [
  { id: "foundation", label: "讲浅点", prompt: "这次请按零基础入门搭桥的方式重讲：先补 1 句前置，再逐个解释符号并带一个极小例子一步步算完" },
  { id: "analogy", label: "换类比讲", prompt: "这次请用生活类比重新讲一遍刚才的内容，并把类比和公式一一对应起来" },
  { id: "example", label: "带数字算一遍", prompt: "这次请带一个极小具体数字算例把刚才的内容完整算一遍" },
  { id: "intensive", label: "强化提分版", prompt: "这次请按强化刷题阶段重讲：直给题干触发信号、核心破题变形与考场避坑" },
  { id: "sprint", label: "考前速查", prompt: "这次请按考前冲刺速查版重讲：直给核心结论骨架、前提清单和压轴坑点" },
];

async function fetchProfile(): Promise<ProfileApiPayload | null> {
  try {
    const res = await fetch("/api/opening/preferences/explanation-profile", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as ProfileApiPayload;
  } catch {
    return null;
  }
}

async function patchProfile(body: ExplanationProfilePatchRequest): Promise<ProfileApiPayload | null> {
  const res = await fetch("/api/opening/preferences/explanation-profile", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return null;
  return (await res.json()) as ProfileApiPayload;
}

/**
 * Quiet Kyoto-paper footer mounted ONLY on the latest completed AI reply.
 * Shows active locked explanation habits with 1-click removal, plus optional re-explain chips.
 */
export function ExplanationReceiptBar({
  onQuickPrompt,
  disabled = false,
}: {
  onQuickPrompt?: (text: string) => void;
  disabled?: boolean;
}) {
  const [data, setData] = useState<ProfileApiPayload | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const loaded = await fetchProfile();
    if (loaded) setData(loaded);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function removeForm(form: ExplanationForm) {
    setBusy(true);
    try {
      const next = await patchProfile({ removeForms: [form] });
      if (next) setData(next);
    } finally {
      setBusy(false);
    }
  }

  async function removeForbidden(code: NegativeRuleCode) {
    setBusy(true);
    try {
      const next = await patchProfile({ removeForbidden: [code] });
      if (next) setData(next);
    } finally {
      setBusy(false);
    }
  }

  async function setStage(stage: LearnerStage) {
    setBusy(true);
    try {
      const next = await patchProfile(
        stage === "standard"
          ? { learnerStage: null }
          : { learnerStage: { value: stage, emphasisLevel: "emphasized" } },
      );
      if (next) setData(next);
    } finally {
      setBusy(false);
    }
  }

  const labels = data?.activeLabels ?? [];
  const profile = data?.profile ?? null;
  const activeStage: LearnerStage = profile?.learnerStage?.value ?? "standard";
  const stageLabel = LEARNER_STAGE_SPECS[activeStage].label;

  return (
    <div className="mt-2.5 space-y-2" data-explanation-receipt-bar="true">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex min-h-7 items-center gap-1.5 rounded-pill border border-line bg-surface-2/70 px-2.5 py-0.5 text-xs text-text-2 transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Lock size={11} className="text-accent" aria-hidden="true" />
          <span>
            {labels.length > 0
              ? `讲解习惯：${labels.slice(0, 3).join(" · ")}${labels.length > 3 ? ` +${labels.length - 3}` : ""}`
              : `阶段：${stageLabel}`}
          </span>
          <SlidersHorizontal size={11} aria-hidden="true" />
        </button>
        {onQuickPrompt
          ? REEXPLAIN_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                disabled={disabled}
                onClick={() => onQuickPrompt(chip.prompt)}
                className="inline-flex min-h-7 items-center rounded-pill border border-line/80 bg-surface px-2.5 py-0.5 text-xs text-text-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-text disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {chip.label}
              </button>
            ))
          : null}
      </div>

      {open ? (
        <div
          className="space-y-3 rounded-ctl border border-line bg-surface p-3 text-xs text-text-2 shadow-card"
          data-explanation-receipt-popover="true"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-text">切换当前学习阶段（实时同步全站讲解）</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-text-3 hover:bg-surface-2 hover:text-text"
              aria-label="收起讲解习惯面板"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {LEARNER_STAGES.map((stage) => {
              const spec = LEARNER_STAGE_SPECS[stage];
              const selected = activeStage === stage;
              return (
                <button
                  key={stage}
                  type="button"
                  disabled={busy}
                  aria-pressed={selected}
                  onClick={() => void setStage(stage)}
                  className={`rounded-ctl border px-2.5 py-1.5 text-left transition-colors ${
                    selected
                      ? "border-accent bg-accent/10 font-medium text-text"
                      : "border-line bg-surface-2/50 text-text-2 hover:border-line-strong hover:text-text"
                  }`}
                >
                  <span className="block text-xs">{spec.label}</span>
                  <span className="mt-0.5 block line-clamp-1 text-[10px] text-text-3">{spec.audience.split("：")[0]}</span>
                </button>
              );
            })}
          </div>
          {profile && (profile.preferredForms.length > 0 || profile.forbiddenRules.length > 0) ? (
            <div className="flex flex-wrap gap-1.5 border-t border-line/70 pt-2">
              {profile.preferredForms.map((item) => (
                <span
                  key={`${item.scope}:${item.form}`}
                  className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface-2 px-2 py-0.5 text-text"
                >
                  <span>{EXPLANATION_FORM_SPECS[item.form].shortLabel}</span>
                  {item.emphasisLevel === "hard_locked" ? <span className="text-[10px] text-accent">强锁</span> : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeForm(item.form)}
                    aria-label={`取消 ${EXPLANATION_FORM_SPECS[item.form].shortLabel}`}
                    className="ml-0.5 rounded-full p-0.5 text-text-3 hover:bg-surface hover:text-text"
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
              {profile.forbiddenRules.map((item) => (
                <span
                  key={`${item.scope}:${item.code}`}
                  className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface-2 px-2 py-0.5 text-text"
                >
                  <span>{NEGATIVE_RULE_SPECS[item.code].label}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeForbidden(item.code)}
                    aria-label={`取消 ${NEGATIVE_RULE_SPECS[item.code].label}`}
                    className="ml-0.5 rounded-full p-0.5 text-text-3 hover:bg-surface hover:text-text"
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Full settings management section for learner explanation habits (mounted inside Settings -> AI).
 */
export function ExplanationHabitSettingsPanel() {
  const [profile, setProfile] = useState<ExplanationProfileV1 | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [customInput, setCustomInput] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    void fetchProfile().then((res) => {
      setProfile(res?.profile ?? null);
      setLoading(false);
    });
  }, []);

  const applyPatch = async (patch: ExplanationProfilePatchRequest, message: string) => {
    setSaving(true);
    setNotice("");
    try {
      const next = await patchProfile(patch);
      if (next) {
        setProfile(next.profile);
        setNotice(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const activeForms = new Set(profile?.preferredForms.map((item) => item.form) ?? []);
  const activeForbidden = new Set(profile?.forbiddenRules.map((item) => item.code) ?? []);
  const currentStage: LearnerStage = profile?.learnerStage?.value ?? "standard";
  const currentDensity: ExplanationDensityValue = profile?.density?.value ?? "balanced";
  const currentLang: ExplanationLanguageValue = profile?.language?.primary ?? "zh-CN";

  return (
    <section
      id="explanation-habits"
      aria-labelledby="explanation-habits-heading"
      className="grid gap-4 border-b border-line pb-6 sm:grid-cols-[12rem_minmax(0,1fr)]"
    >
      <div>
        <h2 id="explanation-habits-heading" className="flex items-center gap-1.5 text-sm font-semibold text-text">
          <Sparkles size={14} className="text-accent" aria-hidden="true" />
          <span>讲解习惯锁</span>
        </h2>
        <p className="mt-1 text-xs leading-6 text-text-3">
          设置后将在对话、Super Agent 与 Math I 精讲中强制生效；在聊天里强调一次也会自动记住。
        </p>
      </div>

      <div className="space-y-4 rounded-card border border-line bg-surface p-4 shadow-card">
        {loading ? (
          <p className="text-xs text-text-3">正在读取讲解习惯…</p>
        ) : (
          <>
            <div className="space-y-2">
              <p className="text-xs font-medium text-text">当前学习阶段（一键适配讲解深浅与节奏）</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {LEARNER_STAGES.map((stage) => {
                  const spec = LEARNER_STAGE_SPECS[stage];
                  const active = currentStage === stage;
                  return (
                    <button
                      key={stage}
                      type="button"
                      disabled={saving}
                      aria-pressed={active}
                      onClick={() =>
                        void applyPatch(
                          stage === "standard"
                            ? { learnerStage: null }
                            : { learnerStage: { value: stage, emphasisLevel: "emphasized" } },
                          `已切换至「${spec.label}」阶段`,
                        )
                      }
                      className={`rounded-ctl border px-3 py-2 text-left transition-colors ${
                        active
                          ? "border-accent bg-accent/10 text-text"
                          : "border-line bg-surface-2/50 text-text-2 hover:border-line-strong hover:text-text"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-text">{spec.label}</span>
                        {active ? <Check size={12} className="text-accent" aria-hidden="true" /> : null}
                      </div>
                      <p className="mt-1 text-[11px] leading-5 text-text-3">{spec.audience}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-text">偏好的讲解形式（建议选 1–3 项）</p>
              <div className="flex flex-wrap gap-1.5">
                {EXPLANATION_FORMS.map((form) => {
                  const active = activeForms.has(form);
                  const spec = EXPLANATION_FORM_SPECS[form];
                  return (
                    <button
                      key={form}
                      type="button"
                      disabled={saving}
                      aria-pressed={active}
                      onClick={() =>
                        void applyPatch(
                          active
                            ? { removeForms: [form] }
                            : { addForms: [{ form, scope: "global", emphasisLevel: "hard_locked" }] },
                          active ? `已关闭「${spec.shortLabel}」` : `已强锁「${spec.shortLabel}」`,
                        )
                      }
                      className={`inline-flex min-h-8 items-center gap-1 rounded-pill border px-3 text-xs transition-colors ${
                        active
                          ? "border-accent bg-accent/10 font-medium text-text"
                          : "border-line bg-surface-2/60 text-text-2 hover:border-line-strong hover:text-text"
                      }`}
                    >
                      {active ? <Check size={12} className="text-accent" aria-hidden="true" /> : null}
                      <span>{spec.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-text">明确禁止的讲法（雷区锁）</p>
              <div className="flex flex-wrap gap-1.5">
                {NEGATIVE_RULE_CODES.map((code) => {
                  const active = activeForbidden.has(code);
                  const spec = NEGATIVE_RULE_SPECS[code];
                  return (
                    <button
                      key={code}
                      type="button"
                      disabled={saving}
                      aria-pressed={active}
                      onClick={() =>
                        void applyPatch(
                          active
                            ? { removeForbidden: [code] }
                            : { addForbidden: [{ code, scope: "global", emphasisLevel: "hard_locked" }] },
                          active ? `已取消「${spec.label}」` : `已强锁「${spec.label}」`,
                        )
                      }
                      className={`inline-flex min-h-8 items-center gap-1 rounded-pill border px-3 text-xs transition-colors ${
                        active
                          ? "border-warn bg-warn/10 font-medium text-text"
                          : "border-line bg-surface-2/60 text-text-2 hover:border-line-strong hover:text-text"
                      }`}
                    >
                      {active ? <Lock size={11} className="text-warn" aria-hidden="true" /> : null}
                      <span>{spec.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs text-text-2">
                <span className="block font-medium text-text">讲解详略</span>
                <select
                  disabled={saving}
                  value={currentDensity}
                  onChange={(e) =>
                    void applyPatch(
                      { density: { value: e.target.value as ExplanationDensityValue, emphasisLevel: "emphasized" } },
                      "已更新讲解详略",
                    )
                  }
                  className="min-h-9 w-full rounded-ctl border border-line bg-bg px-2.5 text-xs text-text"
                >
                  <option value="concise">简洁精炼（只留骨架）</option>
                  <option value="balanced">适中平衡（默认推荐）</option>
                  <option value="deep">展开细讲（完整推导与边界）</option>
                </select>
              </label>

              <label className="space-y-1 text-xs text-text-2">
                <span className="block font-medium text-text">讲解语言</span>
                <select
                  disabled={saving}
                  value={currentLang}
                  onChange={(e) =>
                    void applyPatch(
                      {
                        language: {
                          primary: e.target.value as ExplanationLanguageValue,
                          keepEnglishTerms: true,
                          emphasisLevel: "emphasized",
                        },
                      },
                      "已更新讲解语言",
                    )
                  }
                  className="min-h-9 w-full rounded-ctl border border-line bg-bg px-2.5 text-xs text-text"
                >
                  <option value="zh-CN">中文为主（保留学科术语）</option>
                  <option value="bilingual_zh_main">中英双语对照</option>
                  <option value="en">英文讲解（English）</option>
                </select>
              </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-text">自定义置顶要求（最多 5 条）</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customInput}
                  maxLength={120}
                  disabled={saving}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="例如：每道题推导前先标出题干触发信号"
                  className="min-h-9 flex-1 rounded-ctl border border-line bg-bg px-3 text-xs text-text outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={saving || customInput.trim().length < 2}
                  onClick={() => {
                    const text = customInput.trim();
                    setCustomInput("");
                    void applyPatch(
                      { addPinnedDirective: { directive: text, scope: "global", emphasisLevel: "hard_locked" } },
                      "已添加置顶讲解要求",
                    );
                  }}
                  className="min-h-9 rounded-ctl border border-line bg-surface-2 px-3 text-xs font-medium text-text hover:bg-surface disabled:opacity-50"
                >
                  添加
                </button>
              </div>
              {profile?.pinnedDirectives.length ? (
                <ul className="space-y-1">
                  {profile.pinnedDirectives.map((dir) => (
                    <li
                      key={dir.id}
                      className="flex items-center justify-between gap-2 rounded-ctl border border-line/80 bg-surface-2/50 px-2.5 py-1.5 text-xs text-text"
                    >
                      <span>{dir.directive}</span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void applyPatch({ removePinnedDirectiveId: dir.id }, "已移除置顶要求")}
                        aria-label={`移除 ${dir.directive}`}
                        className="rounded p-1 text-text-3 hover:bg-surface hover:text-text"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
              <span className="text-xs text-text-3">{notice || "修改即时生效，跨页面共享"}</span>
              <button
                type="button"
                disabled={saving || !profile}
                onClick={() => void applyPatch({ resetAll: true }, "已恢复默认讲解习惯")}
                className="inline-flex min-h-8 items-center gap-1 rounded-ctl border border-line px-2.5 text-xs text-text-2 hover:bg-surface-2 hover:text-text disabled:opacity-50"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>恢复默认</span>
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
