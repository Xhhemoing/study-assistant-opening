"""FFmpeg/ffprobe helpers for opening media (argv only; no shell interpolation)."""

from __future__ import annotations

import json
import math
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

VIDEO_MAX_BYTES = 512 * 1024 * 1024
VIDEO_MAX_DURATION_MS = 120 * 60 * 1000
MAX_FRAMES_PER_MINUTE = 2
MAX_FRAMES_PER_FILE = 120

_BLOCKED_PREFIXES = (
    "http://",
    "https://",
    "ftp://",
    "rtmp://",
    "rtsp://",
    "mms://",
    "tcp://",
    "udp://",
    "concat:",
    "subfile:",
    "data:",
)


class MediaConfigurationError(RuntimeError):
    code = "CONFIGURATION"


class MediaValidationError(ValueError):
    code = "MEDIA_VALIDATION"


@dataclass(frozen=True)
class MediaProbe:
    duration_ms: int
    size_bytes: int
    format_name: str
    has_audio: bool
    has_video: bool
    width: int | None
    height: int | None


def _reject_network_path(media_path: str | Path) -> Path:
    text = str(media_path).strip()
    lower = text.lower()
    if any(lower.startswith(prefix) for prefix in _BLOCKED_PREFIXES) or lower.startswith("//"):
        raise MediaValidationError("network or remote media protocols are not allowed")
    path = Path(text)
    if not path.is_absolute():
        # Still allow relative local paths inside the worker temp dir; ban URL-looking forms.
        if "://" in text:
            raise MediaValidationError("network or remote media protocols are not allowed")
    return path


def _require_binary(name: str) -> str:
    found = shutil.which(name)
    if not found:
        raise MediaConfigurationError(
            f"{name} is not installed or not on PATH; install FFmpeg to process opening media"
        )
    return found


def build_ffprobe_argv(media_path: str | Path) -> list[str]:
    path = _reject_network_path(media_path)
    return [
        "-v",
        "error",
        "-show_entries",
        "format=duration,size,format_name:format_tags=DURATION,duration:stream=codec_type,duration,width,height:stream_tags=DURATION,duration",
        "-of",
        "json",
        str(path),
    ]


def build_duration_probe_argv(
    media_path: str | Path,
    *,
    max_duration_ms: int = VIDEO_MAX_DURATION_MS,
) -> list[str]:
    path = _reject_network_path(media_path)
    bounded_ms = max_duration_ms if max_duration_ms > 0 else VIDEO_MAX_DURATION_MS
    limit_sec = (bounded_ms + 1000) / 1000.0
    return [
        "-hide_banner",
        "-nostdin",
        "-v",
        "error",
        "-progress",
        "pipe:1",
        "-i",
        str(path),
        "-map",
        "0:v?",
        "-map",
        "0:a?",
        "-t",
        f"{limit_sec:.3f}",
        "-f",
        "null",
        "-",
    ]


