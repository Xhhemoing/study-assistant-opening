import { DEFAULT_OPENING_LOCALE, type OpeningLocale } from "../opening-copy";

export type SuperAgentMode = "today" | "agent";

export type IntentChipIcon =
  | "file-lock"
  | "calendar-clock"
  | "cpu"
  | "layers"
  | "sparkles"
  | "pen-line"
  | "compass";

export type PrefillIntentChip = {
  id: string;
  kind: "prefill";
  label: string;
  prompt: string;
  icon: IntentChipIcon;
};

export type NavigateIntentChip = {
  id: string;
  kind: "navigate";
  label: string;
  href: string;
  icon: IntentChipIcon;
};

export type SuperAgentIntentChip = PrefillIntentChip | NavigateIntentChip;

export type SuperAgentHeaderCopy = {
  title: string;
  subtitle: string;
  chipsAriaLabel: string;
};

export const MAX_INTENT_CHIPS_PER_MODE = 4;

const SAFE_OPENING_HREF_RE = /^\/opening(?:\/[a-z0-9-]+)+$/;

export function isSafeOpeningHref(href: string): boolean {
  return SAFE_OPENING_HREF_RE.test(href);
}

const HEADER_COPY: Record<SuperAgentMode, Record<OpeningLocale, SuperAgentHeaderCopy>> = {
  today: {
    zh: {
      title: "今日学习",
      subtitle: "先看独立掌握进度与今日重点，所有安排变更由你确认",
      chipsAriaLabel: "快捷任务与工坊入口",
    },
    en: {
      title: "Today's Study",
      subtitle: "Track unaided mastery and today's priorities — every plan change waits for your confirmation",
      chipsAriaLabel: "Quick intents and studio shortcuts",
    },
  },
  agent: {
    zh: {
      title: "自由探索",
      subtitle: "贴外部 AI 讲解验真懂、封存讲义答案盲测，或随时追问沉淀笔记",
      chipsAriaLabel: "探索灵感与工坊入口",
    },
    en: {
      title: "Free Exploration",
      subtitle: "Blind-check ChatGPT explanations, seal handout answers, or explore freely into notes",
      chipsAriaLabel: "Exploration prompts and studio shortcuts",
    },
  },
};

const INTENT_CHIPS: Record<SuperAgentMode, Record<OpeningLocale, readonly SuperAgentIntentChip[]>> = {
  today: {
    zh: [
      {
        id: "today-handout-blind-quiz",
        kind: "prefill",
        label: "上传带答案讲义，封存答案并出 3 题盲测",
        prompt: "上传带答案讲义，封存答案并出 3 题盲测",
        icon: "file-lock",
      },
      {
        id: "today-exam-sprint-draft",
        kind: "prefill",
        label: "按距考试天数排今晚 45 分钟冲刺草案",
        prompt: "按距考试天数排今晚 45 分钟冲刺草案",
        icon: "calendar-clock",
      },
      {
        id: "today-stack-408",
        kind: "navigate",
        label: "408 交互工作台",
        href: "/opening/courses/cartridges/stack-408",
        icon: "cpu",
      },
      {
        id: "today-cartridges-hub",
        kind: "navigate",
        label: "IELTS 与卡带工坊",
        href: "/opening/courses/cartridges",
        icon: "layers",
      },
    ],
    en: [
      {
        id: "today-handout-blind-quiz",
        kind: "prefill",
        label: "Seal handout answers & build a 3-question blind check",
        prompt: "Upload a handout with answers, seal the answer key, and build a 3-question blind check",
        icon: "file-lock",
      },
      {
        id: "today-exam-sprint-draft",
        kind: "prefill",
        label: "Draft tonight's 45-min exam sprint",
        prompt: "Draft a 45-minute sprint plan for tonight based on days left until my exam",
        icon: "calendar-clock",
      },
      {
        id: "today-stack-408",
        kind: "navigate",
        label: "408 Interactive Lab",
        href: "/opening/courses/cartridges/stack-408",
        icon: "cpu",
      },
      {
        id: "today-cartridges-hub",
        kind: "navigate",
        label: "IELTS & Cartridge Studio",
        href: "/opening/courses/cartridges",
        icon: "layers",
      },
    ],
  },
  agent: {
    zh: [
      {
        id: "agent-external-ai-blind-check",
        kind: "prefill",
        label: "贴一段豆包/GPT 讲解，用 2 道无提示题验真懂",
        prompt: "我刚在外部 AI 看懂了一个知识点，请先别直接复述答案，用 2 道无提示短问题帮我验出是不是假懂。",
        icon: "sparkles",
      },
      {
        id: "agent-ielts-writing-rubric",
        kind: "prefill",
        label: "按 IELTS 写作四维量规批改并给改写建议",
        prompt: "按 IELTS 写作四维量规批改并给改写建议",
        icon: "pen-line",
      },
      {
        id: "agent-knowledge-map",
        kind: "navigate",
        label: "个人知识地图",
        href: "/opening/map",
        icon: "compass",
      },
      {
        id: "agent-cartridges-hub",
        kind: "navigate",
        label: "卡带工坊（408 / IELTS）",
        href: "/opening/courses/cartridges",
        icon: "layers",
      },
    ],
    en: [
      {
        id: "agent-external-ai-blind-check",
        kind: "prefill",
        label: "Paste a ChatGPT explanation — test with 2 hint-free questions",
        prompt: "I just read an explanation from another AI. Don't give away the answer—give me 2 hint-free diagnostic questions to test if I actually understand it.",
        icon: "sparkles",
      },
      {
        id: "agent-ielts-writing-rubric",
        kind: "prefill",
        label: "Review IELTS writing on all 4 criteria + rewrites",
        prompt: "Review my IELTS writing across all four band criteria and suggest concrete rewrites",
        icon: "pen-line",
      },
      {
        id: "agent-knowledge-map",
        kind: "navigate",
        label: "Personal Knowledge Map",
        href: "/opening/map",
        icon: "compass",
      },
      {
        id: "agent-cartridges-hub",
        kind: "navigate",
        label: "Cartridge Studio (408 / IELTS)",
        href: "/opening/courses/cartridges",
        icon: "layers",
      },
    ],
  },
};

export function getSuperAgentIntentChips(
  mode: SuperAgentMode,
  locale: OpeningLocale = DEFAULT_OPENING_LOCALE,
): readonly SuperAgentIntentChip[] {
  const normalizedLocale: OpeningLocale = locale === "en" ? "en" : DEFAULT_OPENING_LOCALE;
  return INTENT_CHIPS[mode][normalizedLocale];
}

export function getSuperAgentHeaderCopy(
  mode: SuperAgentMode,
  locale: OpeningLocale = DEFAULT_OPENING_LOCALE,
): SuperAgentHeaderCopy {
  const normalizedLocale: OpeningLocale = locale === "en" ? "en" : DEFAULT_OPENING_LOCALE;
  return HEADER_COPY[mode][normalizedLocale];
}
