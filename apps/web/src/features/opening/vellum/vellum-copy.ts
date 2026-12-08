export type VellumLocale = "zh-CN" | "en";

export const FORBIDDEN_DEFAULT_JARGON = [
  "0117",
  "0113",
  "JSONRPC",
  "privacy_epoch",
  "Checkpoint",
] as const;

export type VellumMicroCopy = {
  /** Ch. 8.3: 3s 冷启动笺 */
  coldStartNote: string;
  /** Ch. 8.3: 自传 90s 破冰 */
  uploadIcebreaker90s: string;
  /** Ch. 8.3: 空心环提示 */
  hollowRingHint: string;
  /** Ch. 8.3: 15s 微追问 */
  microProbe15s: string;
  /** Ch. 8.3: 考前 48h 琥珀印 */
  exam48hAmberSeal: string;
  /** Ch. 8.3: 合卷伴学置灰 */
  sealedCompanionDisabled: string;
  /** Ch. 8.3: 诚实轻量降级 */
  honestFastDowngrade: string;
  /** Ch. 8.3: 4:5 分享卡底栏 */
  shareCardFooter: string;
};

export type VellumCopyDictionary = {
  micro: VellumMicroCopy;
  modes: {
    assistant: string;
    split: string;
    library: string;
    switcherAriaLabel: string;
  };
  railTabs: {
    collab: string;
    files: string;
    extensions: string;
    plan: string;
    navAriaLabel: string;
    minimapAriaLabel: string;
  };
  topbar: {
    expandRail: string;
    collapseRail: string;
    sealEmblemLabel: string;
    courseSelectorLabel: string;
    dueReviewPrefix: string;
    dueReviewZero: string;
    immersiveButton: string;
    switchToNight: string;
    switchToDay: string;
    devModeBadge: string;
  };
  zen: {
    progressAriaLabel: string;
    spotlightLabel: string;
    exitLabel: string;
    pomodoroLabel: string;
    pomodoroStart: string;
    sealedRecallButton: string;
    pendingProposalsLabel: string;
    kintsugiBadgeLabel: string;
  };
  companion: {
    title: string;
    openButton: string;
    closeButton: string;
    sandboxButton: string;
  };
  library: {
    retentionCurve: string;
    dueQueue: string;
    misconceptionHistory: string;
    parseCoverage: string;
    privacyFenceStatus: string;
  };
  mobile: {
    thumbCapsuleAriaLabel: string;
    railAction: string;
    companionAction: string;
    sealAction: string;
    immersiveAction: string;
  };
  disclosure: {
    /** GB 45438 explicit AI-generated content label */
    gb45438Badge: string;
    gb45438Detail: string;
    gb45438AriaLabel: string;
  };
  escape: {
    portalClose: string;
    sealDrawerTitle: string;
    sealDrawerClose: string;
  };
};

