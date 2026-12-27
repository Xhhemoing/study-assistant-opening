import { z } from "zod";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { revision, sheet, type CanvasSheet } from "./canvas-schema";

export type { CanvasSheet };
const localCopy = z.object({ revision, pending: z.boolean(), sheet }).strict();
export const blankSheet: CanvasSheet = { version: 1, note: "", strokes: [], count: 0 };
export function parseSheet(raw: string) { return sheet.parse(JSON.parse(raw)); }

export function canvasKey(scope: string | null) {
  const owner = getVerifiedSessionNamespace();
  return scope && owner ? "opening:canvas:" + JSON.stringify([owner, scope]) : null;
}

// Keep the last read value for a stale-tab check. Never overwrite a newer or unreadable sheet.
export function openSheet(scope: string | null) {
  const key = canvasKey(scope);
  let raw: string | null = null;
  let copy = { sheet: blankSheet, revision: 0, pending: false };
  let status = scope === null ? "临时对话，画布仅留在本页" : "无法保存，请下载备份";
  let usable = Boolean(key);
  try {
    if (key) {
      raw = localStorage.getItem(key);
      if (raw !== null) {
        const data = JSON.parse(raw);
        // A sheet from before cloud sync has no known remote revision.
        copy = data?.version === 1 ? { sheet: sheet.parse(data), revision: 0, pending: true } : localCopy.parse(data);
      }
      status = raw === null ? "编辑后自动存到本机" : "已保存到本机";
    }
  } catch {
    usable = false;
    status = "无法读取本机画布，请下载备份";
  }
  function current() {
    try { return usable && key !== null && key === canvasKey(scope) && localStorage.getItem(key) === raw; }
    catch { return false; }
  }
  return {
    get value() { return copy.sheet; },
    get revision() { return copy.revision; },
    get pending() { return copy.pending; },
    current, status,
    save(next: CanvasSheet, base = copy.revision, pending = true) {
      if (!usable || !key || key !== canvasKey(scope)) return scope === null ? status : "未保存，请下载备份";
      if (!current()) return "其他窗口已修改，请先下载备份";
      try {
        const updated = { revision: base, pending, sheet: next };
        const data = JSON.stringify(updated);
        localStorage.setItem(key, data);
        raw = data;
        copy = updated;
        return null;
      } catch { return "未保存，请下载备份"; }
    },
  };
}

export function bindCanvas(startKey: string | null, scope: string, id: string) {
  const target = canvasKey(id);
  if (!target || !startKey || startKey !== canvasKey(scope)) return;
  try {
    const data = localStorage.getItem(startKey);
    if (data === null || localStorage.getItem(target) !== null) return;
    localStorage.setItem(target, data);
    if (localStorage.getItem(startKey) === data) localStorage.removeItem(startKey);
  } catch { /* Leave the original in the start workspace if storage is full. */ }
}
