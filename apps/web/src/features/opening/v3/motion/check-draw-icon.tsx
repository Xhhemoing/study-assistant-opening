"use client";

/**
 * 描边勾号（Memoh CheckDrawIcon）：`pathLength="1"` 归一化路径 + `check-draw` 关键帧，300ms 自绘制。
 * 减少动效时全局规则关掉动画，勾号直接以完整形态显示，语义不变。
 * label 为空时对辅助技术隐藏（纯装饰）；给出 label 时作为 img 朗读。
 */
export function CheckDrawIcon({ size = 14, label, className = "" }: { size?: number; label?: string; className?: string }) {
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label || undefined}
      className={`inline-grid shrink-0 place-items-center ${className}`}
      data-check-draw="true"
      role={label ? "img" : undefined}
    >
      <svg aria-hidden="true" className="overflow-visible" height={size} viewBox="0 0 16 16" width={size}>
        <path
          className="check-draw"
          d="M3 8.5 6.5 12 13 4.5"
          fill="none"
          pathLength={1}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
        />
      </svg>
    </span>
  );
}
