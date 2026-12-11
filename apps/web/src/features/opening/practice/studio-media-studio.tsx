"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookmarkPlus,
  FastForward,
  Film,
  HelpCircle,
  MessageSquare,
  Mic,
  Pause,
  Pin,
  Play,
  Square,
  Star,
  Upload,
  X,
} from "lucide-react";
import type { StudioNoteAnchor } from "./studio-local-store";
import type { WorkbenchSubject } from "./workbench-contract";

type VideoCueLine = Readonly<{
  id: string;
  timeLabel: string;
  seconds: number;
  isFluff?: boolean;
  density: number;
  boardTitle: string;
  boardFormula: string;
  boardNote: string;
  transcript: string;
}>;

type VideoLesson = Readonly<{
  id: string;
  title: string;
  courseLabel: string;
  subject: WorkbenchSubject;
  problemId: string;
  moduleId: string;
  cues: readonly VideoCueLine[];
}>;

const VIDEO_LESSONS: readonly VideoLesson[] = [
  {
    id: "vid-math-limit",
    title: "0/0 型极限：因式分解、洛必达与根式共轭怎么选",
    courseLabel: "考研高数精讲 · 12 分钟浓缩板书",
    subject: "math_lf1",
    problemId: "lf1_3_2",
    moduleId: "mod-lf1-punctured",
    cues: [
      {
        id: "vc-1",
        timeLabel: "00:18",
        seconds: 18,
        isFluff: true,
        density: 22,
        boardTitle: "课前导引 · OpenStax §2.3 & §4.8 章节坐标",
        boardFormula: "OpenStax Calculus Vol.1 · §2.3 & §4.8",
        boardNote: "打开“跳过废话段”会自动略过本节导引，直达去心约分、洛必达红线与根式共轭三大核心板书。",
        transcript: "同学们好，对照 OpenStax Vol.1 §2.3 去心约分与 §4.8 洛必达红线，我们把极限最容易翻车的三个点一次讲透。",
      },
      {
        id: "vc-2",
        timeLabel: "01:40",
        seconds: 100,
        density: 92,
        boardTitle: "板书一 · 去心邻域约分与 2 秒回乘",
        boardFormula: "lim(x→3) (x² − x − 6)/(x − 3) = lim(x→3) (x − 3)(x + 2)/(x − 3) = 5",
        boardNote: "拆出 (x − 3)(x + 2) 后立刻口算 (−3)×(+2) = −6、−3 + 2 = −1 确认符号不反。",
        transcript: "第一步永远先代入 x = 3 验出 0/0，再拆分子。注意很多人把 x+2 顺手写成 x−2，拆完花两秒乘回去就能躲开 80% 符号失误。",
      },
      {
        id: "vc-3",
        timeLabel: "05:12",
        seconds: 312,
        density: 98,
        boardTitle: "板书二 · 洛必达法则的前置红线",
        boardFormula: "lim(x→0) (1 + 2x)/(2 + x) = 1/2   ≠   2/1（非 0/0 禁求导！）",
        boardNote: "分母代入 x = 0 得 2 ≠ 0，已经不是未定式，直接代入就结束。",
        transcript: "这道真题陷阱每年坑一大片人：看见分式就手快上下求导得出 2，根本忘了先检查是不是 0/0 型！",
      },
      {
        id: "vc-4",
        timeLabel: "08:55",
        seconds: 535,
        density: 90,
        boardTitle: "板书三 · 根式共轭上下守恒",
        boardFormula: "(√(2x+4) − 2)/x  =  2x / [x · (√(2x+4) + 2)]  →  2 / 4 = 1/2",
        boardNote: "分母必补共轭因子 (√(2x+4) + 2)，且分子平方差后保留系数 2。",
        transcript: "乘共轭只盯两件事：第一，分母一定要同乘共轭保平衡；第二，2x + 4 减 4 剩下的是 2x，千万别把系数 2 弄丢。",
      },
    ],
  },
  {
    id: "vid-408-tlb",
    title: "408 操作系统：快表 TLB、两级页表与 LRU 淘汰逐拍推演",
    courseLabel: "408 核心精讲 · 10 分钟浓缩板书",
    subject: "cs408_pages",
    problemId: "cs408_pages_v1",
    moduleId: "mod-408-tlb",
    cues: [
      {
        id: "v4-1",
        timeLabel: "00:15",
        seconds: 15,
        isFluff: true,
        density: 20,
        boardTitle: "考频说明 · OSTEP Ch.19 图 19.1/19.2 坐标",
        boardFormula: "OSTEP Ch.19 · Figure 19.1 控制流 & 19.2 70% 命中率",
        boardNote: "开启“跳过废话段”自动跳过本段导引，直达 TLB 控制流与 LRU 刷新板书。",
        transcript: "对照 OSTEP 第 19 章 Figure 19.1 硬件控制流与 Figure 19.2 跨 3 页 70% 命中率数组案例，大家把草稿纸拿出来跟着画快表轨迹。",
      },
      {
        id: "v4-2",
        timeLabel: "01:30",
        seconds: 90,
        density: 95,
        boardTitle: "板书一 · 快表初始为空时的首次访存",
        boardFormula: "VPN 3（页表已映射，TLB 初始为空） → 结果：walk + 回填 TLB",
        boardNote: "即使物理页已在内存，只要 TLB 里没有缓存，首次访存依然必须查页表。",
        transcript: "很多同学看到“页表已有映射”就选 hit，这是典型偷换概念：快表刚开机是空的，第一次一定走 walk 顺手装进快表。",
      },
      {
        id: "v4-3",
        timeLabel: "04:45",
        seconds: 285,
        density: 94,
        boardTitle: "板书二 · 命中刷新 LRU 顺序",
        boardFormula: "队列 [P1, P2] → 访问 P1(hit) → 新序 [P2, P1] → 满容淘汰 P2",
        boardNote: "LRU 看的是“最近一次被访问的时间”，不是“最早进入队列的时间”。",
        transcript: "二次命中 P1 之后，P1 立马变成最新鲜的，最老的是 P2。下一次来新页淘汰的一定是 P2，不是 P1！",
      },
      {
        id: "v4-4",
        timeLabel: "07:30",
        seconds: 450,
        density: 88,
        boardTitle: "板书三 · 缺页中断与回填闭环",
        boardFormula: "有效位 = 0 → page_fault → 调页改页表 → 填 TLB → 重执行",
        boardNote: "缺页中断不仅装入物理框，还会把新映射同步装进快表。",
        transcript: "遇到有效位为 0 直接触发 page_fault，操作系统调页后回填页表和快表，再重新执行那条访存指令。",
      },
    ],
  },
];

