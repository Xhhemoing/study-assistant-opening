"use client";

import { AudioLines, Mic, Square, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessageView } from "./message-model";

type Recognition = {
  lang: string;
  start(): void; stop(): void; abort(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};
type Engine = new () => Recognition;
function recognitionEngine() {
  const api = window as Window & { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine };
  return api.SpeechRecognition ?? api.webkitSpeechRecognition;
}

export function spokenText(text: string) {
  return text.replace(/^\*\*(第 \d+ 轮) · (\S+) · [^\n]+\*\*$/gm, "$1，$2").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+|\[\d+\]/g, "")
    .replace(/^[ \t]*-[ \t]+(?=[\u3400-\u9fff])/gm, "")
    .replace(/(^|[\s(（])\*([a-zA-Z]+(?:[ \t]+[a-zA-Z]+)*)\*(?=$|[\s)），。,.!?！？])/g, "$1$2")
    .replace(/([a-zA-Z\d)）²])[ \t]*\*[ \t]*(?=[a-zA-Z\d(（])/g, "$1乘以")
    .replace(/[\x60*_#$]/g, "").replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$2分之$1")
    .replace(/\\sqrt\{([^{}]+)\}/g, "根号$1").replace(/\\times|\\cdot|×/g, "乘以")
    .replace(/\\(?:left|right)(?=[()])/g, "")
    .replace(/\\neq?\b|≠/g, "不等于").replace(/>=|≥|\\geq?\b/g, "大于等于").replace(/<=|≤|\\leq?\b/g, "小于等于")
    .replace(/([a-zA-Z\d)）}²])\s*([<>])/g, (_, left, sign) => left + (sign === ">" ? "大于" : "小于"))
    .replace(/\\pm(?![a-zA-Z])\s*|±\s*/g, "正负")
    .replace(/(^|[=（(]|或|是)\s*\+\s*(?=\d)/g, "$1正").replace(/=/g, "等于")
    .replace(/([a-zA-Z\d)）}²])\s*[-−]\s*(?=\d)/g, "$1减")
    .replace(/[-−]\s*(?=\d)/g, "负")
    .replace(/\+/g, "加").replace(/²|\^\{?2\}?(?!\d)/g, "的平方")
    .replace(/\\[()[\]]/g, "")
    // A colon followed by an opening parenthesis can be spoken as a sad face.
    .replace(/[:：][ \t]*(?=[(（])/g, "，")
    .replace(/([a-zA-Z\d])\)[ \t]*(?=\([a-zA-Z\d−-])/g, "$1)乘以")
    .replace(/\n+/g, "。").trim();
}

const action = "inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2 text-sm font-medium text-studio-pine hover:bg-studio-pine-soft focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 aria-pressed:bg-studio-pine-soft";

