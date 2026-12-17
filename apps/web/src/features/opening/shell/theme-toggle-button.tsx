"use client";

import { Moon, Sun } from "lucide-react";
import { useAppearancePreferences } from "../settings/appearance-preferences";

export function ThemeToggleButton({
  locale = "zh",
  className = "",
}: {
  locale?: "zh" | "en";
  className?: string;
}) {
  const { resolvedTheme, updatePreferences } = useAppearancePreferences();
  const isDarkTheme = resolvedTheme === "dark";
  const label = isDarkTheme
    ? locale === "en"
      ? "Switch to light mode"
      : "切换为浅色模式"
    : locale === "en"
      ? "Switch to dark mode"
      : "切换为深色模式";

  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => updatePreferences({ theme: isDarkTheme ? "light" : "dark" })}
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-text-2 transition-colors hover:bg-studio-well hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:size-9 ${className}`}
    >
      {isDarkTheme ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
    </button>
  );
}
