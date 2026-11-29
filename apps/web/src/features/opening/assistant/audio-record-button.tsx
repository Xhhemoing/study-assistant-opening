"use client";

import { useEffect } from "react";
import { Mic, Square } from "lucide-react";
import { ui } from "../design/ui";
import { formatRecordingDuration, useWebAudioRecorder } from "./use-web-audio-recorder";

export type AudioRecordButtonProps = {
  onRecorded: (file: File) => void;
  disabled?: boolean;
  maxDurationSeconds?: number;
  onRecordingStateChange?: (active: boolean) => void;
};

export function AudioRecordButton({
  onRecorded,
  disabled = false,
  maxDurationSeconds,
  onRecordingStateChange,
}: AudioRecordButtonProps) {
  const {
    state,
    elapsedSeconds,
    maxDurationSeconds: maxSeconds,
    error,
    start,
    stop,
    cancel,
  } = useWebAudioRecorder({ maxDurationSeconds, onRecorded });

  const isRecording = state === "recording";
  const isActive = state !== "idle";

  useEffect(() => {
    onRecordingStateChange?.(isActive);
  }, [isActive, onRecordingStateChange]);

  useEffect(() => () => onRecordingStateChange?.(false), [onRecordingStateChange]);

  const elapsedLabel = formatRecordingDuration(elapsedSeconds);
  const maxLabel = formatRecordingDuration(maxSeconds);

  const ariaLabel =
    state === "recording"
      ? "停止录音并上传"
      : state === "requesting"
        ? "正在请求麦克风权限"
        : state === "stopping"
          ? "正在保存录音"
          : "开始录音";

  const buttonText =
    state === "recording"
      ? "停止并上传"
      : state === "requesting"
        ? "请求麦克风…"
        : state === "stopping"
          ? "保存录音…"
          : "开始录音";

  const buttonDisabled =
    (disabled && state === "idle") || state === "requesting" || state === "stopping";

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={isRecording ? ui.danger : ui.secondary}
          aria-label={ariaLabel}
          aria-pressed={isRecording}
          disabled={buttonDisabled}
          onClick={() => {
            if (isRecording) stop();
            else if (state === "idle") void start();
          }}
        >
          {isRecording ? (
            <Square size={14} aria-hidden="true" />
          ) : (
            <Mic size={14} aria-hidden="true" />
          )}
          {buttonText}
        </button>

        {isRecording ? (
          <span
            role="timer"
            aria-label={`已录音 ${elapsedLabel}`}
            className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface-2 px-2.5 py-1 text-xs font-medium tabular-nums text-text"
          >
            <span
              className="size-2 animate-pulse rounded-full bg-danger motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>{elapsedLabel}</span>
            <span className="text-text-3">/ {maxLabel}</span>
          </span>
        ) : null}

        {state === "recording" || state === "requesting" ? (
          <button
            type="button"
            className={ui.quiet}
            aria-label="取消录音"
            onClick={cancel}
          >
            取消录音
          </button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" aria-live="polite" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
