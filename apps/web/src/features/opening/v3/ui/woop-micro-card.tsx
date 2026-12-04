"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { safeStorage } from "../storage/safe-storage";

export type WoopRule = {
  obstacle: string;
  ifThenPlan: string;
  savedAt: number;
};

const WOOP_STORAGE_KEY = "aistudy.v46.woop.lastRule.v1";
const WOOP_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

const OBSTACLE_PRESETS: readonly { obstacle: string; plan: string }[] = [
  { obstacle: "下班或放学太累不想开电脑", plan: "如果回到家觉得累，就先只刷 3 张核心卡片，做完立刻休息。" },
  { obstacle: "卡在一道难题上停不下来", plan: "如果一道题 8 分钟没思路，就标记为稍后复盘，先切去下一项。" },
  { obstacle: "容易被手机消息打断", plan: "如果开始 15 分钟专注块，就把手机翻面放到伸手够不到的位置。" },
];

export function isWoopInCooldown(nowMs = Date.now()): boolean {
  const raw = safeStorage.getItem(WOOP_STORAGE_KEY);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as Partial<WoopRule>;
    return typeof parsed.savedAt === "number" && nowMs - parsed.savedAt < WOOP_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export type WoopMicroCardProps = {
  onSaved?: (rule: WoopRule) => void;
  onDismiss?: () => void;
};

/**
 * v4.6 Anti-Cheesy 20-Second WOOP Micro-Card:
 * Single-step obstacle chip -> concrete If-Then fallback rule, with 14-day cooldown.
 */
export function WoopMicroCard({ onSaved, onDismiss }: WoopMicroCardProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [customPlan, setCustomPlan] = useState(OBSTACLE_PRESETS[0]!.plan);
  const [saved, setSaved] = useState(false);

  function selectObstacle(index: number) {
    setSelectedIndex(index);
    setCustomPlan(OBSTACLE_PRESETS[index]!.plan);
  }

  function handleSave() {
    const obstacle = OBSTACLE_PRESETS[selectedIndex]!.obstacle;
    const rule: WoopRule = {
      obstacle,
      ifThenPlan: customPlan.trim() || OBSTACLE_PRESETS[selectedIndex]!.plan,
      savedAt: Date.now(),
    };
    safeStorage.setItem(WOOP_STORAGE_KEY, JSON.stringify(rule));
    setSaved(true);
    onSaved?.(rule);
  }

  return (
    <section
      aria-labelledby="woop-micro-heading"
      data-testid="woop-micro-card"
      className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5">
          <h3 id="woop-micro-heading" className="text-sm font-semibold text-text">
            20 秒设定一个防中断预案
          </h3>
          <p className="text-xs text-text-2">选一个最常见的阻碍，提前约定最小退路（14 天内不重复打扰）。</p>
        </div>
        {onDismiss ? (
          <button
            type="button"
            aria-label="关闭预案卡片"
            onClick={onDismiss}
            className="rounded-ctl p-1 text-text-3 hover:bg-surface-2 hover:text-text"
          >
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="常见阻碍">
        {OBSTACLE_PRESETS.map((item, index) => (
          <button
            key={item.obstacle}
            type="button"
            aria-pressed={selectedIndex === index}
            onClick={() => selectObstacle(index)}
            className={`min-h-8 rounded-pill border px-3 text-xs transition-colors ${
              selectedIndex === index
                ? "border-ink bg-ink text-on-ink"
                : "border-line bg-surface-2 text-text-2 hover:text-text"
            }`}
          >
            {item.obstacle}
          </button>
        ))}
      </div>

      <label className="block space-y-1 text-xs text-text-2">
        <span>如果遇到这种情况，我就：</span>
        <input
          type="text"
          value={customPlan}
          onChange={event => setCustomPlan(event.target.value)}
          className="w-full rounded-ctl border border-line bg-bg px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </label>

      <div className="flex items-center justify-between gap-2">
        {saved ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-accent">
            <Check size={13} aria-hidden="true" />
            预案已记下，祝今天学得轻松。
          </span>
        ) : <span className="text-xs text-text-3">仅保存在本机</span>}
        <button
          type="button"
          onClick={handleSave}
          disabled={saved}
          className="inline-flex min-h-8 items-center gap-1 rounded-ctl bg-ink px-3.5 text-xs font-medium text-on-ink transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {saved ? "已保存" : "记下预案"}
        </button>
      </div>
    </section>
  );
}
