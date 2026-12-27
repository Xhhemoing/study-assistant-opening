"use client";

import { Drawer } from "@aistudy/ui";
import { CalendarDays, ChevronRight, Download, Focus, Inbox, Languages, LogOut, Maximize2, MoreHorizontal, Settings } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ui } from "../design/ui";
import { openingIntlLocale, useOpeningLocale, type OpeningLocale } from "../opening-copy";
import { ShellNavLink } from "./shell-nav-link";
import { FocusTimer } from "./focus-timer";
import { RecentConversations, useRecentConversations } from "./recent-conversations";
import { AppearanceControl } from "./appearance-control";

const menuRowClass = "flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2.5 text-sm text-text transition-colors duration-150 hover:bg-surface-2/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring motion-reduce:transition-none";

export function OpeningAccountMenu({ userLabel, pendingCount, focusMode, onToggleFocus, onLogout, logoutPending, logoutError, pathname, open: controlledOpen, onOpenChange, triggerOnly = false, drawerOnly = false }: {
  userLabel: string; pendingCount: number | null; focusMode: boolean;
  onToggleFocus: () => void; onLogout: () => void; logoutPending: boolean;
  logoutError?: string;
  pathname?: string;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  triggerOnly?: boolean;
  drawerOnly?: boolean;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const { recent, unavailable } = useRecentConversations(pathname, !triggerOnly && open && pathname !== undefined);
  const [version, setVersion] = useState<{ commit: string; builtAt: string } | null>(null);
  const [localePersistenceError, setLocalePersistenceError] = useState(false);
  const languageLabelId = useId();
  const focusTimerControlsId = useId();
  const { locale, copy, setLocale } = useOpeningLocale();
  const t = copy.accountMenu;
  function handleLocaleSelect(next: OpeningLocale) {
    const result = setLocale(next);
    setLocalePersistenceError(!result.persisted);
  }
  useEffect(() => {
    if (triggerOnly || !open) return;
    const controller = new AbortController();
    setVersion(null);
    fetch("/api/opening/health", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const body: unknown = await response.json();
        if (body && typeof body === "object" && "commit" in body && "builtAt" in body
          && typeof body.commit === "string" && /^[a-f0-9]{7,40}$/i.test(body.commit)
          && typeof body.builtAt === "string" && Number.isFinite(Date.parse(body.builtAt))
          && !controller.signal.aborted) {
          setVersion({ commit: body.commit, builtAt: body.builtAt });
        }
      }).catch(() => { /* Release details are optional; account actions remain available. */ });
    return () => controller.abort();
  }, [open, triggerOnly]);
  return <>
    {!drawerOnly ? <button type="button" className={ui.icon} aria-label={t.more} aria-haspopup="dialog" aria-expanded={open} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}><MoreHorizontal size={20} aria-hidden="true" /></button> : null}
    {!triggerOnly ? <Drawer open={open} onClose={() => setOpen(false)} title={t.more} keepMounted>
      <nav aria-label={t.navLabel} className="space-y-3">
        <RecentConversations recent={recent} unavailable={unavailable} onNavigate={() => setOpen(false)} />
        <div className="divide-y divide-line/70 rounded-panel border border-line/80 bg-surface">
          <ShellNavLink className={`${menuRowClass} rounded-t-panel`} href="/opening/settings/learning" onClick={() => setOpen(false)}><span className="inline-flex items-center gap-2.5"><CalendarDays size={16} aria-hidden="true" className="text-text-2" />{t.learningSchedule}</span><ChevronRight size={15} aria-hidden="true" className="text-text-3" /></ShellNavLink>
          <ShellNavLink className={menuRowClass} href="/opening/agent?panel=suggestions" onClick={() => setOpen(false)}><span className="inline-flex items-center gap-2.5 tabular-nums"><Inbox size={16} aria-hidden="true" className="text-text-2" />{t.pendingSuggestions}{pendingCount ? ` · ${pendingCount}` : ""}</span><ChevronRight size={15} aria-hidden="true" className="text-text-3" /></ShellNavLink>
          <button className={menuRowClass} type="button" aria-pressed={focusMode} onClick={() => { onToggleFocus(); setOpen(false); }}><span className="inline-flex items-center gap-2.5">{focusMode ? <Maximize2 size={16} aria-hidden="true" className="text-accent" /> : <Focus size={16} aria-hidden="true" className="text-text-2" />}{focusMode ? t.exitFocus : t.enterFocus}</span></button>
          <div className="flex min-h-11 items-center justify-between gap-3 rounded-b-panel px-3.5 py-2"><span className="text-xs font-medium text-text-2">{t.focusTimer}</span><FocusTimer active={open} controlId={focusTimerControlsId} /></div>
        </div>
        <div className="divide-y divide-line/70 overflow-hidden rounded-panel border border-line/80 bg-surface">
          <AppearanceControl />
          <div className="px-3.5 py-2">
            <div className="flex min-h-9 items-center justify-between gap-3">
              <span id={languageLabelId} className="inline-flex items-center gap-2.5 text-sm text-text"><Languages size={16} aria-hidden="true" className="text-text-2" />{t.language}</span>
              <div role="group" aria-labelledby={languageLabelId} className={ui.segment}>
                <button type="button" className={ui.segmentItem} aria-pressed={locale === "zh"} onClick={() => handleLocaleSelect("zh")}>中文</button>
                <button type="button" className={ui.segmentItem} aria-pressed={locale === "en"} onClick={() => handleLocaleSelect("en")}>English</button>
              </div>
            </div>
            {localePersistenceError ? <p role="status" className="mt-1.5 text-xs text-warn">{t.languageSessionOnly}</p> : null}
          </div>
          <ShellNavLink className={menuRowClass} href="/opening/settings" onClick={() => setOpen(false)}><span className="inline-flex items-center gap-2.5"><Settings size={16} aria-hidden="true" className="text-text-2" />{t.settings}</span><ChevronRight size={15} aria-hidden="true" className="text-text-3" /></ShellNavLink>
          <ShellNavLink className={menuRowClass} href="/opening/settings/export" onClick={() => setOpen(false)}><span className="inline-flex items-center gap-2.5"><Download size={16} aria-hidden="true" className="text-text-2" />{t.exportData}</span><ChevronRight size={15} aria-hidden="true" className="text-text-3" /></ShellNavLink>
          <button type="button" className={`${menuRowClass} text-text-2 hover:text-danger disabled:opacity-50`} onClick={onLogout} disabled={logoutPending}><span className="inline-flex min-w-0 items-center gap-2.5 truncate"><LogOut size={16} aria-hidden="true" className="shrink-0" /><span className="truncate">{logoutPending ? t.loggingOut : `${userLabel ? `${userLabel} · ` : ""}${t.logout}`}</span></span></button>
          {logoutError ? <p role="alert" className="bg-danger-soft/75 px-3.5 py-2 text-xs text-danger">{logoutError}</p> : null}
        </div>
        <p className="px-1 text-xs text-text-3 tabular-nums">{version ? <>{t.version} <span className="font-mono">{version.commit}</span> · <time dateTime={version.builtAt}>{new Date(version.builtAt).toLocaleString(openingIntlLocale(locale))}</time></> : t.versionUnavailable}</p>
      </nav>
    </Drawer> : null}
  </>;
}
