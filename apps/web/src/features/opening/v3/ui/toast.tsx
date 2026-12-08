"use client";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { usePresence } from "../motion/use-presence";
import { CheckDrawIcon } from "../motion/check-draw-icon";
import { DotWave } from "../motion/feedback";

export type StatusToastTone = "default" | "success" | "busy";
type Notify = (text: string, tone?: StatusToastTone) => void;
const ToastContext = createContext<Notify>(() => undefined);

function inferToastTone(text: string, tone?: StatusToastTone): StatusToastTone {
  if (tone) return tone;
  if (text.startsWith("已")) return "success";
  return "default";
}

/**
 * 轻提示：顶部居中、弹簧进入、淡出；新消息替换旧消息；role=status。
 * 仓库已有 @aistudy/ui ToastProvider（底部、可关闭）用于需要操作的提示；这里只用于「已保存」类确认。
 */
export function StatusToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<{ id: number; text: string; tone: StatusToastTone } | null>(null);
  const seq = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const scheduleDismiss = useCallback((ms = 2400) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(null), ms);
  }, []);
  const notify = useCallback<Notify>((text, tone) => {
    const resolved = inferToastTone(text, tone);
    setMessage({ id: ++seq.current, text, tone: resolved });
    scheduleDismiss(resolved === "busy" ? 3600 : 2400);
  }, [scheduleDismiss]);
  const { mounted, state } = usePresence(Boolean(message), 140);
  const [last, setLast] = useState<{ text: string; tone: StatusToastTone }>({ text: "", tone: "default" });
  if (message && (message.text !== last.text || message.tone !== last.tone)) setLast({ text: message.text, tone: message.tone });
  const activeTone = message?.tone ?? last.tone;
  const activeText = message?.text ?? last.text;
  return (
    <ToastContext.Provider value={useMemo(() => notify, [notify])}>
      {children}
      {/* 常驻 live region（不加 role=status，空容器不应作为页面状态被查询/朗读），内容出现时由 aria-live 播报 */}
      <div aria-live="polite" aria-atomic="true" className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex justify-center px-4">
        {mounted && <p key={message?.id} data-state={state} data-toast-tone={activeTone}
          onMouseEnter={() => window.clearTimeout(timer.current)}
          onMouseLeave={() => { if (message) scheduleDismiss(1600); }}
          className="pointer-events-auto inline-flex items-center gap-2 rounded-pill glass px-4 py-2 text-meta font-medium text-text shadow-float data-[state=open]:motion-safe:animate-toast-in data-[state=closed]:motion-safe:animate-fade-out">
          {activeTone === "success" ? <CheckDrawIcon size={14} className="text-accent" /> : activeTone === "busy" ? <DotWave className="text-ai-2" /> : null}
          <span>{activeText}</span>
        </p>}
      </div>
    </ToastContext.Provider>
  );
}

export const useStatusToast = () => useContext(ToastContext);
