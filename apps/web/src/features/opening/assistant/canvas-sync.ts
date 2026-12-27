import { z } from "zod";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";
import { canvasLimit, remoteSheet, type CanvasSheet, type RemoteSheet } from "./canvas-schema";
import { blankSheet, openSheet } from "./canvas-storage";

export type CanvasView = {
  value: CanvasSheet; status: string; conflict?: RemoteSheet; retry?: boolean; canCreate?: boolean; canSync?: boolean;
};

export function connectCanvas(scope: string | null, show: (view: CanvasView) => void) {
  const local = openSheet(scope);
  const owner = getVerifiedSessionIdentity();
  const cloud = owner && z.string().uuid().safeParse(scope).success;
  let value = local.value;
  let conflict: RemoteSheet | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let stopped = false;
  let failedSave = false;
  function display(status: string, retry = false) {
    if (!stopped) show({ value, status, retry, conflict, canSync: Boolean(cloud), canCreate: !cloud && local.pending && current() });
  }
  function current() { return !failedSave && local.current(); }
  function store(next: CanvasSheet, base = local.revision, pending = true) {
    const error = local.save(next, base, pending);
    failedSave = error !== null;
    if (error) display(error);
    return !failedSave;
  }
  function schedule() {
    clearTimeout(timer);
    display("已存本机，等待同步");
    timer = setTimeout(sync, 550);
  }
  async function sync() {
    if (!cloud || !owner || busy || conflict || !current() || stopped) return;
    clearTimeout(timer);
    const sent = local.pending ? local.value : null;
    const body = sent ? JSON.stringify({ revision: local.revision, sheet: sent }) : undefined;
    if (body && new TextEncoder().encode(body).length > canvasLimit) {
      display("画布超过 2 MB，仅存本机");
      return;
    }
    busy = true;
    display(sent ? "已存本机，正在同步" : "正在读取云端画布");
    try {
      const response = await fetch("/api/opening/conversations/" + scope + "/canvas", {
        method: body ? "PUT" : "GET", body, cache: "no-store", signal: AbortSignal.timeout(15000),
        headers: { "content-type": "application/json", "x-opening-session-namespace": owner.id + ":" + owner.workspaceId },
      });
      if (!response.ok && !(sent && response.status === 409)) throw new Error();
      const remote = remoteSheet.parse(await response.json());
      if (stopped || !current()) return;
      if (remote.revision < local.revision) throw new Error();
      const same = (candidate: CanvasSheet) => remote.sheet?.topic === candidate.topic &&
        remote.sheet?.note === candidate.note && remote.sheet.count === candidate.count &&
        remote.sheet.strokes.length === candidate.strokes.length &&
        remote.sheet.strokes.every((path, i) => path === candidate.strokes[i]);
      // The pen may have moved again while the previous revision was in flight.
      if (local.pending && !same(value)) {
        if (sent && same(sent)) {
          if (store(value, remote.revision)) schedule();
        } else if (!sent && remote.revision === local.revision) {
          schedule();
        } else {
          conflict = remote;
          display("两端都有修改，请选择要保留的版本");
        }
        return;
      }
      if (remote.sheet && !same(value)) value = remote.sheet;
      if (remote.sheet && (local.pending || local.revision !== remote.revision) && !store(value, remote.revision, false)) return;
      display(remote.sheet ? "已同步到云端" : "编辑后自动同步到云端");
    } catch {
      if (current()) display(local.pending ? "已存本机，云端未更新" : "暂时无法读取云端画布", true);
    } finally {
      busy = false;
    }
  }
  function change(next: CanvasSheet) {
    value = next;
    if (!store(next)) return;
    if (conflict) display("两端都有修改，请选择要保留的版本");
    else if (cloud) schedule();
    else display("已保存到本机");
  }
  function resolve(useCloud: boolean) {
    if (!conflict || !current()) return;
    if (useCloud) value = conflict.sheet ?? blankSheet;
    const base = conflict.revision;
    conflict = undefined;
    if (!store(value, base, !useCloud)) return;
    if (useCloud) display("已采用云端版本");
    else void sync();
  }
  display(local.status);
  return {
    sync, change, resolve, current,
    flush() { if (local.pending) void sync(); },
    dispose() { stopped = true; clearTimeout(timer); },
  };
}