type LiveAudioTag = Readonly<{
  id: string;
  atSec: number;
  kind: "star" | "confused" | "note";
  humanCue: string;
  aiExpansion: string;
}>;

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export type StudioMediaStudioProps = {
  focusedCourse?: "math" | "cs408";
  onLaunchPractice: (subject: WorkbenchSubject, problemId: string) => void;
  onSendToAgent: (prompt: string) => void;
  onSaveNote: (cue: string, body: string, sourceLabel: string, anchor?: StudioNoteAnchor) => void;
  onPinDogear: (title: string, excerpt: string, moduleId: string) => void;
  onParkQuestion?: (text: string, contextLabel: string, anchor?: StudioNoteAnchor) => void;
  onActiveMediaChange?: (info: { title: string; timeLabel: string; transcript: string }) => void;
};

/**
 * V14 Real Video/Audio Course Studio + Live Class MediaRecorder + Timestamped Dual-Ink Notes.
 * Supports importing real local MP4/WebM/MP3/M4A files + real browser microphone recording (graceful fallback),
 * alongside curated sample lessons for zero-file trial.
 */
export function StudioMediaStudio({
  focusedCourse,
  onLaunchPractice,
  onSendToAgent,
  onSaveNote,
  onPinDogear,
  onParkQuestion,
  onActiveMediaChange,
}: StudioMediaStudioProps) {
  const [tab, setTab] = useState<"video" | "audio">("video");

  // Real local video/audio import state (with clean objectURL cleanup)
  const [localMedia, setLocalMedia] = useState<{
    name: string;
    url: string;
    isAudioOnly: boolean;
  } | null>(null);
  const [localMediaSec, setLocalMediaSec] = useState(0);
  const [videoNoteDraft, setVideoNoteDraft] = useState("");
  const localMediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (localMedia?.url) URL.revokeObjectURL(localMedia.url);
    };
  }, [localMedia]);

  function handlePickLocalMedia(file: File | undefined) {
    if (!file) return;
    if (localMedia?.url) URL.revokeObjectURL(localMedia.url);
    const url = URL.createObjectURL(file);
    setLocalMedia({
      name: file.name,
      url,
      isAudioOnly: file.type.startsWith("audio/"),
    });
    setLocalMediaSec(0);
    setPlaying(false);
  }

  // Video Board Studio state
  const [lessonId, setLessonId] = useState(
    focusedCourse === "cs408" ? "vid-408-tlb" : VIDEO_LESSONS[0]!.id,
  );

  useEffect(() => {
    if (!focusedCourse) return;
    setLessonId(focusedCourse === "cs408" ? "vid-408-tlb" : "vid-math-limit");
    setCueIdx(1);
    setPlaying(false);
  }, [focusedCourse]);
  const [cueIdx, setCueIdx] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1.5);
  const [skipFluff, setSkipFluff] = useState(true);

  const lesson = useMemo(
    () => VIDEO_LESSONS.find(l => l.id === lessonId) ?? VIDEO_LESSONS[0]!,
    [lessonId],
  );
  const activeCue = lesson.cues[cueIdx] ?? lesson.cues[0]!;

  useEffect(() => {
    if (!onActiveMediaChange) return;
    if (localMedia) {
      onActiveMediaChange({
        title: localMedia.name,
        timeLabel: formatClock(Math.floor(localMediaSec)),
        transcript: `本地网课 ${localMedia.name} · 当前播放至 ${formatClock(Math.floor(localMediaSec))}`,
      });
    } else {
      onActiveMediaChange({
        title: lesson.title,
        timeLabel: activeCue.timeLabel,
        transcript: activeCue.transcript,
      });
    }
  }, [localMedia, localMediaSec, lesson.title, activeCue.timeLabel, activeCue.transcript, onActiveMediaChange]);

  // Real Browser MediaRecorder for Classroom Audio (graceful fallback if mic unavailable/denied)
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const [micModeLabel, setMicModeLabel] = useState<string>("点击录制将请求麦克风权限（无麦环境自动退为时间标模式）");
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (recordedAudioUrl) URL.revokeObjectURL(recordedAudioUrl);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [recordedAudioUrl]);

  async function startRealOrTimerRecording() {
    setRecState("recording");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicModeLabel("当前环境无录音设备 · 已切换纯时间标双墨记录模式");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recChunksRef.current = [];
      rec.ondataavailable = e => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach(tr => tr.stop());
        if (recChunksRef.current.length > 0) {
          const blob = new Blob(recChunksRef.current, { type: rec.mimeType || "audio/webm" });
          const nextUrl = URL.createObjectURL(blob);
          setRecordedAudioUrl(prev => {
            if (prev) URL.revokeObjectURL(prev);
            return nextUrl;
          });
        }
      };
      recorderRef.current = rec;
      rec.start();
      setMicModeLabel("真实麦克风录制中 · 随时打重点/困惑时间标");
    } catch {
      setMicModeLabel("未授予麦克风权限 · 已无缝切为纯时间标双墨记录模式");
    }
  }

  function stopRealOrTimerRecording() {
    setRecState("merged");
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
  }

  useEffect(() => {
    if (!playing) return;
    const ms = Math.round(4200 / speed);
    const id = window.setInterval(() => {
      setCueIdx(prev => {
        let next = prev + 1;
        while (next < lesson.cues.length && skipFluff && lesson.cues[next]?.isFluff) {
          next += 1;
        }
        if (next >= lesson.cues.length) {
          setPlaying(false);
          return prev;
        }
        return next;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, speed, skipFluff, lesson.cues]);

  // Live Class Audio Studio state
  const [recState, setRecState] = useState<"idle" | "recording" | "paused" | "merged">("idle");
  const [recSec, setRecSec] = useState(0);
  const [quickCue, setQuickCue] = useState("");
  const [audioTags, setAudioTags] = useState<LiveAudioTag[]>([
    {
      id: "seed-tag-1",
      atSec: 42,
      kind: "star",
      humanCue: "老师强调：分母不为 0 时千万别用洛必达",
      aiExpansion: "AI 补全：洛必达法则仅适用于 0/0 或 ∞/∞ 未定式；若分母趋近非零常数，直接代入才是正确解法。",
    },
    {
      id: "seed-tag-2",
      atSec: 118,
      kind: "confused",
      humanCue: "根式有理化这里 2x 为什么不能直接消成 x？",
      aiExpansion: "AI 补全：(√(2x+4))² − 2² = (2x+4) − 4 = 2x，保留系数 2 后与分母 x 约分得到常数 2。",
    },
  ]);

  useEffect(() => {
    if (recState !== "recording") return;
    const id = window.setInterval(() => setRecSec(s => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [recState]);

  function addAudioTag(kind: "star" | "confused" | "note", customText?: string) {
    const label =
      customText?.trim() ||
      (kind === "star"
        ? `重点回溯 ${formatClock(Math.max(0, recSec - 15))}–${formatClock(recSec)}`
        : "此处推导没跟上，课后展开反例");
    const expansion =
      kind === "confused"
        ? `AI 补全：针对「${label}」，建议课后核对成立前提与边界特例，再做 1 道换数字的新变式巩固。`
        : `AI 补全：已关联本段板书要点「${label}」，可一键收进自由笔记并改写为自己的大白话。`;
    setAudioTags(prev => [
      ...prev,
      {
        id: `tag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        atSec: recSec,
        kind,
        humanCue: label,
        aiExpansion: expansion,
      },
    ]);
    // D4 Closed-loop backflow: confused markers automatically enter Parked Doubts so Daily Agent follows up!
    if (kind === "confused" && onParkQuestion) {
      onParkQuestion(label, `课堂录音 ${formatClock(recSec)}`, {
        view: "explore",
        subview: "media",
        timestampSec: recSec,
        timeLabel: formatClock(recSec),
      });
    }
    if (customText) setQuickCue("");
  }

  return (
    <div data-testid="studio-media-studio" className="space-y-4">
      {/* Sub-mode switcher */}
      <div className="studio-v11-sheet flex flex-wrap items-center justify-between gap-2 rounded-panel px-4 py-3">
        <div role="tablist" aria-label="网课与录音模式" className="studio-v11-lens inline-flex gap-1 rounded-pill p-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "video"}
            onClick={() => setTab("video")}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-ui font-medium ${
              tab === "video" ? "studio-v11-lens-active text-studio-pine font-semibold" : "text-text-2 hover:text-text"
            }`}
          >
            <Film size={14} aria-hidden="true" />
            <span>网课板书精析</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "audio"}
            onClick={() => setTab("audio")}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-ui font-medium ${
              tab === "audio" ? "studio-v11-lens-active text-studio-pine font-semibold" : "text-text-2 hover:text-text"
            }`}
          >
            <Mic size={14} aria-hidden="true" />
            <span>课堂现场录音 · 双墨融合</span>
          </button>
        </div>

        {tab === "video" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="studio-v11-keycap inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-pill px-3 text-cap font-medium text-studio-pine hover:opacity-90">
              <Upload size={12} aria-hidden="true" />
              <span>导入本地网课 (MP4/MP3)</span>
              <input
                type="file"
                data-testid="media-local-file-input"
                accept="video/*,audio/*"
                className="sr-only"
                onChange={e => {
                  handlePickLocalMedia(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {localMedia ? (
              <button
                type="button"
                onClick={() => setLocalMedia(null)}
                className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap text-text-2 hover:text-text"
              >
                <X size={12} aria-hidden="true" />
                <span>切回示例课件</span>
              </button>
            ) : (
              VIDEO_LESSONS.map(l => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    setLessonId(l.id);
                    setCueIdx(1);
                    setPlaying(false);
                  }}
                  className={`min-h-8 rounded-pill px-3 text-cap font-medium ${
                    lesson.id === l.id
                      ? "bg-studio-pine-soft text-studio-pine font-semibold"
                      : "studio-v11-keycap text-text-2 hover:text-text"
                  }`}
                >
                  {l.id === "vid-math-limit" ? "示例：高数极限" : "示例：408 快表"}
                </button>
              ))
            )}
          </div>
        ) : (
          <span className="text-cap text-text-2">{micModeLabel}</span>
        )}
      </div>

      {tab === "video" ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)]">
          {/* Real Local HTML5 Video/Audio Player OR 16:9 Sample Lecture Board */}
          <div className="desk-mat">
          <article className="studio-v11-sheet space-y-3 rounded-[17px] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-cap text-text-3">
                  {localMedia ? "本地导入网课 · 真实播放 + 随秒记笔记" : lesson.courseLabel}
                </p>
                <h2 className="truncate font-serif text-[19px] font-semibold text-text">
                  {localMedia ? localMedia.name : lesson.title}
                </h2>
              </div>
              <span className="font-mono text-cap tabular-nums text-studio-pine">
                {localMedia ? formatClock(Math.floor(localMediaSec)) : activeCue.timeLabel}
              </span>
            </div>

            {localMedia ? (
              <div className="studio-v16-fold overflow-hidden p-3">
                {localMedia.isAudioOnly ? (
                  <audio
                    ref={el => {
                      localMediaRef.current = el;
                    }}
                    src={localMedia.url}
                    controls
                    onTimeUpdate={e => setLocalMediaSec(e.currentTarget.currentTime)}
                    className="w-full"
                  />
                ) : (
                  <video
                    ref={el => {
                      localMediaRef.current = el;
                    }}
                    src={localMedia.url}
                    controls
                    onTimeUpdate={e => setLocalMediaSec(e.currentTarget.currentTime)}
                    className="aspect-[16/9] w-full rounded-ctl bg-ink"
                  />
                )}
              </div>
            ) : (
              /* Warm Ceramic Chalkboard Frame */
              <div className="studio-v16-fold relative flex aspect-[16/9] flex-col justify-between p-5">
                <div className="flex items-center justify-between gap-2 text-cap text-text-2">
                  <span className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 font-medium text-studio-pine">
                    {activeCue.boardTitle}
                  </span>
                  <span className="font-mono tabular-nums">推导密度 {activeCue.density}%</span>
                </div>
                <div className="my-auto overflow-x-auto rounded-ctl bg-surface px-4 py-4 text-center font-[family-name:var(--font-math)] text-[17px] font-medium text-text shadow-card sm:text-[19px]">
                  {activeCue.boardFormula}
                </div>
                <p className="font-serif text-ui-lg leading-relaxed text-text-2">{activeCue.boardNote}</p>
              </div>
            )}

            {/* Instant Side-by-Side Timestamped Note & Doubt Strip (no leaving the video!) */}
            <form
              onSubmit={e => {
                e.preventDefault();
                const clean = videoNoteDraft.trim();
                if (!clean) return;
                const ts = localMedia ? Math.floor(localMediaSec) : activeCue.seconds;
                const tsLabel = formatClock(ts);
                const title = localMedia ? localMedia.name : lesson.title;
                onSaveNote(
                  `${tsLabel} · ${title.slice(0, 14)}`,
                  clean,
                  `网课笔记 (${tsLabel})`,
                  { view: "explore", subview: "media", timestampSec: ts, timeLabel: tsLabel },
                );
                setVideoNoteDraft("");
              }}
              className="studio-v16-fold flex flex-wrap items-center gap-1.5 p-2"
            >
              <input
                type="text"
                data-testid="media-timestamp-note-input"
                value={videoNoteDraft}
                onChange={e => setVideoNoteDraft(e.target.value)}
                placeholder={`此刻 ${localMedia ? formatClock(Math.floor(localMediaSec)) : activeCue.timeLabel} 听到了什么？回车立刻记带时间戳笔记…`}
                aria-label="边看网课边记时间戳笔记"
                className="min-h-9 min-w-[180px] flex-1 rounded-pill border border-line bg-surface px-3.5 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              />
              <button
                type="submit"
                data-testid="media-timestamp-note-save"
                disabled={!videoNoteDraft.trim()}
                className="keycap-ink inline-flex min-h-9 items-center gap-1 rounded-pill px-3.5 text-cap font-medium disabled:opacity-45"
              >
                <BookmarkPlus size={12} aria-hidden="true" />
                <span>记此刻</span>
              </button>
              {onParkQuestion ? (
                <button
                  type="button"
                  data-testid="media-timestamp-doubt-btn"
                  onClick={() => {
                    const ts = localMedia ? Math.floor(localMediaSec) : activeCue.seconds;
                    const tsLabel = formatClock(ts);
                    const text = videoNoteDraft.trim() || `网课 ${tsLabel}「${activeCue.boardTitle}」没听懂，回头拆反例`;
                    onParkQuestion(text, `网课 ${tsLabel}`, {
                      view: "explore",
                      subview: "media",
                      timestampSec: ts,
                      timeLabel: tsLabel,
                    });
                    setVideoNoteDraft("");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-pill bg-ocr-uncertain-soft px-3 text-cap font-medium text-ocr-uncertain"
                >
                  <HelpCircle size={12} aria-hidden="true" />
                  <span>? 记疑</span>
                </button>
              ) : null}
            </form>

            {/* Density Heatmap Timeline */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-cap text-text-3">
                <span>知识密度时间轴（点柱直跳关键板书）</span>
                <span>{skipFluff ? "已开启自动跳过废话段" : "全段顺序播放"}</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="关键帧密度时间轴">
                {lesson.cues.map((c, idx) => {
                  const current = idx === cueIdx;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setCueIdx(idx);
                      }}
                      className={`flex flex-col gap-1 rounded-ctl p-2 text-left transition-colors ${
                        current
                          ? "border-l-2 border-l-studio-pine bg-studio-pine-soft"
                          : "bg-studio-well/65 hover:bg-studio-well"
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-text-2">
                        <span>{c.timeLabel}</span>
                        <span>{c.isFluff ? "导引" : `${c.density}%`}</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-pill bg-surface">
                        <div
                          style={{ width: `${c.density}%` }}
                          className={`h-full rounded-pill ${c.isFluff ? "bg-text-3/45" : "bg-studio-pine"}`}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Playback Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPlaying(v => !v)}
                  className="keycap-ink inline-flex min-h-9 items-center gap-1.5 rounded-pill px-4 text-ui font-medium"
                >
                  {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                  <span>{playing ? "暂停板书" : "播放精讲"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSpeed(s => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1))}
                  className="studio-v11-keycap inline-flex min-h-9 items-center gap-1 rounded-pill px-3 font-mono text-cap font-medium text-text hover:text-studio-pine"
                >
                  <FastForward size={13} aria-hidden="true" />
                  <span>{speed}×</span>
                </button>
                <button
                  type="button"
                  aria-pressed={skipFluff}
                  onClick={() => setSkipFluff(v => !v)}
                  className={`min-h-9 rounded-pill px-3 text-cap font-medium ${
                    skipFluff
                      ? "bg-studio-pine-soft text-studio-pine font-semibold"
                      : "studio-v11-keycap text-text-2"
                  }`}
                >
                  跳过废话段
                </button>
              </div>
              <button
                type="button"
                onClick={() => onLaunchPractice(lesson.subject, lesson.problemId)}
                className="studio-v11-keycap inline-flex min-h-9 items-center gap-1 rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine"
              >
                <span>去练同类真题</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          </article>
          </div>

          {/* Transcript-as-Player */}
          <aside className="studio-v11-sheet space-y-2.5 rounded-panel p-4">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <strong className="text-read font-semibold text-text">逐字稿同步定位</strong>
              <span className="text-cap text-text-3">点任意一句直接跳板书</span>
            </div>
            <div className="divide-y divide-line">
              {lesson.cues.map((c, idx) => {
                const current = idx === cueIdx;
                return (
                  <div
                    key={c.id}
                    className={`py-3 first:pt-1 last:pb-0 transition-colors ${
                      current
                        ? "studio-v16-fold my-1 border-l-2 border-l-studio-pine px-3"
                        : c.isFluff && skipFluff
                          ? "opacity-55"
                          : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setCueIdx(idx);
                      }}
                      className="w-full text-left"
                    >
                      <div className="flex items-center justify-between gap-2 text-cap">
                        <span className="font-mono font-semibold text-studio-pine">{c.timeLabel}</span>
                        <span className="text-text-3">{c.boardTitle}</span>
                      </div>
                      <p className="mt-1 font-serif text-ui-lg leading-relaxed text-text">{c.transcript}</p>
                    </button>
                    {!c.isFluff ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            onSaveNote(c.boardTitle, `${c.boardFormula} —— ${c.boardNote}`, `网课板书 ${c.timeLabel}`)
                          }
                          className="studio-v11-keycap inline-flex min-h-7 items-center gap-1 rounded-pill px-2.5 text-cap text-text-2 hover:text-text"
                        >
                          <BookmarkPlus size={11} aria-hidden="true" />
                          <span>收笔记</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onPinDogear(c.boardTitle.slice(0, 14), c.boardNote, lesson.moduleId)}
                          className="studio-v11-keycap inline-flex min-h-7 items-center gap-1 rounded-pill px-2.5 text-cap text-text-2 hover:text-text"
                        >
                          <Pin size={11} aria-hidden="true" />
                          <span>贴折耳</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSendToAgent(`我在网课 ${c.timeLabel}「${c.boardTitle}」没太听懂：${c.transcript}，请换白话再拆解一遍。`)
                          }
                          className="inline-flex min-h-7 items-center gap-1 rounded-pill bg-studio-pine-soft px-2.5 text-cap font-medium text-studio-pine"
                        >
                          <MessageSquare size={11} aria-hidden="true" />
                          <span>问 Agent</span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      ) : (
        /* Live Class Audio Studio + Dual-Ink Merge */
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div className="desk-mat">
          <article className="studio-v11-sheet space-y-4 rounded-[17px] p-5">
            <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <h2 className="font-serif text-[20px] font-semibold text-text">课堂现场录音台</h2>
                <p className="text-ui text-text-2">听课时顺手记一词、标重点/困惑，停录后自动生成双墨整理稿</p>
              </div>
              <span
                data-testid="audio-clock"
                className="rounded-pill bg-studio-well px-3 py-1 font-mono text-read font-semibold tabular-nums text-text"
              >
                {formatClock(recSec)}
              </span>
            </div>

            {/* Calm Ceramic Waveform Bar */}
            <div className="studio-v16-fold flex h-16 items-center justify-center gap-1.5 px-4">
              {[24, 42, 68, 38, 82, 54, 72, 34, 60, 48, 76, 30, 58, 44].map((h, i) => (
                <span
                  key={i}
                  style={{ height: `${recState === "recording" ? Math.min(92, h + ((recSec * 11 + i * 7) % 18)) : Math.max(18, Math.round(h * 0.45))}%` }}
                  className={`w-1.5 rounded-pill transition-transform duration-150 ${
                    recState === "recording" ? "bg-studio-pine" : "bg-line-strong"
                  }`}
                />
              ))}
            </div>

            {/* Record Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {recState !== "recording" ? (
                <button
                  type="button"
                  data-testid="audio-start-btn"
                  onClick={() => void startRealOrTimerRecording()}
                  className="keycap-ink inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui font-medium"
                >
                  <Mic size={14} aria-hidden="true" />
                  <span>{recState === "paused" ? "继续录制" : "开始现场录制"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setRecState("paused")}
                  className="studio-v11-keycap inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui font-medium text-text"
                >
                  <Pause size={14} aria-hidden="true" />
                  <span>暂停</span>
                </button>
              )}
              <button
                type="button"
                data-testid="audio-merge-btn"
                onClick={() => stopRealOrTimerRecording()}
                className="studio-v11-keycap inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui font-medium text-text hover:text-studio-pine"
              >
                <Square size={13} aria-hidden="true" />
                <span>结束并生成双墨笔记</span>
              </button>
            </div>
            {recordedAudioUrl ? (
              <div className="studio-v16-fold border-l-2 border-l-studio-pine p-3">
                <p className="mb-1 text-cap font-medium text-studio-pine">已录下真实课堂音频（可直接回放）</p>
                <audio src={recordedAudioUrl} controls className="w-full" />
              </div>
            ) : null}

            {/* Live Instant Tags + Dark-Ink Cue Input */}
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => addAudioTag("star")}
                  className="inline-flex min-h-9 items-center gap-1 rounded-pill bg-studio-pine-soft px-3.5 text-cap font-medium text-studio-pine"
                >
                  <Star size={12} aria-hidden="true" />
                  <span>★ 标重点（回溯 15s）</span>
                </button>
                <button
                  type="button"
                  onClick={() => addAudioTag("confused")}
                  className="inline-flex min-h-9 items-center gap-1 rounded-pill bg-ocr-uncertain-soft px-3.5 text-cap font-medium text-ocr-uncertain"
                >
                  <HelpCircle size={12} aria-hidden="true" />
                  <span>? 标困惑点</span>
                </button>
              </div>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  if (!quickCue.trim()) return;
                  addAudioTag("note", quickCue);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={quickCue}
                  onChange={e => setQuickCue(e.target.value)}
                  placeholder="顺手记一句板书关键词（回车立刻打时间标）…"
                  aria-label="课堂浓墨速记"
                  className="min-h-10 flex-1 rounded-pill border border-line bg-studio-paper px-3.5 text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
                <button
                  type="submit"
                  disabled={!quickCue.trim()}
                  className="studio-v11-keycap min-h-10 rounded-pill px-4 text-ui font-medium text-text hover:text-studio-pine disabled:opacity-45"
                >
                  打标
                </button>
              </form>
            </div>
          </article>
          </div>

          {/* Dual-Ink Merged Feed */}
          <aside className="studio-v11-sheet space-y-3 rounded-panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
              <div>
                <strong className="text-read font-semibold text-text">
                  {recState === "merged" ? "双墨融合课堂笔记（已生成）" : "课堂时间轴与双墨预览"}
                </strong>
                <p className="text-cap text-text-3">深墨是你听课打下的线索 · 青墨是课后自动补全</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const summary = audioTags.map(t => `[${formatClock(t.atSec)}] ${t.humanCue}`).join("；");
                  onSaveNote("课堂双墨整理", summary, "课堂现场录音");
                }}
                className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine"
              >
                <BookmarkPlus size={12} aria-hidden="true" />
                <span>全部收进笔记</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {audioTags.map(tag => (
                <div key={tag.id} className="studio-v16-fold space-y-1.5 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-cap">
                    <span className="font-mono font-semibold text-text-2">{formatClock(tag.atSec)}</span>
                    <span
                      className={`rounded-pill px-2.5 py-0.5 font-medium ${
                        tag.kind === "confused"
                          ? "bg-ocr-uncertain-soft text-ocr-uncertain"
                          : "bg-studio-pine-soft text-studio-pine"
                      }`}
                    >
                      {tag.kind === "confused" ? "? 待解困惑" : tag.kind === "star" ? "★ 课堂重点" : "浓墨线索"}
                    </span>
                  </div>
                  <p className="font-serif text-read font-medium text-text">{tag.humanCue}</p>
                  <p className="border-l-2 border-l-studio-pine/60 pl-3 py-0.5 text-ui leading-relaxed text-studio-pine">
                    {tag.aiExpansion}
                  </p>
                  {tag.kind === "confused" ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSendToAgent(`我在课堂 ${formatClock(tag.atSec)} 标了一个困惑点：「${tag.humanCue}」，请帮我从前提和反例讲透。`)
                      }
                      className="studio-v11-keycap inline-flex min-h-7 items-center gap-1 rounded-pill px-3 text-cap font-medium text-studio-pine"
                    >
                      <MessageSquare size={11} aria-hidden="true" />
                      <span>送给 Agent 拆解这个困惑</span>
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
