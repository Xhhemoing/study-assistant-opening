/** Shared utility classes keep the opening compatibility API and primitives aligned. */
export const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface";
const motion = "transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-spring active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 [[data-motion=reduce]_&]:active:scale-100";
/** 高度读 --control-h（v3 外观层：紧凑 36px、触屏/舒适 44px），没有外观层时仍是 44px。 */
const control = "inline-flex min-h-[var(--control-h,44px)] select-none items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-pill-ctl,var(--radius-md))] px-[var(--control-px,14px)] text-sm font-medium disabled:pointer-events-none disabled:opacity-50";
export const fieldClass = `min-h-[var(--control-h,44px)] min-w-0 w-full rounded-[var(--radius-ctl,var(--radius-md))] border border-line-strong bg-surface/80 backdrop-blur-sm reduced-transparency:bg-surface reduced-transparency:backdrop-none px-3 py-2 text-base sm:text-sm text-text shadow-[var(--field-shadow)] transition-[border-color,box-shadow,background-color] duration-150 hover:border-text-3/60 focus:border-accent focus:bg-surface placeholder:text-text-3 disabled:opacity-50 motion-reduce:transition-none ${focusRing}`;
export const ui = {
  primary: `${control} keycap-ink hover:bg-ink/94 reduced-transparency:hover:bg-ink motion-reduce:transition-none ${focusRing}`,
  secondary: `${control} keycap text-text motion-reduce:transition-none ${focusRing}`,
  quiet: `${control} text-text-2 hover:bg-text/[0.065] reduced-transparency:hover:bg-surface-2 hover:backdrop-blur-sm reduced-transparency:hover:backdrop-none hover:text-text ${motion} ${focusRing}`,
  danger: `${control} border border-danger/45 bg-surface/75 backdrop-blur-md reduced-transparency:bg-surface reduced-transparency:backdrop-none text-danger shadow-[var(--key-shadow)] hover:-translate-y-px hover:border-danger hover:bg-danger-soft/75 reduced-transparency:hover:bg-danger-soft motion-reduce:hover:translate-y-0 ${motion} ${focusRing}`,
  icon: `inline-flex size-[var(--control-h,44px)] shrink-0 items-center justify-center rounded-[var(--radius-pill-ctl,var(--radius-md))] text-text-2 hover:bg-text/[0.07] reduced-transparency:hover:bg-surface-2 hover:backdrop-blur-sm reduced-transparency:hover:backdrop-none hover:text-text disabled:pointer-events-none disabled:opacity-50 aria-pressed:keycap aria-pressed:text-text ${motion} ${focusRing}`,
  input: fieldClass,
  panel: "rounded-card border border-line bg-surface/75 backdrop-blur-xl reduced-transparency:bg-surface reduced-transparency:backdrop-none text-text shadow-card",
  label: "text-xs font-medium text-text-2",
  badge: "inline-flex min-h-6 shrink-0 items-center gap-1.5 rounded-pill px-2 text-xs font-medium leading-4 tabular-nums",
  segment: "flex gap-1 rounded-[var(--radius-pill-ctl,var(--radius-md))] well-recessed p-1",
  segmentItem: `min-h-[var(--control-h-sm,44px)] flex-1 whitespace-nowrap rounded-[var(--radius-pill-ctl,var(--radius-sm))] px-3 text-sm text-text-2 transition-[color,background-color,box-shadow] duration-150 hover:text-text aria-pressed:keycap aria-pressed:font-medium aria-pressed:text-text motion-reduce:transition-none ${focusRing}`,
} as const;
export const tone = {
  neutral: "bg-surface-2 text-text-2",
  success: "bg-accent-soft text-accent",
  warning: "bg-warn-soft text-warn",
  danger: "bg-surface text-danger ring-1 ring-inset ring-danger/30",
} as const;
