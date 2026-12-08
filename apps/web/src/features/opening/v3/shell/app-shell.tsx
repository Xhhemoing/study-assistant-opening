"use client";
import { usePathname } from "next/navigation";
import { Suspense, createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MessageSquare, MoreHorizontal, PanelLeft, Search } from "lucide-react";
import { TransitionLink, ViewTransitionBoundary } from "../motion/view-transition";
import { Sheet } from "../ui/sheet";
import { NAV_CORE, NAV_SYSTEM, NAV_TOOLS, activeNavId, featureHref, type Feature } from "./features";
import { FEATURE_ICONS } from "./icons";
import { useLayoutPref } from "./use-layout-pref";
import { HeaderToolsSlot } from "./header-tools-slot";
import { ui } from "../ui/controls";

export type RecentThread = { id: string; title: string; href: string };

/** 生产可覆盖的导航：入口、无障碍名称、激活判定。不传则用功能注册表的默认导航。 */
export type ShellNav = {
  label: string;
  mobileLabel: string;
  core: Feature[];
  tools: Feature[];
  system: Feature[];
  isActive: (item: Feature, pathname: string) => boolean;
};

/** 手机「更多」抽屉底部的全局项（问 AI、账户），由 AppShell 提供给每页的 MobileHeaderTools */
const MobileMenuExtra = createContext<{ content: ReactNode; openSearch?: () => void; footerAccount?: boolean }>({ content: null });
/** 只有在壳层内才渲染手机工具（独立渲染/测试时没有路由与导航，不输出） */
const InShell = createContext(false);

type AppShellProps = {
  children: ReactNode;
  /** 真实计数（如复习到期），键为功能 id；没有数据就不传，不显示 0 */
  counts?: Partial<Record<string, number>>;
  recent?: RecentThread[];
  /** 导航里「问 AI」等全局入口，放在核心导航之后 */
  navExtra?: ReactNode;
  /** 导航底部账户区（菜单、退出），在设置之后 */
  account?: ReactNode;
  /** 主区顶部全局提示（连接、能力、错误），不占独立页头 */
  banner?: ReactNode;
  /** 专注：隐藏导航与手机底栏 */
  hideNav?: boolean;
  /** 手机「更多」抽屉底部的全局项 */
  mobileMenuExtra?: ReactNode;
  /** 覆盖导航（生产沿用既有入口与无障碍名称） */
  nav?: ShellNav;
  /** 手机底栏末尾（如账户按钮） */
  mobileTrailing?: ReactNode;
  /** 打开全局搜索 / 命令面板（⌘K）；传入时在导航顶部显示搜索按钮 */
  onOpenSearch?: () => void;
};

/**
 * T1 壳层：导航、布局偏好、页面过渡边界。不请求业务数据、不判定掌握度。
 * 外观：根节点带 data-ui="v3" 与皮肤/密度/圆角（tailwind.css 外观层解释，换样式只改那里）。
 * 导航铺在柔和背景上，主区是一张圆角内容页；手机底栏为悬浮玻璃胶囊。
 * 动效：导航展开与收起过渡；激活底块带 view-transition-name，在入口间滑动；主区参与页面过渡。
 */
