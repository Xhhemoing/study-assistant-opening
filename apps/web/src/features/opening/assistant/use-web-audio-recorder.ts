"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeUploadMime } from "../inbox/upload-state";

export type RecorderState = "idle" | "requesting" | "recording" | "stopping";

export type CanonicalAudioRecorderMime = "audio/webm" | "audio/mp4";

export type RecorderFormat = {
  readonly recorderMimeType: string;
  readonly canonicalMime: CanonicalAudioRecorderMime;
  readonly extension: "webm" | "m4a";
};

export const DEFAULT_MAX_RECORDING_SECONDS = 5 * 60;

export const RECORDER_MIME_CANDIDATES: readonly RecorderFormat[] = [
  { recorderMimeType: "audio/webm;codecs=opus", canonicalMime: "audio/webm", extension: "webm" },
  { recorderMimeType: "audio/webm", canonicalMime: "audio/webm", extension: "webm" },
  { recorderMimeType: "audio/mp4;codecs=mp4a.40.2", canonicalMime: "audio/mp4", extension: "m4a" },
  { recorderMimeType: "audio/mp4", canonicalMime: "audio/mp4", extension: "m4a" },
];

const ERROR_UNSUPPORTED = "当前浏览器不支持网页录音，请改用上传音频文件。";
const ERROR_INSECURE_CONTEXT = "当前为非加密连接，浏览器限制直接调用麦克风，请改用上传本地录音或文字输入。";
const ERROR_PERMISSION_DENIED = "未获得麦克风权限，请在浏览器设置中允许访问麦克风后重试。";
const ERROR_NO_MICROPHONE = "未检测到可用的麦克风设备，请连接麦克风后重试。";
const ERROR_DEVICE_BUSY = "麦克风正被其他应用占用或无法启动，请稍后重试。";
const ERROR_EMPTY_RECORDING = "未录到有效声音，请检查麦克风后重试。";
const ERROR_RECORDING_FAILED = "录音失败，请检查麦克风后重试。";

function supportedFormats(
  recorderCtor: Pick<typeof MediaRecorder, "isTypeSupported"> | null | undefined =
    typeof MediaRecorder !== "undefined" ? MediaRecorder : undefined,
): RecorderFormat[] {
  if (!recorderCtor || typeof recorderCtor.isTypeSupported !== "function") return [];
  return RECORDER_MIME_CANDIDATES.filter(candidate => {
    try {
      return recorderCtor.isTypeSupported(candidate.recorderMimeType);
    } catch {
      return false;
    }
  });
}

export function selectRecorderFormat(recorderCtor?: Pick<typeof MediaRecorder, "isTypeSupported"> | null) {
  return supportedFormats(recorderCtor)[0] ?? null;
}

function createRecorder(stream: MediaStream, formats: RecorderFormat[]) {
  for (const format of formats) {
    try {
      return { recorder: new MediaRecorder(stream, { mimeType: format.recorderMimeType }), format };
    } catch (error) {
      // A browser can report support before checking the actual input stream.
      if (!(error instanceof DOMException && error.name === "NotSupportedError")) throw error;
    }
  }
  throw new DOMException("No compatible audio encoder", "NotSupportedError");
}

export function isWebAudioRecordingSupported(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") {
    return false;
  }
  if (typeof MediaRecorder === "undefined") return false;
  return selectRecorderFormat(MediaRecorder) !== null;
}

export function canonicalizeRecorderFormat(
  reportedMimeType: string | undefined,
  fallback: RecorderFormat,
): Pick<RecorderFormat, "canonicalMime" | "extension"> {
  const normalized = reportedMimeType ? normalizeUploadMime(reportedMimeType) : "";
  if (normalized === "audio/webm") return { canonicalMime: "audio/webm", extension: "webm" };
  if (normalized === "audio/mp4") return { canonicalMime: "audio/mp4", extension: "m4a" };
  return { canonicalMime: fallback.canonicalMime, extension: fallback.extension };
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function recorderErrorMessage(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  if (name === "NotSupportedError") return ERROR_UNSUPPORTED;
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return ERROR_PERMISSION_DENIED;
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return ERROR_NO_MICROPHONE;
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return ERROR_DEVICE_BUSY;
  }
  return ERROR_RECORDING_FAILED;
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Continue stopping remaining tracks so microphone access is never leaked.
    }
  }
}

