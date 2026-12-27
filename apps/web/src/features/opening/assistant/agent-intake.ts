import { safeRandomUUID } from "../../../lib/client-crypto";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { safeStorage } from "../v3/storage/safe-storage";

const INTAKE_PREFIX = "aistudy_agent_intake_v1:";
const TODAY_SNOOZED_PREFIX = "aistudy_today_snoozed_v1:";

export type AgentIntakePayload = {
  id: string;
  text: string;
  createdAt: number;
  courseId?: string;
  sampleId?: "stem-limit" | "os-pv" | "ielts-task2";
};

export const COLD_START_SAMPLES: ReadonlyArray<{
  id: "stem-limit" | "os-pv" | "ielts-task2";
  domain: string;
  title: string;
  prompt: string;
}> = [
  {
    id: "stem-limit",
    domain: "高数刷题",
    title: "拆解一道含参极限易错题",
    prompt:
      "帮我分步拆解这道含参极限题（先只给第一步思路，不要直接给出完整答案）：已知 lim(x→0) [ (e^x - 1 - x - ax^2) / x^3 ] 存在且有限，求参数 a 与极限值。",
  },
  {
    id: "os-pv",
    domain: "408 操作系统",
    title: "核对一段 PV 同步代码竞态",
    prompt:
      "下面是一段读者-写者问题的 PV 同步伪代码，请先标出可能的死锁或竞态隐患，并向我提 1 个 30 秒的独立验证小问题：\nP(mutex); readcount++; if(readcount==1) P(rw); V(mutex); // 读文件\nP(rw); // 写文件\nV(rw);",
  },
  {
    id: "ielts-task2",
    domain: "雅思写作",
    title: "重构一段空洞 Task 2 论证",
    prompt:
      "请按雅思 Task 2 的 TR/CC/LR 维度指出这段话最关键的 2 处论证空洞，并给我具体的改写方向（不要直接替我重写全文）：\nNowadays technology is very important in education. Many people think online learning is good because it is convenient and saves time. However, some people say it is bad because students may get distracted easily. In conclusion, both sides have advantages and disadvantages.",
  },
];

type AgentQuestion = Omit<AgentIntakePayload, "id" | "createdAt">;

export const INTAKE_STORAGE_ERROR = "浏览器无法保存问题。请先复制原文，再打开 AI 助手。";

function intakeKey(id: string): string {
  return `${INTAKE_PREFIX}${getVerifiedSessionNamespace() ?? "guest"}:${id}`;
}

export function saveAgentIntake(input: AgentQuestion): string | null {
  if (!input.text.trim()) return null;
  const id = safeRandomUUID();
  const payload: AgentIntakePayload = {
    id,
    text: input.text.trim(),
    createdAt: Date.now(),
    ...(input.courseId ? { courseId: input.courseId } : {}),
    ...(input.sampleId ? { sampleId: input.sampleId } : {}),
  };
  // A memory-only fallback cannot cross a document navigation.
  if (!safeStorage.setItem(intakeKey(id), JSON.stringify(payload), "session")) {
    safeStorage.removeItem(intakeKey(id), "session");
    return null;
  }
  return id;
}

export function openAgentDraft(input: AgentQuestion, navigate = (href: string) => window.location.assign(href)): boolean {
  const id = saveAgentIntake(input);
  if (!id) return false;
  navigate(`/opening/agent?intake=${encodeURIComponent(id)}`);
  return true;
}

export function consumeAgentIntake(id: string): AgentIntakePayload | null {
  if (!id) return null;
  const key = intakeKey(id);
  const raw = safeStorage.getItem(key, "session");
  if (!raw) return null;
  safeStorage.removeItem(key, "session");
  try {
    const parsed = JSON.parse(raw) as Partial<AgentIntakePayload>;
    if (typeof parsed.text !== "string" || !parsed.text.trim()) return null;
    return {
      id: typeof parsed.id === "string" ? parsed.id : id,
      text: parsed.text.trim(),
      createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : Date.now(),
      ...(typeof parsed.courseId === "string" ? { courseId: parsed.courseId } : {}),
      ...(parsed.sampleId ? { sampleId: parsed.sampleId } : {}),
    };
  } catch {
    return null;
  }
}

function snoozeKey(dateKey: string): string {
  return `${TODAY_SNOOZED_PREFIX}${getVerifiedSessionNamespace() ?? "guest"}:${dateKey}`;
}

export function getTodaySnoozedCardIds(dateKey: string): string[] {
  const raw = safeStorage.getItem(snoozeKey(dateKey), "session");
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function snoozeTodayCard(dateKey: string, cardId: string): string[] {
  const existing = getTodaySnoozedCardIds(dateKey);
  const next = existing.includes(cardId) ? existing : [...existing, cardId];
  safeStorage.setItem(snoozeKey(dateKey), JSON.stringify(next), "session");
  return next;
}