export function AppShell({ children, counts = {}, recent = [], navExtra, account, banner, hideNav = false, mobileMenuExtra = null, nav, mobileTrailing, onOpenSearch }: AppShellProps) {
  const pathname = usePathname() ?? "";
  const activeId = activeNavId(pathname);
  const isActive = (item: Feature) => nav ? nav.isActive(item, pathname) : activeId === item.id;
  const [pref, setPref] = useLayoutPref();
  const compact = pref.nav === "compact";
  // 外观属性同时写到 <html>：Radix 弹层、抽屉渲染在 body 下，也要读到外观层变量
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.ui = "v3"; root.dataset.skin = "frost"; root.dataset.density = "compact"; root.dataset.corner = "round";
    return () => { delete root.dataset.ui; delete root.dataset.skin; delete root.dataset.density; delete root.dataset.corner; };
  }, []);

  return (
    <InShell.Provider value={true}><MobileMenuExtra.Provider value={{ content: mobileMenuExtra, openSearch: onOpenSearch, footerAccount: Boolean(mobileTrailing) }}><HeaderToolsSlot.Provider value={<MobileHeaderTools recent={recent} />}>
    <div data-app-shell data-focus={hideNav} data-ui="v3" data-skin="frost" data-density="compact" data-corner="round" className="group/workspace flex h-dvh text-text app-backdrop">
      <Suspense><ViewTransitionBoundary /></Suspense>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-ctl focus:bg-surface focus:px-3 focus:py-2">跳到主要内容</a>

      <nav id="app-nav" aria-label={nav?.label ?? "主导航"} data-compact={compact} hidden={hideNav}
        className="relative hidden w-[216px] shrink-0 flex-col overflow-hidden px-1 py-3 transition-[width] duration-(--duration-state) ease-standard [view-transition-name:app-nav] data-[compact=true]:w-(--layout-nav-compact) data-[compact=true]:px-0 md:flex">
        <div className={`mb-2.5 flex items-center ${compact ? "justify-center px-1" : "justify-between pl-3 pr-1.5"}`}>
          {!compact ? (
            <div aria-hidden="true" className="flex min-w-0 items-center gap-2 select-none">
              <span className="keycap-ink grid size-6 shrink-0 place-items-center rounded-[7px] font-serif text-[13px] font-semibold leading-none tracking-tight">
                A
              </span>
              <span className="truncate font-serif text-[15px] font-semibold tracking-[-0.02em] text-text">
                AIstudy
              </span>
              <span className="rounded-pill border border-line-strong/80 bg-surface/70 px-1.5 py-0.5 font-mono text-[10px] leading-none text-text-3">
                v3
              </span>
            </div>
          ) : null}
          <button type="button" onClick={() => setPref({ nav: compact ? "expanded" : "compact" })}
            aria-label={compact ? "展开导航" : "收起导航"} aria-expanded={!compact}
            className={ui.iconSm}>
            <PanelLeft size={16} aria-hidden="true" />
          </button>
        </div>
        {onOpenSearch ? (
          <div className="mb-3 px-1.5">
            <button type="button" onClick={onOpenSearch} aria-label="打开全局搜索" title="全局搜索与快捷导航 (Ctrl / ⌘ K)"
              className={`group flex min-h-(--control-h) w-full items-center rounded-ctl text-text-2 transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-spring hover:text-text active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 ${compact ? "justify-center rounded-pill hover:bg-text/8" : "glass hover:border-line-strong"}`}>
              <span className={`grid shrink-0 justify-items-center ${compact ? "w-9" : "w-9 pl-0.5"}`}><Search size={15} aria-hidden="true" className="transition-transform duration-200 ease-spring group-hover:scale-110 motion-reduce:transition-none" /></span>
              <span data-hidden={compact} className="flex-1 whitespace-nowrap text-left text-ui text-text-3 data-[hidden=true]:sr-only">搜索或跳转…</span>
              {!compact && <kbd className="kbd-cap mr-2">⌘K</kbd>}
            </button>
          </div>
        ) : null}
        <NavGroup items={nav?.core ?? NAV_CORE} isActive={isActive} compact={compact} counts={counts} />
        {navExtra ? <div className="mt-1 px-1.5">{navExtra}</div> : null}
        <NavGroup items={nav?.tools ?? NAV_TOOLS} isActive={isActive} compact={compact} counts={counts} divided />
        <section aria-label="最近对话" data-hidden={compact || recent.length === 0} inert={compact}
          className="no-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto px-2 pt-1 transition-opacity duration-(--duration-state) data-[hidden=true]:pointer-events-none data-[hidden=true]:opacity-0">
          <p className="px-3 pb-1 text-cap text-text-3">最近</p>
          <ul>{recent.slice(0, 8).map(thread => (
            <li key={thread.id}><TransitionLink href={thread.href} className="block truncate whitespace-nowrap rounded-pill px-3 py-1.5 text-meta text-text-2 transition-colors hover:bg-text/5 hover:text-text">{thread.title}</TransitionLink></li>
          ))}</ul>
          {recent.length > 0 && <TransitionLink href={featureHref("assistant")} className="block whitespace-nowrap px-3 py-2 text-meta text-text-2 hover:text-text">全部对话</TransitionLink>}
        </section>
        <div className="mt-auto">{(nav?.system ?? NAV_SYSTEM).length > 0 ? <NavGroup items={nav?.system ?? NAV_SYSTEM} isActive={isActive} compact={compact} counts={counts} /> : null}{account ? <div className="mt-1.5 px-1">{account}</div> : null}</div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <main id="main-content" tabIndex={-1} data-scroll-root data-focus={hideNav} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-bg/88 [scrollbar-gutter:stable] [view-transition-name:app-main] md:my-2.5 md:mr-2.5 md:rounded-[22px] md:border md:border-line/90 md:bg-bg/82 md:backdrop-blur-2xl md:shadow-[inset_0_1px_0_var(--specular-top),var(--shadow-float)] data-[focus=true]:m-0 data-[focus=true]:rounded-none data-[focus=true]:border-0 data-[focus=true]:shadow-none">
          {banner}
          <div className="flex-1">{children}</div>
        </main>
        {!hideNav && <MobileTabBar items={nav?.core ?? NAV_CORE} label={nav?.mobileLabel ?? "主导航"} isActive={isActive} counts={counts} trailing={mobileTrailing} />}
      </div>
    </div>
    </HeaderToolsSlot.Provider></MobileMenuExtra.Provider></InShell.Provider>
  );
}

