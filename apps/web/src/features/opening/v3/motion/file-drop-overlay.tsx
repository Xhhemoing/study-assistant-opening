"use client";

import { Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";

/** 仅识别携带真实文件的拖拽，忽略页面内文字、链接或 DOM 元素拖拽。 */
export function hasDraggedFiles(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false;
  const types = dataTransfer.types;
  if (types) {
    for (let index = 0; index < types.length; index += 1) {
      if (types[index] === "Files") return true;
    }
  }
  const items = dataTransfer.items;
  if (items) {
    for (let index = 0; index < items.length; index += 1) {
      if (items[index]?.kind === "file") return true;
    }
  }
  return false;
}

function hasDroppedFiles(dataTransfer: DataTransfer | null | undefined): boolean {
  return hasDraggedFiles(dataTransfer) || Boolean(dataTransfer?.files?.length);
}

function setDropEffect(dataTransfer: DataTransfer | null | undefined, effect: "copy" | "none") {
  if (!dataTransfer) return;
  try {
    dataTransfer.dropEffect = effect;
  } catch {
    // 合成事件或只读 DataTransfer 下忽略 dropEffect 赋值失败。
  }
}

export type UseFileDropZoneOptions = {
  disabled?: boolean;
  onDropFiles: (files: File[]) => void;
  /** 禁用/上传中仍发生文件松手时的可选提示回调（不会触发 onDropFiles）。 */
  onBlockedDrop?: () => void;
  /** 若内层拖放区已消费 drop（defaultPrevented），外层仅归零复位，不重复接管文件。 */
  ignoreDefaultPrevented?: boolean;
};

/**
 * 文件拖放区域状态机：
 * - 用嵌套深度计数避免指针穿过子元素时 dragenter/dragleave 闪烁；
 * - 仅响应携带 Files 的 dataTransfer，放行页面内文本/元素拖拽；
 * - drop / dragend / window blur / Escape 以及 disabled 切换时强制归零复位。
 */
export function useFileDropZone({
  disabled = false,
  onDropFiles,
  onBlockedDrop,
  ignoreDefaultPrevented = false,
}: UseFileDropZoneOptions) {
  const depthRef = useRef(0);
  const [draggingState, setDraggingState] = useState(false);
  const onDropFilesRef = useRef(onDropFiles);
  const onBlockedDropRef = useRef(onBlockedDrop);
  onDropFilesRef.current = onDropFiles;
  onBlockedDropRef.current = onBlockedDrop;

  const dragging = !disabled && draggingState;

  const reset = useCallback(() => {
    depthRef.current = 0;
    setDraggingState(false);
  }, []);

  useEffect(() => {
    if (disabled) reset();
  }, [disabled, reset]);

  useEffect(() => {
    if (!draggingState) return;
    const handleReset = () => reset();
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") reset();
    };
    window.addEventListener("dragend", handleReset);
    window.addEventListener("blur", handleReset);
    window.addEventListener("drop", handleReset);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("dragend", handleReset);
      window.removeEventListener("blur", handleReset);
      window.removeEventListener("drop", handleReset);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [draggingState, reset]);

  const onDragEnter = useCallback((event: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (disabled) {
      setDropEffect(event.dataTransfer, "none");
      return;
    }
    depthRef.current += 1;
    setDraggingState(true);
  }, [disabled]);

  const onDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (disabled) {
      setDropEffect(event.dataTransfer, "none");
      return;
    }
    setDropEffect(event.dataTransfer, "copy");
    if (depthRef.current <= 0) depthRef.current = 1;
    setDraggingState(true);
  }, [disabled]);

  const onDragLeave = useCallback(() => {
    if (depthRef.current <= 0) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) setDraggingState(false);
  }, []);

  const onDragEnd = useCallback(() => {
    reset();
  }, [reset]);

  const onDrop = useCallback((event: DragEvent<HTMLElement>) => {
    const alreadyHandled = Boolean(ignoreDefaultPrevented && event.defaultPrevented);
    const carriesFiles = hasDroppedFiles(event.dataTransfer);
    reset();
    if (alreadyHandled || !carriesFiles) return;
    event.preventDefault();
    if (disabled) {
      onBlockedDropRef.current?.();
      return;
    }
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    if (files.length) onDropFilesRef.current(files);
  }, [disabled, ignoreDefaultPrevented, reset]);

  return {
    dragging,
    reset,
    dropZoneProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDragEnd,
      onDrop,
    },
  };
}

export type FileDropOverlayProps = {
  active: boolean;
  title?: string;
  description?: string;
  compact?: boolean;
  className?: string;
};

/**
 * 全区域文件拖入毛玻璃提示浮层：
 * - pointer-events-none 与 aria-hidden 不抢占焦点或打断拖放事件流；
 * - 复用 v3 `.glass` 与降透回退 token，兼容 prefers-reduced-motion 与 prefers-reduced-transparency。
 */
export function FileDropOverlay({
  active,
  title = "松开文件，添加到资料",
  description,
  compact = false,
  className = "",
}: FileDropOverlayProps) {
  if (!active) return null;
  return (
    <div
      aria-hidden="true"
      data-file-drop-overlay="true"
      className={`pointer-events-none absolute inset-0 z-30 flex items-center justify-center motion-safe:animate-fade-in ${compact ? "p-0" : "p-3"} ${className}`}
    >
      <div
        className={`glass [--glass-bg:var(--glass-bg-strong)] flex h-full w-full items-center justify-center overflow-hidden shadow-float motion-safe:animate-pop ${
          compact ? "rounded-lg p-1" : "rounded-panel p-2"
        }`}
      >
        <div
          className={`flex h-full w-full items-center justify-center border-2 border-dashed border-accent bg-accent-soft/35 text-center text-accent reduced-transparency:bg-accent-soft ${
            compact
              ? "flex-row gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium"
              : "flex-col gap-2 rounded-tile px-5 py-6"
          }`}
        >
          <span
            className={`inline-flex shrink-0 items-center justify-center rounded-pill bg-surface/85 text-accent shadow-card reduced-transparency:bg-surface ${
              compact ? "size-5" : "size-11"
            }`}
          >
            <Upload className={compact ? "size-3.5" : "size-5"} aria-hidden="true" />
          </span>
          <span className={compact ? "truncate font-medium text-text" : "text-base font-medium text-text"}>
            {title}
          </span>
          {!compact && description ? (
            <span className="max-w-sm text-xs leading-5 text-text-2">{description}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