export const VELLUM_COPY: Record<VellumLocale, VellumCopyDictionary> = {
  "zh-CN": {
    micro: {
      coldStartNote:
        "暂未备好资料？3 秒打开内置精读，亲手拉动活体公式。",
      uploadIcebreaker90s:
        "前 3 页核心符号已织好透视锚点，点任意希腊字母即看前文定义。",
      hollowRingHint:
        "已记为受助速览；24 小时后换道冷变式，等你亲手落实印。",
      microProbe15s:
        "核心机制已抓准！只差一步边界前提：若此处奇点在域内还成立吗？",
      exam48hAmberSeal:
        "热态通关 · 考场作答把握已就绪（考后满 24h 复核转长期青瓷实印）。",
      sealedCompanionDisabled:
        "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。",
      honestFastDowngrade:
        "深度推演席位已满，当前为轻量速览模式；复杂证明建议加墨或明日再推。",
      shareCardFooter:
        "我已零提示独立印证此题 · 扫码免登录，挑战同源变式",
    },
    modes: {
      assistant: "助手台",
      split: "并排研学",
      library: "资料",
      switcherAriaLabel: "工作区模式切换",
    },
    railTabs: {
      collab: "协作",
      files: "文件",
      extensions: "扩展",
      plan: "计划",
      navAriaLabel: "工作区侧轨导航",
      minimapAriaLabel: "全篇掌握度热力微图",
    },
    topbar: {
      expandRail: "展开侧栏",
      collapseRail: "收起侧栏",
      sealEmblemLabel: "暖纸书房印章",
      courseSelectorLabel: "切换当前课程",
      dueReviewPrefix: "待复习",
      dueReviewZero: "已清零",
      immersiveButton: "沉浸学习",
      switchToNight: "切换至夜间墨玉",
      switchToDay: "切换至昼间暖纸",
      devModeBadge: "开发者模式",
    },
    zen: {
      progressAriaLabel: "沉浸阅读进度",
      spotlightLabel: "聚光",
      exitLabel: "退出",
      pomodoroLabel: "番茄钟",
      pomodoroStart: "25:00",
      sealedRecallButton: "合卷自测",
      pendingProposalsLabel: "待审提案",
      kintsugiBadgeLabel: "攻克修正记录",
    },
    companion: {
      title: "页边伴学",
      openButton: "打开页边伴学",
      closeButton: "收起页边伴学",
      sandboxButton: "验算沙箱",
    },
    library: {
      retentionCurve: "记忆保持曲线",
      dueQueue: "到期队列",
      misconceptionHistory: "错因修正史",
      parseCoverage: "解析覆盖率",
      privacyFenceStatus: "资料围栏状态",
    },
    mobile: {
      thumbCapsuleAriaLabel: "研学拇指快捷栏",
      railAction: "目录",
      companionAction: "伴学",
      sealAction: "合卷",
      immersiveAction: "沉浸",
    },
    disclosure: {
      gb45438Badge: "AI 辅助生成",
      gb45438Detail:
        "本内容由 AI 生成，仅供学习参考；经你确认的正式笔记归你本人所有。",
      gb45438AriaLabel: "GB 45438 人工智能生成内容显式标识",
    },
    escape: {
      portalClose: "关闭透视卡",
      sealDrawerTitle: "合卷独立核验",
      sealDrawerClose: "退出合卷抽屉",
    },
  },
  en: {
    micro: {
      coldStartNote:
        "No file handy? Open a 3-second interactive paper and move the math yourself.",
      uploadIcebreaker90s:
        "Key symbols in pages 1–3 are linked—tap any notation to see its definition in place.",
      hollowRingHint:
        "Marked as assisted · A fresh blind variant unlocks in 24h to seal it for real.",
      microProbe15s:
        "Core mechanism nailed! One quick boundary check: does it still hold if the singularity lies inside?",
      exam48hAmberSeal:
        "Exam-ready amber seal · Short-term mastery confirmed (re-verify in 24h for a permanent celadon seal).",
      sealedCompanionDisabled:
        "Sealed recall in progress — companion and sandbox pause until you submit.",
      honestFastDowngrade:
        "Deep-reasoning allowance reached. Now in fast-overview mode; top up for rigorous proofs.",
      shareCardFooter:
        "Sealed blind with zero hints · Scan to try a fresh variant (no login required)",
    },
    modes: {
      assistant: "Assistant",
      split: "Split Study",
      library: "Library",
      switcherAriaLabel: "Workspace mode switcher",
    },
    railTabs: {
      collab: "Collab",
      files: "Files",
      extensions: "Extensions",
      plan: "Plan",
      navAriaLabel: "Workspace side rail",
      minimapAriaLabel: "Document mastery heatmap minimap",
    },
    topbar: {
      expandRail: "Expand side rail",
      collapseRail: "Collapse side rail",
      sealEmblemLabel: "Kyoto Vellum seal emblem",
      courseSelectorLabel: "Switch active course",
      dueReviewPrefix: "Due",
      dueReviewZero: "All clear",
      immersiveButton: "Immersive",
      switchToNight: "Switch to Night Ink",
      switchToDay: "Switch to Day Vellum",
      devModeBadge: "Dev Mode",
    },
    zen: {
      progressAriaLabel: "Immersive reading progress",
      spotlightLabel: "Spotlight",
      exitLabel: "Exit",
      pomodoroLabel: "Pomodoro",
      pomodoroStart: "25:00",
      sealedRecallButton: "Sealed recall",
      pendingProposalsLabel: "Pending proposals",
      kintsugiBadgeLabel: "Resolved misconception revisions",
    },
    companion: {
      title: "Study Companion",
      openButton: "Open study companion",
      closeButton: "Close study companion",
      sandboxButton: "Sandbox",
    },
    library: {
      retentionCurve: "Retention curve",
      dueQueue: "Due queue",
      misconceptionHistory: "Misconception history",
      parseCoverage: "Parse coverage",
      privacyFenceStatus: "Privacy fence status",
    },
    mobile: {
      thumbCapsuleAriaLabel: "Study thumb capsule",
      railAction: "Rail",
      companionAction: "Companion",
      sealAction: "Recall",
      immersiveAction: "Zen",
    },
    disclosure: {
      gb45438Badge: "AI-assisted content",
      gb45438Detail:
        "Generated by AI for study reference; confirmed notes remain human-sovereign.",
      gb45438AriaLabel: "GB 45438 AI-generated content disclosure",
    },
    escape: {
      portalClose: "Close portal card",
      sealDrawerTitle: "Sealed Independent Recall",
      sealDrawerClose: "Close sealed recall drawer",
    },
  },
};

export function getVellumCopy(locale: VellumLocale = "zh-CN"): VellumCopyDictionary {
  return VELLUM_COPY[locale];
}

export type DevSearchParamsInput =
  | URLSearchParams
  | string
  | Record<string, string | string[] | undefined>
  | null
  | undefined;

export function isDevToolsEnabled(searchParams?: DevSearchParamsInput): boolean {
  if (!searchParams) return false;
  if (searchParams instanceof URLSearchParams) {
    return searchParams.get("dev") === "1";
  }
  if (typeof searchParams === "string") {
    const query = searchParams.startsWith("?") ? searchParams.slice(1) : searchParams;
    return new URLSearchParams(query).get("dev") === "1";
  }
  const value = searchParams.dev;
  if (Array.isArray(value)) {
    return value.includes("1");
  }
  return value === "1";
}

export function findForbiddenJargon(text: string): string[] {
  const lower = text.toLowerCase();
  return FORBIDDEN_DEFAULT_JARGON.filter((token) =>
    lower.includes(token.toLowerCase()),
  );
}