const countDescription = (id: string) => id === "today" ? "项待确认建议" : id === "review" ? "项待复习" : "项待完成";

function NavGroup({ items, isActive, compact, counts, divided = false }: { items: Feature[]; isActive: (item: Feature) => boolean; compact: boolean; counts: Partial<Record<string, number>>; divided?: boolean }) {
  return (
    <ul className={divided ? "mt-4 space-y-1" : "space-y-1"}>
      {items.map(item => {
        const Icon = FEATURE_ICONS[item.icon];
        const current = isActive(item);
        const count = counts[item.id];
        return (
          <li key={item.id} className="px-1.5">
            <TransitionLink href={item.route} aria-current={current ? "page" : undefined}
              className="group relative flex min-h-(--control-h) items-center rounded-ctl text-text-2 transition-[color,background-color,transform] duration-200 ease-spring hover:bg-text/[0.06] hover:text-text active:scale-[0.98] aria-[current=page]:font-medium aria-[current=page]:text-text motion-reduce:transition-none motion-reduce:active:scale-100">
              {current && <span aria-hidden="true" className="keycap absolute inset-0 rounded-ctl [view-transition-name:nav-active]" />}
              <span className={`relative grid w-9 shrink-0 justify-items-center ${compact ? "w-full gap-0.5 py-1.5" : "pl-0.5"}`}>
                <Icon size={17} aria-hidden="true" className={`transition-transform duration-200 ease-spring group-hover:scale-110 motion-reduce:transition-none ${current ? "text-accent" : ""}`} />
                {compact && <span className="text-cap motion-safe:animate-fade-in">{item.label}</span>}
              </span>
              <span data-hidden={compact} className="relative flex-1 whitespace-nowrap text-ui transition-opacity duration-(--duration-micro) data-[hidden=true]:sr-only">{item.label}</span>
              {count ? <span key={count} className={`tabular-nums text-cap font-medium text-accent motion-safe:animate-badge-pop ${compact ? "absolute right-1.5 top-1" : "relative mr-2.5 rounded-pill bg-accent-soft px-1.5 py-0.5"}`}>{count}<span className="sr-only">{countDescription(item.id)}</span></span> : current && !compact ? <span aria-hidden="true" className="relative mr-3 size-1.5 rounded-full bg-accent/80" /> : null}
            </TransitionLink>
          </li>
        );
      })}
    </ul>
  );
}

