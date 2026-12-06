import { safeRandomUUID } from "../../../lib/client-crypto";
import { safeStorage } from "../v3/storage/safe-storage";

const INTAKE_PREFIX = "aistudy_agent_intake_v1:";
const TODAY_COMPLETED_PREFIX = "aistudy_today_completed_v1:";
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

export function saveAgentIntake(input: Omit<AgentIntakePayload, "id" | "createdAt">): string {
  const id = safeRandomUUID();
  const payload: AgentIntakePayload = {
    id,
    text: input.text.trim(),
    createdAt: Date.now(),
    ...(input.courseId ? { courseId: input.courseId } : {}),
    ...(input.sampleId ? { sampleId: input.sampleId } : {}),
  };
  safeStorage.setItem(`${INTAKE_PREFIX}${id}`, JSON.stringify(payload), "session");
  return id;
}

export function consumeAgentIntake(id: string): AgentIntakePayload | null {
  if (!id) return null;
  const key = `${INTAKE_PREFIX}${id}`;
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

function readDateIdList(prefix: string, dateKey: string): string[] {
  const raw = safeStorage.getItem(`${prefix}${dateKey}`, "session");
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function getTodayCompletedCardIds(dateKey: string): string[] {
  return readDateIdList(TODAY_COMPLETED_PREFIX, dateKey);
}

export function markTodayCardCompleted(dateKey: string, cardId: string): void {
  const existing = readDateIdList(TODAY_COMPLETED_PREFIX, dateKey);
  if (!existing.includes(cardId)) {
    safeStorage.setItem(
      `${TODAY_COMPLETED_PREFIX}${dateKey}`,
      JSON.stringify([...existing, cardId]),
      "session",
    );
  }
}

export function getTodaySnoozedCardIds(dateKey: string): string[] {
  return readDateIdList(TODAY_SNOOZED_PREFIX, dateKey);
}

export function snoozeTodayCard(dateKey: string, cardId: string): string[] {
  const existing = readDateIdList(TODAY_SNOOZED_PREFIX, dateKey);
  const next = existing.includes(cardId) ? existing : [...existing, cardId];
  safeStorage.setItem(`${TODAY_SNOOZED_PREFIX}${dateKey}`, JSON.stringify(next), "session");
  return next;
}

export function unsnoozeTodayCard(dateKey: string, cardId: string): string[] {
  const existing = readDateIdList(TODAY_SNOOZED_PREFIX, dateKey);
  const next = existing.filter(id => id !== cardId);
  if (next.length > 0) {
    safeStorage.setItem(`${TODAY_SNOOZED_PREFIX}${dateKey}`, JSON.stringify(next), "session");
  } else {
    safeStorage.removeItem(`${TODAY_SNOOZED_PREFIX}${dateKey}`, "session");
  }
  return next;
}