def build_extract_audio_argv(media_path: str | Path, output_wav: str | Path) -> list[str]:
    path = _reject_network_path(media_path)
    out = Path(output_wav)
    return [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i",
        str(path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        str(out),
    ]


def max_frames_for_duration(duration_ms: int) -> int:
    # Match TS: ceil((durationMs / 60_000) * 2), capped at 120/file.
    by_rate = max(0, math.ceil((duration_ms / 60_000) * MAX_FRAMES_PER_MINUTE))
    return min(MAX_FRAMES_PER_FILE, by_rate)


_CLOCK_DURATION_RE = re.compile(r"^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$")
_STDERR_TIME_RE = re.compile(r"\btime=(\d+:[0-5]?\d:[0-5]?\d(?:\.\d+)?)")


def _is_webm_or_matroska(format_name: str) -> bool:
    names = [part.strip().lower() for part in format_name.split(",")]
    joined = format_name.lower()
    return "webm" in names or "webm" in joined or "matroska" in names


def _parse_duration_seconds(raw: object) -> float | None:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if math.isfinite(val) and val >= 0 else None
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text or text.upper() == "N/A":
        return None
    try:
        val = float(text)
    except ValueError:
        return None
    return val if math.isfinite(val) and val >= 0 else None


def _parse_clock_duration_seconds(raw: str) -> float | None:
    match = _CLOCK_DURATION_RE.match(raw.strip())
    if not match:
        return None
    hours, minutes, seconds = int(match.group(1)), int(match.group(2)), float(match.group(3))
    total = hours * 3600 + minutes * 60 + seconds
    return total if math.isfinite(total) and total >= 0 else None


def _tag_duration_seconds(tags: object) -> float | None:
    if not isinstance(tags, dict):
        return None
    for key, value in tags.items():
        if not isinstance(key, str) or key.lower() != "duration" or not isinstance(value, str):
            continue
        numeric = _parse_duration_seconds(value)
        if numeric is not None and numeric > 0:
            return numeric
        clock = _parse_clock_duration_seconds(value)
        if clock is not None and clock > 0:
            return clock
    return None


def parse_ffmpeg_duration_ms(stdout: str, stderr: str = "") -> int | None:
    """Parse decoded duration (ms) from ffmpeg `-progress pipe:1` stdout or stderr stats."""
    last_us: int | None = None
    last_out_time_sec: float | None = None
    for raw_line in stdout.splitlines():
        line = raw_line.strip()
        if line.startswith("out_time_us="):
            val = line[len("out_time_us=") :].strip()
            if val.isdigit():
                last_us = int(val)
        elif line.startswith("out_time="):
            sec = _parse_clock_duration_seconds(line[len("out_time=") :])
            if sec is not None:
                last_out_time_sec = sec
    if last_us is not None:
        return int(round(last_us / 1000))
    if last_out_time_sec is not None:
        return int(round(last_out_time_sec * 1000))

    last_stderr_sec: float | None = None
    for match in _STDERR_TIME_RE.finditer(stderr):
        sec = _parse_clock_duration_seconds(match.group(1))
        if sec is not None:
            last_stderr_sec = sec
    return int(round(last_stderr_sec * 1000)) if last_stderr_sec is not None else None


def probe_duration_with_ffmpeg(
    media_path: str | Path,
    *,
    max_duration_ms: int = VIDEO_MAX_DURATION_MS,
    timeout: float = 60,
) -> int:
    """Bounded ffmpeg decode to measure actual duration for duration-less WebM/Matroska."""
    binary = _require_binary("ffmpeg")
    argv = build_duration_probe_argv(media_path, max_duration_ms=max_duration_ms)
    try:
        completed = subprocess.run(
            [binary, *argv],
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
            shell=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaValidationError("ffmpeg duration probe timed out") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or "")[-200:]
        raise MediaValidationError(f"ffmpeg duration probe failed: {detail}")
    duration_ms = parse_ffmpeg_duration_ms(completed.stdout or "", completed.stderr or "")
    if duration_ms is None or duration_ms <= 0:
        raise MediaValidationError("media duration is missing or invalid")
    return duration_ms


def _parse_ffprobe_metadata(stdout: str) -> tuple[int | None, int | None, int, str, bool, bool, int | None, int | None]:
    try:
        payload = json.loads(stdout)
    except json.JSONDecodeError as exc:
        raise MediaValidationError("ffprobe returned invalid JSON") from exc
    fmt = payload.get("format") or {}
    format_name = fmt.get("format_name")
    if not isinstance(format_name, str) or not format_name:
        raise MediaValidationError("media container format is missing")
    try:
        size_bytes = int(fmt.get("size"))
    except (TypeError, ValueError) as exc:
        raise MediaValidationError("media duration or size is missing or invalid") from exc
    if size_bytes < 0:
        raise MediaValidationError("media duration or size is missing or invalid")

    streams = payload.get("streams") or []
    valid_streams = [s for s in streams if isinstance(s, dict)]
    has_audio = any(s.get("codec_type") == "audio" for s in valid_streams)
    video = next((s for s in valid_streams if s.get("codec_type") == "video"), None)
    width = height = None
    if video is not None:
        w, h = video.get("width"), video.get("height")
        width = int(w) if isinstance(w, int) else None
        height = int(h) if isinstance(h, int) else None

    webm_like = _is_webm_or_matroska(format_name)
    fmt_duration_sec = _parse_duration_seconds(fmt.get("duration"))
    duration_ms: int | None = None
    known_max_duration_ms: int | None = None
    if not webm_like:
        if fmt_duration_sec is not None:
            duration_ms = int(round(fmt_duration_sec * 1000))
            known_max_duration_ms = duration_ms
    else:
        fmt_tag_sec = _tag_duration_seconds(fmt.get("tags"))
        relevant_streams = [s for s in valid_streams if s.get("codec_type") in ("audio", "video")]
        max_sec = fmt_duration_sec if (fmt_duration_sec is not None and fmt_duration_sec > 0) else 0.0
        if fmt_tag_sec is not None and fmt_tag_sec > max_sec:
            max_sec = fmt_tag_sec
        all_relevant_have_duration = len(relevant_streams) > 0
        for stream in relevant_streams:
            stream_sec = _parse_duration_seconds(stream.get("duration"))
            stream_tag_sec = _tag_duration_seconds(stream.get("tags"))
            best_sec: float | None = None
            if stream_sec is not None and stream_sec > 0:
                best_sec = stream_tag_sec if (stream_tag_sec is not None and stream_tag_sec > stream_sec) else stream_sec
            elif stream_tag_sec is not None and stream_tag_sec > 0:
                best_sec = stream_tag_sec
            if best_sec is not None and best_sec > 0:
                if best_sec > max_sec:
                    max_sec = best_sec
            else:
                all_relevant_have_duration = False
        if max_sec > 0:
            known_max_duration_ms = int(round(max_sec * 1000))
            if all_relevant_have_duration:
                duration_ms = known_max_duration_ms

    return duration_ms, known_max_duration_ms, size_bytes, format_name, has_audio, video is not None, width, height


def run_ffprobe(
    media_path: str | Path,
    *,
    timeout: float = 60,
    max_duration_ms: int = VIDEO_MAX_DURATION_MS,
) -> MediaProbe:
    binary = _require_binary("ffprobe")
    argv = build_ffprobe_argv(media_path)
    try:
        completed = subprocess.run(
            [binary, *argv],
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
            shell=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaValidationError("ffprobe timed out") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or "")[-200:]
        raise MediaValidationError(f"ffprobe failed: {detail}")
    duration_ms, known_max_duration_ms, size_bytes, format_name, has_audio, has_video, width, height = (
        _parse_ffprobe_metadata(completed.stdout)
    )
    if duration_ms is None:
        if not _is_webm_or_matroska(format_name):
            raise MediaValidationError("media duration or size is missing or invalid")
        decoded_ms = probe_duration_with_ffmpeg(
            media_path,
            max_duration_ms=max_duration_ms,
            timeout=timeout,
        )
        duration_ms = max(known_max_duration_ms or 0, decoded_ms)
    return MediaProbe(
        duration_ms=duration_ms,
        size_bytes=size_bytes,
        format_name=format_name,
        has_audio=has_audio,
        has_video=has_video,
        width=width,
        height=height,
    )


def parse_ffprobe_output(stdout: str) -> MediaProbe:
    duration_ms, _known_max_duration_ms, size_bytes, format_name, has_audio, has_video, width, height = (
        _parse_ffprobe_metadata(stdout)
    )
    if duration_ms is None:
        raise MediaValidationError("media duration or size is missing or invalid")
    return MediaProbe(
        duration_ms=duration_ms,
        size_bytes=size_bytes,
        format_name=format_name,
        has_audio=has_audio,
        has_video=has_video,
        width=width,
        height=height,
    )


def assert_within_limits(probe: MediaProbe, *, max_bytes: int, max_duration_ms: int) -> None:
    if probe.size_bytes > max_bytes:
        raise MediaValidationError(
            f"media exceeds size limit: {probe.size_bytes} bytes > {max_bytes} bytes"
        )
    if probe.duration_ms > max_duration_ms:
        raise MediaValidationError(
            f"media exceeds duration limit: {probe.duration_ms} ms > {max_duration_ms} ms"
        )


def validate_local_media(
    media_path: str | Path,
    *,
    mime: str,
    max_bytes: int = VIDEO_MAX_BYTES,
    max_duration_ms: int = VIDEO_MAX_DURATION_MS,
) -> MediaProbe:
    path = _reject_network_path(media_path)
    if not path.is_file():
        raise MediaValidationError("media file is missing or unreadable")
    size_bytes = path.stat().st_size
    if size_bytes > max_bytes:
        raise MediaValidationError(f"media exceeds size limit: {size_bytes} bytes > {max_bytes} bytes")
    probe = run_ffprobe(path, max_duration_ms=max_duration_ms)
    merged = MediaProbe(
        duration_ms=probe.duration_ms,
        size_bytes=max(probe.size_bytes, size_bytes),
        format_name=probe.format_name,
        has_audio=probe.has_audio,
        has_video=probe.has_video,
        width=probe.width,
        height=probe.height,
    )
    joined = merged.format_name.lower()
    if mime == "video/mp4":
        if "mp4" not in joined:
            raise MediaValidationError(f"container {merged.format_name} does not match video/mp4")
        if not merged.has_video:
            raise MediaValidationError("video/mp4 requires a video track")
    elif mime == "video/webm":
        if "webm" not in joined and "matroska" not in joined:
            raise MediaValidationError(f"container {merged.format_name} does not match video/webm")
        if not merged.has_video:
            raise MediaValidationError("video/webm requires a video track")
    elif mime.startswith("audio/"):
        if not merged.has_audio:
            raise MediaValidationError("audio source requires an audio track")
        if mime == "audio/webm" and not _is_webm_or_matroska(merged.format_name):
            raise MediaValidationError(f"container {merged.format_name} does not match audio/webm")
    else:
        raise MediaValidationError(f"unsupported media MIME: {mime}")
    assert_within_limits(merged, max_bytes=max_bytes, max_duration_ms=max_duration_ms)
    return merged


def extract_audio_wav(media_path: str | Path, output_wav: str | Path, *, timeout: float = 300) -> Path:
    """Extract mono 16 kHz wav via ffmpeg argv. Does not load the whole media into memory."""
    binary = _require_binary("ffmpeg")
    out = Path(output_wav)
    out.parent.mkdir(parents=True, exist_ok=True)
    argv = build_extract_audio_argv(media_path, out)
    completed = subprocess.run([binary, *argv], check=False, capture_output=True, text=True, timeout=timeout, shell=False)
    if completed.returncode != 0:
        raise MediaValidationError(f"ffmpeg audio extract failed: {(completed.stderr or '')[-200:]}")
    return out


def extract_scene_keyframes(
    media_path: str | Path,
    output_dir: str | Path,
    *,
    duration_ms: int,
    scene_threshold: float = 0.4,
    timeout: float = 300,
) -> list[dict]:
    """
    Extract scene-change keyframes capped at 2/min and 120/file.
    Returns [{path, timestamp_ms}] with original media timestamps when showinfo is available.
    Visual coverage is limited when the cap truncates further scenes.
    """
    binary = _require_binary("ffmpeg")
    path = _reject_network_path(media_path)
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cap = max_frames_for_duration(duration_ms)
    if cap < 1:
        return []
    pattern = str(out_dir / "frame-%04d.png")
    # Filtergraph commas must be escaped for ffmpeg's filter parser (argv, not shell).
    vf = f"select='gt(scene\\,{scene_threshold})',showinfo"
    argv = [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i",
        str(path),
        "-vf",
        vf,
        "-vsync",
        "vfr",
        "-frames:v",
        str(cap),
        pattern,
    ]
    completed = subprocess.run([binary, *argv], check=False, capture_output=True, text=True, timeout=timeout, shell=False)
    if completed.returncode != 0:
        raise MediaValidationError(f"ffmpeg keyframe extract failed: {(completed.stderr or '')[-200:]}")
    frames = sorted(out_dir.glob("frame-*.png"))
    # Timestamps: prefer showinfo pts_time from stderr; fall back to even spacing.
    times: list[float] = []
    for line in (completed.stderr or "").splitlines():
        if "pts_time:" in line:
            try:
                part = line.split("pts_time:")[1].split(" ")[0]
                times.append(float(part))
            except (IndexError, ValueError):
                continue
    results: list[dict] = []
    for index, frame in enumerate(frames):
        if index < len(times):
            ts_ms = int(round(times[index] * 1000))
        else:
            ts_ms = int(round((index / max(len(frames), 1)) * duration_ms))
        results.append({"path": str(frame), "timestamp_ms": ts_ms})
    return results