function MobileTabBar({ items, label, isActive, counts, trailing }: { items: Feature[]; label: string; isActive: (item: Feature) => boolean; counts: Partial<Record<string, number>>; trailing?: ReactNode }) {
  return (
    <div className="mx-3 mb-[calc(8px+env(safe-area-inset-bottom))] mt-1 flex items-center gap-1 rounded-pill glass p-1 [view-transition-name:app-tabbar] md:hidden">
    <nav aria-label={label} className="grid min-w-0 flex-1 grid-flow-col auto-cols-fr">
      {items.map(item => {
        const Icon = FEATURE_ICONS[item.icon];
        const current = isActive(item);
        return (
          <TransitionLink key={item.id} href={item.route} aria-current={current ? "page" : undefined}
            className="relative flex h-12 flex-col items-center justify-center gap-0.5 rounded-pill text-cap text-text-2 transition-transform duration-(--duration-micro) active:translate-y-px aria-[current=page]:font-medium aria-[current=page]:text-text">
            {current && <span aria-hidden="true" className="keycap absolute inset-0 rounded-pill [view-transition-name:tab-active]" />}
            <Icon size={19} aria-hidden="true" className="relative" />
            <span className="relative tabular-nums">{item.label}{counts[item.id] ? <>{` ${counts[item.id]}`}<span className="sr-only">{countDescription(item.id)}</span></> : null}</span>
          </TransitionLink>
        );
      })}
    </nav>
    {trailing ? <div className="shrink-0 pr-0.5">{trailing}</div> : null}
    </div>
  );
}

/** 手机每页右上：搜索 + 更多（学习工具、最近对话、设置）。 */
/** 首次挂载后才渲染：手机工具依赖客户端路由，服务端/静态渲染时不输出，也避免多余的水合。 */
export function MobileHeaderTools(props: { recent?: RecentThread[] }) {
  const inShell = useContext(InShell);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return inShell && mounted ? <MobileHeaderToolsInner {...props} /> : null;
}

function MobileHeaderToolsInner({ recent = [] }: { recent?: RecentThread[] }) {
  const [open, setOpen] = useState(false);
  const { content: extra, openSearch, footerAccount } = useContext(MobileMenuExtra);
  if (extra && openSearch) return <div className="flex items-center gap-1 md:hidden"><button type="button" aria-label="打开全局搜索" className={ui.icon} onClick={openSearch}><Search size={18} aria-hidden="true" /></button>{footerAccount ? null : extra}</div>;
  return (
    <div className="flex items-center gap-1 md:hidden">
      <TransitionLink href={featureHref("search")} aria-label="搜索" className={ui.icon}><Search size={18} aria-hidden="true" /></TransitionLink>
      <button type="button" aria-label="更多" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={ui.icon}>
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="更多" hideTitle variant="menu">
        <ul className="grid grid-cols-4 gap-1 motion-safe:stagger">
          {[...NAV_TOOLS, ...NAV_SYSTEM].map(item => {
            const Icon = FEATURE_ICONS[item.icon];
            return <li key={item.id}><TransitionLink href={item.route} onClick={() => setOpen(false)} className="flex h-16 flex-col items-center justify-center gap-1 rounded-ctl text-meta text-text-2 hover:bg-surface-2"><Icon size={20} aria-hidden="true" />{item.label}</TransitionLink></li>;
          })}
        </ul>
        {recent.length > 0 && <ul className="mt-2 border-t border-line pt-2">{recent.slice(0, 5).map(thread => (
          <li key={thread.id}><TransitionLink href={thread.href} onClick={() => setOpen(false)} className="flex min-h-(--control-h) items-center gap-2 truncate px-2 text-ui text-text-2"><MessageSquare size={16} aria-hidden="true" />{thread.title}</TransitionLink></li>
        ))}</ul>}
        {extra ? <div className="mt-2 border-t border-line pt-2" onClickCapture={() => setOpen(false)}>{extra}</div> : null}
      </Sheet>
    </div>
  );
}
