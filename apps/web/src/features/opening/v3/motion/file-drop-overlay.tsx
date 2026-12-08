"use client";
import { Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * 全窗拖放提示浮层（Memoh FileDropOverlay 的工程细节）：
 * 1. Portal 到 `document.body`：不会被祖先的 `overflow-hidden` / `transform` 裁断，也不会在暗色下露出色缝；
 * 2. `pointer-events-none` 贯穿全程：浮层只做提示，绝不接管 dragenter/dragover 之外的指针；
 * 3. 进出场零渐变（硬切）：拖着文件在内部元素间移动时渐变会显得迟钝，跨区淡出还会叠出双层暗闪；
 *    闪烁治理交给调用方的 `dragDepth` 计数，而不是过渡。
 * 只在客户端挂载后才渲染，服务端与首帧都不输出占位节点。
 */
export function FileDropOverlay({ open, label = "松开即可添加学习资料", hint = "PDF、图片、音频、视频与文本", variant = "full" }: {
  open: boolean;
  label?: string;
  hint?: string;
  /** full：整块投放区用全窗磨砂；compact：小型输入框只用底部提示胶囊，不遮挡正在输入的对话流。 */
  variant?: "full" | "compact";
}) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(document.body); }, []);
  if (!open || !host) return null;
  const icon = <span className="inline-grid size-8 shrink-0 place-items-center rounded-full bg-accent text-on-accent" aria-hidden="true"><Upload size={16} /></span>;
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[70]" data-file-drop-overlay={variant}>
      {variant === "compact" ? (
        <div className="absolute inset-x-3 bottom-4 flex justify-center">
          <p className="flex max-w-full items-center gap-2.5 rounded-pill border border-accent/35 bg-surface px-3 py-2 text-xs font-medium text-text shadow-overlay">
            {icon}
            <span className="min-w-0 truncate">{label}</span>
          </p>
        </div>
      ) : (
        <div className="grid h-full place-items-center bg-bg/55 px-6 backdrop-blur-[2px]">
          <div className="flex max-w-sm flex-col items-center gap-3 rounded-panel border-2 border-dashed border-accent/45 bg-surface/90 px-8 py-7 text-center shadow-overlay">
            {icon}
            <p className="text-sm font-medium text-text">{label}</p>
            <p className="text-xs leading-5 text-text-2">{hint}</p>
          </div>
        </div>
      )}
    </div>,
    host,
  );
}