export type UseWebAudioRecorderOptions = {
  maxDurationSeconds?: number;
  onRecorded?: (file: File) => void;
  onRecordingStateChange?: (active: boolean) => void;
};

export type UseWebAudioRecorderResult = {
  state: RecorderState;
  elapsedSeconds: number;
  maxDurationSeconds: number;
  error: string | null;
  supported: boolean;
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
  clearError: () => void;
};

export function useWebAudioRecorder(options: UseWebAudioRecorderOptions = {}): UseWebAudioRecorderResult {
  const maxDurationSeconds =
    options.maxDurationSeconds && Number.isFinite(options.maxDurationSeconds) && options.maxDurationSeconds > 0
      ? Math.floor(options.maxDurationSeconds)
      : DEFAULT_MAX_RECORDING_SECONDS;

  const [state, setState] = useState<RecorderState>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);

  const mountedRef = useRef(true);
  const stateRef = useRef<RecorderState>("idle");
  const sessionIdRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const tickTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRecordedRef = useRef(options.onRecorded);
  const onRecordingStateChangeRef = useRef(options.onRecordingStateChange);

  useEffect(() => {
    onRecordedRef.current = options.onRecorded;
  }, [options.onRecorded]);

  useEffect(() => {
    onRecordingStateChangeRef.current = options.onRecordingStateChange;
  }, [options.onRecordingStateChange]);

  useEffect(() => {
    setSupported(isWebAudioRecordingSupported());
  }, []);

  const updateState = useCallback((next: RecorderState) => {
    stateRef.current = next;
    if (mountedRef.current) setState(next);
    onRecordingStateChangeRef.current?.(next !== "idle");
  }, []);

  const clearTimers = useCallback(() => {
    if (tickTimerRef.current !== null) {
      clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
    if (maxTimerRef.current !== null) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
  }, []);

  const releaseMedia = useCallback(() => {
    clearTimers();
    const stream = streamRef.current;
    streamRef.current = null;
    recorderRef.current = null;
    stopStreamTracks(stream);
  }, [clearTimers]);

  const stop = useCallback(() => {
    if (stateRef.current !== "recording") return;
    const recorder = recorderRef.current;
    clearTimers();
    if (!recorder || recorder.state === "inactive") {
      releaseMedia();
      chunksRef.current = [];
      updateState("idle");
      if (mountedRef.current) setElapsedSeconds(0);
      return;
    }
    updateState("stopping");
    try {
      recorder.stop();
    } catch {
      sessionIdRef.current += 1;
      releaseMedia();
      chunksRef.current = [];
      updateState("idle");
      if (mountedRef.current) {
        setElapsedSeconds(0);
        setError(ERROR_RECORDING_FAILED);
      }
    }
  }, [clearTimers, releaseMedia, updateState]);

  const cancel = useCallback(() => {
    if (stateRef.current === "idle") return;
    sessionIdRef.current += 1;
    clearTimers();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    chunksRef.current = [];
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors while tearing down a cancelled session.
      }
    }
    releaseMedia();
    updateState("idle");
    if (mountedRef.current) {
      setElapsedSeconds(0);
      setError(null);
    }
  }, [clearTimers, releaseMedia, updateState]);

  const clearError = useCallback(() => {
    if (mountedRef.current) setError(null);
  }, []);

  const start = useCallback(async () => {
    if (stateRef.current !== "idle") return;
    if (typeof window !== "undefined" && window.isSecureContext === false) {
      if (mountedRef.current) {
        setError(ERROR_INSECURE_CONTEXT);
      }
      return;
    }
    const formats = supportedFormats();
    if (!formats.length || typeof navigator.mediaDevices?.getUserMedia !== "function") {
      if (mountedRef.current) {
        setSupported(false);
        setError(ERROR_UNSUPPORTED);
      }
      return;
    }

    const sessionId = ++sessionIdRef.current;
    chunksRef.current = [];
    if (mountedRef.current) {
      setError(null);
      setElapsedSeconds(0);
    }
    updateState("requesting");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (reason) {
      if (!mountedRef.current || sessionIdRef.current !== sessionId) return;
      updateState("idle");
      setError(recorderErrorMessage(reason));
      return;
    }

    if (!mountedRef.current || sessionIdRef.current !== sessionId) {
      stopStreamTracks(stream);
      return;
    }

    streamRef.current = stream;

    let recorder: MediaRecorder;
    let format: RecorderFormat;
    try {
      ({ recorder, format } = createRecorder(stream, formats));
    } catch (reason) {
      releaseMedia();
      if (!mountedRef.current || sessionIdRef.current !== sessionId) return;
      updateState("idle");
      setError(recorderErrorMessage(reason));
      return;
    }

    recorderRef.current = recorder;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (sessionIdRef.current !== sessionId) return;
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      if (sessionIdRef.current !== sessionId) return;
      sessionIdRef.current += 1;
      chunksRef.current = [];
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Cleanup only; stream tracks are stopped immediately below.
        }
      }
      releaseMedia();
      updateState("idle");
      if (mountedRef.current) {
        setElapsedSeconds(0);
        setError(ERROR_RECORDING_FAILED);
      }
    };

    recorder.onstop = () => {
      if (sessionIdRef.current !== sessionId) {
        stopStreamTracks(stream);
        return;
      }
      const chunks = chunksRef.current;
      chunksRef.current = [];
      const resolved = canonicalizeRecorderFormat(recorder.mimeType, format);
      releaseMedia();
      const blob = new Blob(chunks, { type: resolved.canonicalMime });
      if (blob.size > 0) {
        const file = new File([blob], `recording-${Date.now()}.${resolved.extension}`, {
          type: resolved.canonicalMime,
        });
        onRecordedRef.current?.(file);
      } else if (mountedRef.current) {
        setError(ERROR_EMPTY_RECORDING);
      }
      updateState("idle");
      if (mountedRef.current) setElapsedSeconds(0);
    };

    try {
      // Emit chunks every 3s so long recordings never hold a single fragile buffer in memory.
      recorder.start(3000);
    } catch (reason) {
      sessionIdRef.current += 1;
      releaseMedia();
      if (!mountedRef.current) return;
      updateState("idle");
      setError(recorderErrorMessage(reason));
      return;
    }

    updateState("recording");
    const startedAt = Date.now();
    tickTimerRef.current = setInterval(() => {
      if (!mountedRef.current || sessionIdRef.current !== sessionId) return;
      const elapsed = Math.min(maxDurationSeconds, Math.floor((Date.now() - startedAt) / 1000));
      setElapsedSeconds(elapsed);
    }, 1000);
    maxTimerRef.current = setTimeout(() => {
      if (sessionIdRef.current !== sessionId) return;
      stop();
    }, maxDurationSeconds * 1000);
  }, [maxDurationSeconds, releaseMedia, stop, updateState]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      const recorder = recorderRef.current;
      if (stateRef.current === "recording" && recorder && recorder.state === "recording") {
        try {
          if (typeof recorder.requestData === "function") {
            recorder.requestData();
          }
        } catch {
          // Best-effort chunk flush before backgrounding.
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
      const currentState = stateRef.current;
      const recorder = recorderRef.current;
      if ((currentState === "recording" || currentState === "stopping") && recorder) {
        // Keep active or stopping sessions alive through unmount (e.g. inspector close)
        // so queued dataavailable + stop events still build the File, release mic tracks,
        // and hand off to the lifted upload controller without dropping recorded audio.
        stateRef.current = "stopping";
        if (currentState === "recording" && recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            sessionIdRef.current += 1;
            recorderRef.current = null;
            chunksRef.current = [];
            releaseMedia();
            onRecordingStateChangeRef.current?.(false);
          }
        }
        return;
      }
      sessionIdRef.current += 1;
      recorderRef.current = null;
      chunksRef.current = [];
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Best-effort cleanup on unmount.
        }
      }
      stopStreamTracks(streamRef.current);
      streamRef.current = null;
      onRecordingStateChangeRef.current?.(false);
    };
  }, [clearTimers, releaseMedia]);

  return {
    state,
    elapsedSeconds,
    maxDurationSeconds,
    error,
    supported,
    start,
    stop,
    cancel,
    clearError,
  };
}
