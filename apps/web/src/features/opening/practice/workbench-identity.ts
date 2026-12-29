import type { VariantFamily } from "@aistudy/domain";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";

export function workbenchHeaders(initial?: HeadersInit) {
  const headers = new Headers(initial);
  const owner = getVerifiedSessionIdentity();
  headers.set("x-opening-session-namespace", owner ? `${owner.id}:${owner.workspaceId}` : "guest");
  return headers;
}

// Same learner and question, even when help was opened in a different tab.
export const ASSIST_LOCK_TTL_MS = 24 * 3600_000;

// Only an appointment time travels outside the app. The receiver still checks the current queue.
export function retestEvent(origin: string, dueAt: number, path: string, en = false) {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const start = Math.ceil(dueAt / 1000) * 1000;
  const url = new URL(path, origin);
  url.searchParams.set("retestAt", String(dueAt));
  const label = en ? "Xueye independent retest" : "学页 · 闭卷复测";
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Xueye//Study//EN", "BEGIN:VEVENT",
    `UID:retest-${dueAt}-${url.pathname.split("/").pop()}@${url.hostname}`, "DTSTAMP:" + stamp(Date.now()),
    "DTSTART:" + stamp(start), "DTEND:" + stamp(start + 10 * 60_000), "SUMMARY:" + label,
    "URL:" + url.href, "DESCRIPTION:" + url.href, "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0S",
    "DESCRIPTION:" + label, "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""]
    .map(line => line.replace(/([\x20-\x7e]{72})(?=.)/g, "$1\r\n ")).join("\r\n");
}

export function saveRetestEvent(dueAt: number, path: string, en = false) {
  const calendar = retestEvent(window.location.origin, dueAt, path, en);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
  link.download = "xueye-retest.ics";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function requestedRetest() {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("retestAt");
}

export function normalizeLearnerKey(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^lk_[0-9a-f]{16,48}$/.test(trimmed) ? trimmed : null;
}

export function workbenchUrl(endpoint: "ledger" | "blind-variant" | "studio") {
  const path = `/api/opening/practice/workbench/${endpoint}`;
  const search = typeof window !== "undefined" ? window.location.search : "";
  const key = normalizeLearnerKey(new URLSearchParams(search).get("resume"));
  return key ? `${path}?resume=${key}` : path;
}

export type DueBlindSlot = Readonly<{
  family: VariantFamily;
  problemId: string;
  dueAt: number;
}>;

const KNOWN_FAMILIES: ReadonlySet<string> = new Set<VariantFamily>([
  "lhopital",
  "substitution",
  "improper",
  "page_bits",
  "list_unlink",
  "pv",
]);

export function retestDiscipline(family: VariantFamily) {
  return family === "page_bits" || family === "list_unlink" || family === "pv" ? "cs408" : "math1";
}

/** Today and practice must agree on which saved retests can actually open. */
export function dueBlindSlots(data: unknown, now = Date.now()): DueBlindSlot[] {
  if (!data || typeof data !== "object" || !("dueRetests" in data) || !Array.isArray(data.dueRetests)) return [];
  const slots: DueBlindSlot[] = [];
  for (const item of data.dueRetests) {
    if (typeof item?.problemId !== "string" || !Number.isFinite(item.dueAt) || item.dueAt > now) continue;
    const separator = item.problemId.indexOf(":");
    if (separator <= 0) continue;
    const family = item.problemId.slice(0, separator);
    const problemId = item.problemId.slice(separator + 1);
    if (KNOWN_FAMILIES.has(family) && problemId) slots.push({ family: family as VariantFamily, problemId, dueAt: item.dueAt });
  }
  return slots.sort((a, b) => a.dueAt - b.dueAt || a.family.localeCompare(b.family) || a.problemId.localeCompare(b.problemId));
}
