"use client";

import { useEffect, useState } from "react";
const key = "aistudy:navigation-shortcuts-seen";

export function NavigationShortcutsHint() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    try { setVisible(window.localStorage.getItem(key) !== "1"); }
    catch { setVisible(true); }
  }, []);
  if (!visible) return null;
  return <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface/80 px-3 py-1.5 text-xs text-text-2 shadow-card sm:mx-6" role="note">
    <p className="flex flex-wrap items-center gap-1.5 leading-5">
      <kbd className="kbd-cap">Ctrl / ⌘ K</kbd>
      <span>搜索，</span>
      <kbd className="kbd-cap">Ctrl / ⌘ J</kbd>
      <span>打开助理。</span>
    </p>
    <button type="button" className="min-h-7 shrink-0 rounded-pill px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent" onClick={() => {
      setVisible(false);
      try { window.localStorage.setItem(key, "1"); } catch { /* Dismissal still applies to this mounted shell. */ }
    }}>知道了</button>
  </div>;
}