export function VoiceTutor({ disabled, pending, messages, onText }: {
  disabled: boolean; pending: boolean; messages: readonly ChatMessageView[]; onText: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [status, setStatus] = useState("");
  const [auto, setAuto] = useState(true);
  const active = useRef<Recognition | null>(null);
  const speech = useRef<SpeechSynthesisUtterance | null>(null);
  const insert = useRef(onText);
  insert.current = onText;
  const reply = messages.filter(m => m.role === "assistant" && (!m.status || m.status === "complete") && !m.systemQuery).at(-1);
  const canRead = open && Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  const Engine = open && recognitionEngine();

  const stop = useCallback(() => {
    const mic = active.current;
    active.current = null;
    mic?.abort();
    if (speech.current) {
      speech.current = null;
      window.speechSynthesis.cancel();
    }
    setListening(false);
    setSpeaking(false);
    setStatus("");
  }, []);
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); stop(); };
  }, [stop]);
  useEffect(() => { if (disabled) stop(); }, [disabled, stop]);

  function listen() {
    if (!Engine) return;
    stop();
    try {
      const mic = active.current = new Engine();
      mic.lang = "zh-CN";
      // SpeechRecognitionEvent.results is the whole session, including revisions.
      let transcript = "";
      mic.onresult = event => {
        if (active.current !== mic) return;
        transcript = Array.from(event.results, row => row.isFinal ? row[0]?.transcript ?? "" : "").join("").trim();
      };
      mic.onerror = event => {
        if (active.current !== mic) return;
        stop();
        setStatus(event.error === "not-allowed" ? "麦克风未获授权，可以打字提问。" : "没听清，请再说一次或打字。");
      };
      mic.onend = () => {
        if (active.current !== mic) return;
        active.current = null;
        setListening(false);
        if (transcript) insert.current(transcript);
        setStatus(transcript ? "已填入提问，核对后发送。" : "没有识别到声音，请重试。");
      };
      setListening(true);
      mic.start();
    } catch { stop(); setStatus("无法启动麦克风，可以打字提问。"); }
  }

  const read = useCallback((text: string) => {
    stop();
    const queue = spokenText(text).match(/[^。！？!?\n]{1,150}[。！？!?]?/gu) ?? [];
    if (!queue.length) { setStatus("这条回复没有可朗读的文字。"); return; }
    const next = () => {
      const part = queue.shift();
      if (!part) { speech.current = null; setSpeaking(false); return; }
      try {
        const item = speech.current = new SpeechSynthesisUtterance(part);
        item.lang = /[\u3400-\u9fff]/.test(part) ? "zh-CN" : "en-US";
        item.rate = 0.96;
        item.onend = () => { if (speech.current === item) next(); };
        item.onerror = () => {
          if (speech.current !== item) return;
          speech.current = null; setSpeaking(false); setStatus("朗读中断，可以点按重听。");
        };
        setSpeaking(true);
        window.speechSynthesis.speak(item);
      } catch { stop(); setStatus("无法朗读，请检查设备语音设置。"); }
    };
    next();
  }, [stop]);

  const previous = useRef(reply?.id);
  const awaiting = useRef(false);
  useEffect(() => {
    if (open && pending) awaiting.current = true;
    if (!open || !auto || document.hidden) awaiting.current = false;
    if (!pending) {
      if (awaiting.current && canRead && reply && reply.id !== previous.current) read(reply.text);
      previous.current = reply?.id;
      awaiting.current = false;
    }
  }, [open, auto, pending, canRead, reply, read]);

  return <>
    <button type="button" className={action} aria-label="语音带学" aria-pressed={open}
      onClick={() => { stop(); setOpen(!open); }}><AudioLines size={16} aria-hidden />语音</button>
    {open ? <section aria-label="语音带学" className="order-last flex w-full flex-wrap items-center gap-x-2 rounded-ctl bg-studio-well px-2 pb-2 text-xs text-text-2">
      <button type="button" className={action} disabled={!Engine || disabled}
        onClick={() => listening ? active.current?.stop() : listen()}><Mic size={15} />{listening ? "说完了" : "说出问题"}</button>
      <button type="button" className={action} disabled={!canRead || !reply || disabled} onClick={() => speaking ? stop() : read(reply!.text)}>
        {speaking ? <><Square size={14} />停止朗读</> : <><Volume2 size={15} />听讲解</>}
      </button>
      <label className="flex min-h-11 items-center gap-1.5"><input type="checkbox" disabled={!canRead} checked={auto && canRead}
        onChange={event => { setAuto(event.target.checked); if (!event.target.checked) stop(); }} />自动朗读新回复</label>
      <p role="status" className="w-full px-2 leading-5">{listening ? "正在听，请说话…" : status ||
        (!Engine ? "浏览器不支持听写，可打字提问。" : "听写后请核对再发送。") +
        (canRead ? "" : "当前浏览器无法朗读。") + (canRead || Engine ? "语音可能由浏览器在线处理。" : "")}</p>
    </section> : null}
  </>;
}
