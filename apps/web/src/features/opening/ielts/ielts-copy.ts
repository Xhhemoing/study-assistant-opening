import type { OpeningLocale } from "../opening-copy";
import type {
  IeltsCriterion,
  IeltsCriterionAssessment,
  IeltsEpistemicStatus,
  IeltsMemorizedTemplateHit,
  IeltsRubricReceipt,
  IeltsSpanEvidence,
  IeltsSpeakingEvidenceQuote,
  IeltsSpeakingFeedbackReceipt,
  IeltsSpeakingPaceStatus,
  IeltsSpeakingPart3Seed,
  IeltsSpeakingSignalKey,
  IeltsSpeakingSignalRating,
  IeltsSpeakingTranscriptSignal,
  IeltsTransferStatus,
  IeltsUpgradeCategory,
  IeltsUpgradeTarget,
  IeltsUpgradeTransferItem,
} from "./domain-bridge";

const CJK_RE = /[\u4e00-\u9fff]/u;

export type IeltsDraftViewMode = "draft1" | "draft2" | "compare";
export type IeltsDiffStatus = "unchanged" | "revised" | "added" | "removed";

export const IELTS_COPY = {
  zh: {
    writing: {
      sectionAria: "雅思写作多稿精修工作台",
      viewTabs: {
        draft1: "一稿",
        draft2: "二稿",
        compare: "对照视图",
      } as Readonly<Record<IeltsDraftViewMode, string>>,
      diffStatus: {
        unchanged: "未改动",
        revised: "已改写",
        added: "新增段落",
        removed: "已删去",
      } as Readonly<Record<IeltsDiffStatus, string>>,
      tablistAria: "草稿视图切换",
      sampleBandLabel: "示例估分",
      estimatedBandLabel: "综合估分",
      demoPreviewBadge: "示例预览 · 仅作参考，不计入正式掌握度",
      unsubmittedAssistedBadge: "已查看提示脚手架 · 本次为含辅助练习",
      unsubmittedIndependentBadge: "尚未提交 · 独立作答中",
      unsubmittedAssistedNotice:
        "你已展开提示与改写范例，本次作答已锁定为含辅助练习，不计入正式掌握度；如需开始新的独立作答，请点击「清空重做」。",
      unsubmittedIndependentNotice:
        "请先在下方编辑区独立完成二稿改写并提交评估。提交后才会解锁四维量规证据、原文高亮定位与升级改写建议。",
      demoPreviewNotice:
        "当前为示例预览模式，仅展示范文与量规批改结构，不代表你已完成独立作答或获得正式掌握度。",
      assistedFallbackNotice:
        "本次作答包含提示或脚手架辅助，仅作练习诊断反馈，不计入正式掌握度。",
      transferUpdatedNotice: "本轮迁移证据已更新，请重新分析改写。",
      wordCountSummary: (count: number, target: number) => `${count} 词 · 目标 ${target}+`,
      timeBoxPrefix: "计时",
      timeBoxFormat: (spentMin: number, boxMin: number) => `${spentMin} / ${boxMin} 分钟`,
      criterionFilterAria: "按评分维度筛选句段标注",
      allCriteriaLabel: "全部维度",
      draft2GatedTitle: "待独立提交二稿",
      draft2GatedBody:
        "当前不预置完成版范文或升级改写示例。请在下方编辑区撰写你的二稿并点击「提交并评估改写」，系统将即时生成四维量规定位与跨稿迁移清单。",
      draft1GatedTitle: "示范一稿已隐藏（独立作答阶段）",
      draft1GatedBody:
        "完成首次提交前不展示示范一稿与范文改写。请先在下方编辑区独立撰写并提交，或点击「查看提示 / 改写范例（将标记本次作答为含辅助）」展开参考底稿与脚手架。",
      draftAssistedTag: "含提示辅助",
      draftIndependentTag: "独立作答",
      sheetHintSubmitted: "点击高亮句段可联动右侧诊断",
      sheetHintBaseline: "一稿底稿参考（不含范文改写）",
      compareHeading: "逐段改写对照",
      compareCountSummary: (count: number) => `共 ${count} 段 · 一稿 → 二稿`,
      comparePendingSubtitle: "提交二稿后生成逐段对照",
      compareWordDelta: (delta: number) =>
        `词数变化：${delta >= 0 ? `+${delta}` : delta} 词`,
      compareDraft1Label: "一稿原文",
      compareDraft1Empty: "（该段在一稿中为空）",
      compareDraft2Label: "二稿改写",
      compareDraft2Empty: "（该段在二稿中已合并或删去）",
      compareAddedTermsLabel: "新增核心词：",
      compareEmptyBody:
        "完成并提交你的二稿后，此处将展示一稿与二稿的逐段改写差异与新增核心词。",
      composerSectionAria: "二稿在线精修编辑区",
      composerHeading: "在线精修二稿",
      composerSubtitle:
        "直接撰写或修改段落后提交评估，系统会对照一稿检查目标搭配与句式是否真正迁移。",
      composerClose: "收起编辑区",
      composerOpen: "打开改写编辑区",
      composerLabel: "二稿段落内容（空行分段）",
      composerTextareaAria: "二稿改写编辑区",
      composerPlaceholder: (targetWordCount: number) =>
        `在此独立撰写你的二稿改写（空行分段，建议 ${targetWordCount}+ 词）...`,
      composerEmptyError:
        "请先写几句英文再重新分析。只有标点或没有英文单词的内容无法分析。",
      scaffoldPrompt:
        "需要脚手架思路或升级改写示例？展开后本次尝试将不可逆地标记为含辅助练习。",
      scaffoldRevealedButton: "已展开提示 / 改写范例（本次已标记为含辅助）",
      scaffoldRevealButton: "查看提示 / 改写范例（将标记本次作答为含辅助）",
      scaffoldRevealedNotice:
        "提示脚手架已展开 · 本次作答已锁定为含辅助练习，不计入正式掌握度",
      scaffoldRewritesHeading: "参考改写句段",
      scaffoldTargetSeparator: "：",
      assistedCheckboxSticky:
        "本次作答已含提示辅助，已锁定为练习诊断（点击「清空重做」可开始新的独立作答）",
      assistedCheckboxNormal:
        "本次改写参考了范文或提示（勾选后仅作练习诊断，不计入正式掌握度）",
      resetDemoButton: "恢复示例二稿",
      resetAttemptButton: "清空重做（开始独立作答）",
      reanalyzeButton: "重新分析改写",
      submitEvaluateButton: "提交并评估改写",
      templateAlertAria: "模板套话提醒",
      templateAlertHeading: (count: number) => `检测到 ${count} 处高频模板套话`,
      templateAdviceSeparator: "：",
      rubricSectionAria: "四维量规证据卡片",
      rubricHeading: "四维官方量规依据（TR / CC / LR / GRA）",
      rubricSubtitleSubmitted: "每项均附原文定位",
      rubricSubtitlePending: "提交后生成原文定位与改写建议",
      excerptLabel: (paragraphNumber: number) => `原文引证 · P${paragraphNumber}`,
      diagnosisPrefix: "诊断：",
      upgradeRewritePrefix: "升级改写：",
      transferSectionAria: "跨草稿迁移对照清单",
      transferHeading: "跨草稿迁移对照清单",
      transferSubtitle: "追踪一稿 → 二稿的搭配、句式、衔接与反方深度落地情况",
      transferSummary: (transferred: number, total: number) =>
        `已迁移 ${transferred} / ${total}`,
      epistemicLabel: {
        practice_feedback: "练习诊断反馈 · 不计入正式掌握度",
        rubric_verified_evidence: "量规复核证据 · 跨稿迁移已确认",
      } as Readonly<Record<IeltsEpistemicStatus, string>>,
      upgradeCategory: {
        targetCollocations: "核心搭配",
        syntacticStructures: "句式结构",
        cohesiveDevices: "衔接手段",
        counterargumentDepth: "反方论证深度",
      } as Readonly<Record<IeltsUpgradeCategory, string>>,
      transferStatus: {
        transferred: "已迁移",
        pending: "待改写",
        regressed: "有回退",
        memorized_cliche: "模板套话",
      } as Readonly<Record<IeltsTransferStatus, string>>,
      criterionFocus: {
        TR: "立场清晰度、论点展开深度与反方视角回应",
        CC: "段落推进逻辑、指代清晰度与自然衔接手段",
        LR: "学术搭配准确度、语域得体性与避免空泛重复",
        GRA: "复合句与让步结构多样性、句法控制与标点准确度",
      } as Readonly<Record<IeltsCriterion, string>>,
    },
    speaking: {
      sectionAria: "雅思口语 Part 3 迁移复述卡片",
      eyebrow: (min: number, max: number) =>
        `Speaking Part 3 · 写作观点口语迁移（${min}–${max} 秒）`,
      heading: "从二稿核心主张出发，完成一轮自然口语追问复述",
      modeBadge: "转写练习反馈 / 迁移检核",
      demoPreviewBadge: "示例预览 · 仅作参考，不计入正式掌握度",
      epistemicLabel: {
        practice_feedback: "转写练习反馈 · 不计入正式掌握度",
        rubric_verified_evidence: "口语转写迁移已确认 · 不含语音发音评分",
      } as Readonly<Record<IeltsEpistemicStatus, string>>,
      examinerPromptEyebrow: "考官追问（Part 3）",
      targetCollocationsHeading: "本轮目标活性搭配（来自写作二稿）",
      targetCollocationsSummary: (transferred: number, total: number) =>
        `已迁移 ${transferred} / ${total}`,
      transcriptLabel: "口语复述要点 / 语音转写记录",
      transcriptAria: "口语复述记录输入框",
      transcriptPlaceholder: (min: number, max: number) =>
        `先口头计时说 ${min}–${max} 秒，再粘贴转写稿或记录你的关键表达...`,
      durationLabel: "作答时长",
      durationAria: "口语作答时长秒数",
      durationUnit: "秒",
      assistedCheckboxSticky:
        "本次作答已含提示/稿件辅助，已锁定为练习诊断（点击「清空重做」可开始新的独立作答）",
      assistedCheckboxNormal: "对照了写作稿件（不计入正式掌握度）",
      evaluateButton: "生成口语反馈",
      resetButton: "清空重做（开始独立作答）",
      scaffoldPrompt:
        "需要口语破题提示或示范转写？展开后本次尝试将不可逆地标记为含辅助练习。",
      scaffoldRevealedButton: "已展开提示 / 示范转写（本次已标记为含辅助）",
      scaffoldRevealButton: "查看提示 / 示范转写（将标记本次作答为含辅助）",
      scaffoldRevealedNotice:
        "提示与示范脚手架已展开 · 本次口语作答已锁定为含辅助练习，不计入正式掌握度",
      scaffoldSampleHeading: "示范转写参考",
      feedbackHeading: "转写迁移检核反馈",
      paceLabel: {
        invalid_duration: "时长无效",
        too_short: "时长偏短",
        on_target: "时长适中",
        over_time: "作答超时",
      } as Readonly<Record<IeltsSpeakingPaceStatus, string>>,
      paceDurationSuffix: (seconds: number) => ` · ${seconds} 秒`,
      wordCount: (count: number) => `${count} 词`,
      demoPreviewReason:
        "当前为示例预览模式，仅展示口语迁移检核样例，不代表你已完成独立作答或获得正式掌握度。",
      templateAlertText: (phrases: readonly string[]) =>
        `检测到口语模板套话：${phrases.join("、")}。建议改用自然口语过渡，直接给出核心判断与具体例子。`,
      signalLabel: {
        fluencyCohesion: "流利与衔接线索",
        lexicalTransfer: "词汇迁移",
        syntacticVariety: "句式多样性",
        durationCompliance: "时长达标度",
      } as Readonly<Record<IeltsSpeakingSignalKey, string>>,
      signalRating: {
        strong: "表现扎实",
        developing: "逐步成形",
        needs_work: "仍需打磨",
      } as Readonly<Record<IeltsSpeakingSignalRating, string>>,
      evidenceQuotesHeading: "转写原句引证与微调建议",
      matchedExpressionPrefix: "命中表达：",
      upgradeRewritePrefix: "更自然说法：",
      avoidWrittenHeading: "口语中建议避开的生硬书面衔接：",
    },
  },
  en: {
    writing: {
      sectionAria: "IELTS Multi-Draft Writing Critique Workbench",
      viewTabs: {
        draft1: "Draft 1",
        draft2: "Draft 2",
        compare: "Compare",
      } as Readonly<Record<IeltsDraftViewMode, string>>,
      diffStatus: {
        unchanged: "Unchanged",
        revised: "Revised",
        added: "Added",
        removed: "Removed",
      } as Readonly<Record<IeltsDiffStatus, string>>,
      tablistAria: "Draft view switch",
      sampleBandLabel: "Sample Band",
      estimatedBandLabel: "Estimated Band",
      demoPreviewBadge: "Sample preview · For reference only, not counted toward mastery",
      unsubmittedAssistedBadge: "Hints revealed · Assisted practice attempt",
      unsubmittedIndependentBadge: "Not submitted · Independent attempt",
      unsubmittedAssistedNotice:
        "Hints and sample rewrites have been revealed. This attempt is locked as assisted practice and will not count toward mastery. Click \"Reset for Independent Attempt\" to start fresh.",
      unsubmittedIndependentNotice:
        "Write your revised Draft 2 independently below and submit for evaluation to unlock 4-criterion rubric evidence, inline highlights, and upgrade suggestions.",
      demoPreviewNotice:
        "Sample preview mode illustrates the essay and rubric critique structure only. It does not represent an independent attempt or mastery evidence.",
      assistedFallbackNotice:
        "This attempt included hints or scaffold assistance and counts as practice feedback only, not toward mastery.",
      transferUpdatedNotice:
        "Cross-draft transfer evidence has changed. Re-analyze your revision to refresh results.",
      wordCountSummary: (count: number, target: number) => `${count} words · Target ${target}+`,
      timeBoxPrefix: "Time",
      timeBoxFormat: (spentMin: number, boxMin: number) => `${spentMin} / ${boxMin} min`,
      criterionFilterAria: "Filter evidence highlights by criterion",
      allCriteriaLabel: "All",
      draft2GatedTitle: "Draft 2 awaiting independent submission",
      draft2GatedBody:
        "No completed model essay or upgrade rewrites are preloaded. Write your Draft 2 below and click \"Submit & Evaluate Revision\" to generate 4-criterion rubric evidence and the cross-draft transfer checklist.",
      draft1GatedTitle: "Sample Draft 1 hidden (independent attempt)",
      draft1GatedBody:
        "The sample Draft 1 and model rewrites stay hidden before your first submission. Write and submit independently below, or click \"View Hints / Sample Rewrites (marks attempt as assisted)\" to inspect the baseline draft and scaffold.",
      draftAssistedTag: "Assisted",
      draftIndependentTag: "Independent",
      sheetHintSubmitted: "Click highlighted spans to inspect diagnosis",
      sheetHintBaseline: "Baseline Draft 1 reference (model rewrites hidden)",
      compareHeading: "Paragraph-by-Paragraph Comparison",
      compareCountSummary: (count: number) => `${count} paragraphs · Draft 1 → Draft 2`,
      comparePendingSubtitle: "Submit Draft 2 to generate paragraph comparison",
      compareWordDelta: (delta: number) =>
        `Word delta: ${delta >= 0 ? `+${delta}` : delta} words`,
      compareDraft1Label: "Draft 1 Original",
      compareDraft1Empty: "(Empty in Draft 1)",
      compareDraft2Label: "Draft 2 Revision",
      compareDraft2Empty: "(Merged or removed in Draft 2)",
      compareAddedTermsLabel: "Added key terms:",
      compareEmptyBody:
        "Submit your Draft 2 revision to inspect paragraph-by-paragraph changes and newly added key terms.",
      composerSectionAria: "Draft 2 Revision Composer",
      composerHeading: "Revise Draft 2",
      composerSubtitle:
        "Write or edit paragraphs below and submit to verify whether target collocations and structures genuinely transferred from Draft 1.",
      composerClose: "Hide Editor",
      composerOpen: "Open Revision Editor",
      composerLabel: "Draft 2 Paragraphs (separate with blank lines)",
      composerTextareaAria: "Draft 2 revision editor",
      composerPlaceholder: (targetWordCount: number) =>
        `Write your independent Draft 2 revision here (separate paragraphs with blank lines, ${targetWordCount}+ words recommended)...`,
      composerEmptyError:
        "Please write a few English sentences before analyzing. Punctuation or text without English words cannot be evaluated.",
      scaffoldPrompt:
        "Need scaffold guidance or sample upgrade rewrites? Revealing them permanently marks this attempt as assisted practice.",
      scaffoldRevealedButton: "Hints / Sample Rewrites Revealed (marked assisted)",
      scaffoldRevealButton: "View Hints / Sample Rewrites (marks attempt as assisted)",
      scaffoldRevealedNotice:
        "Scaffold hints revealed · This attempt is locked as assisted practice and does not count toward mastery",
      scaffoldRewritesHeading: "Sample Upgrade Rewrites",
      scaffoldTargetSeparator: ": ",
      assistedCheckboxSticky:
        "Hints or scaffold assistance used — locked as practice feedback (click \"Reset for Independent Attempt\" to start fresh)",
      assistedCheckboxNormal:
        "Used model essay or hints (counts as practice feedback only, not toward mastery)",
      resetDemoButton: "Restore Sample Draft 2",
      resetAttemptButton: "Reset for Independent Attempt",
      reanalyzeButton: "Re-analyze Revision",
      submitEvaluateButton: "Submit & Evaluate Revision",
      templateAlertAria: "Memorized cliché alert",
      templateAlertHeading: (count: number) =>
        `Detected ${count} memorized ${count === 1 ? "cliché" : "clichés"}`,
      templateAdviceSeparator: ": ",
      rubricSectionAria: "4-criterion rubric evidence cards",
      rubricHeading: "Official 4-Criterion Rubric Evidence (TR / CC / LR / GRA)",
      rubricSubtitleSubmitted: "Grounded excerpts for every criterion",
      rubricSubtitlePending: "Submit to generate excerpt citations and upgrade rewrites",
      excerptLabel: (paragraphNumber: number) => `Excerpt · P${paragraphNumber}`,
      diagnosisPrefix: "Diagnosis: ",
      upgradeRewritePrefix: "Upgrade rewrite: ",
      transferSectionAria: "Cross-draft transfer checklist",
      transferHeading: "Cross-Draft Transfer Checklist",
      transferSubtitle:
        "Tracks transfer of collocations, syntax, cohesion, and counterargument depth from Draft 1 to Draft 2",
      transferSummary: (transferred: number, total: number) =>
        `Transferred ${transferred} / ${total}`,
      epistemicLabel: {
        practice_feedback: "Practice feedback · Not counted toward mastery",
        rubric_verified_evidence: "Rubric-verified evidence · Cross-draft transfer confirmed",
      } as Readonly<Record<IeltsEpistemicStatus, string>>,
      upgradeCategory: {
        targetCollocations: "Key Collocations",
        syntacticStructures: "Syntactic Structures",
        cohesiveDevices: "Cohesive Devices",
        counterargumentDepth: "Counterargument Depth",
      } as Readonly<Record<IeltsUpgradeCategory, string>>,
      transferStatus: {
        transferred: "Transferred",
        pending: "Needs Revision",
        regressed: "Regressed",
        memorized_cliche: "Memorized Cliché",
      } as Readonly<Record<IeltsTransferStatus, string>>,
      criterionFocus: {
        TR: "Clear position, depth of argument development, and balanced counterargument handling",
        CC: "Logical paragraph progression, clear referencing, and natural cohesive devices",
        LR: "Accurate academic collocations, appropriate register, and avoidance of vague repetition",
        GRA: "Variety of complex and concessive structures, syntactic control, and punctuation accuracy",
      } as Readonly<Record<IeltsCriterion, string>>,
    },
    speaking: {
      sectionAria: "IELTS Speaking Part 3 Transfer Card",
      eyebrow: (min: number, max: number) =>
        `Speaking Part 3 · Writing-to-Speaking Transfer (${min}–${max} sec)`,
      heading: "Build a natural spoken Part 3 response from your Draft 2 core argument",
      modeBadge: "Transcript Practice Feedback / Transfer Check",
      demoPreviewBadge: "Sample preview · For reference only, not counted toward mastery",
      epistemicLabel: {
        practice_feedback: "Transcript practice feedback · Not counted toward mastery",
        rubric_verified_evidence:
          "Spoken transcript transfer confirmed · Excludes pronunciation scoring",
      } as Readonly<Record<IeltsEpistemicStatus, string>>,
      examinerPromptEyebrow: "Examiner Follow-Up (Part 3)",
      targetCollocationsHeading: "Target active collocations (from Draft 2)",
      targetCollocationsSummary: (transferred: number, total: number) =>
        `Transferred ${transferred} / ${total}`,
      transcriptLabel: "Spoken Retelling Notes / Voice Transcript",
      transcriptAria: "Speaking retelling transcript input",
      transcriptPlaceholder: (min: number, max: number) =>
        `Speak aloud for ${min}–${max} sec first, then paste your transcript or key spoken points...`,
      durationLabel: "Duration",
      durationAria: "Speaking duration in seconds",
      durationUnit: "sec",
      assistedCheckboxSticky:
        "Hints or draft reference used — locked as practice feedback (click \"Reset for Independent Attempt\" to start fresh)",
      assistedCheckboxNormal: "Referenced writing draft (not counted toward mastery)",
      evaluateButton: "Generate Speaking Feedback",
      resetButton: "Reset for Independent Attempt",
      scaffoldPrompt:
        "Need speaking cues or a sample transcript? Revealing them permanently marks this attempt as assisted practice.",
      scaffoldRevealedButton: "Hints / Sample Transcript Revealed (marked assisted)",
      scaffoldRevealButton: "View Hints / Sample Transcript (marks attempt as assisted)",
      scaffoldRevealedNotice:
        "Scaffold cues revealed · This speaking attempt is locked as assisted practice and does not count toward mastery",
      scaffoldSampleHeading: "Sample Transcript Reference",
      feedbackHeading: "Transcript Transfer Feedback",
      paceLabel: {
        invalid_duration: "Invalid duration",
        too_short: "Too short",
        on_target: "On target",
        over_time: "Over time",
      } as Readonly<Record<IeltsSpeakingPaceStatus, string>>,
      paceDurationSuffix: (seconds: number) => ` · ${seconds} sec`,
      wordCount: (count: number) => `${count} words`,
      demoPreviewReason:
        "Sample preview mode illustrates speaking transfer feedback only. It does not represent an independent attempt or mastery evidence.",
      templateAlertText: (phrases: readonly string[]) =>
        `Memorized cliché detected: ${phrases.join(", ")}. Use natural spoken signposts and give a direct claim with concrete examples.`,
      signalLabel: {
        fluencyCohesion: "Fluency & Cohesion",
        lexicalTransfer: "Lexical Transfer",
        syntacticVariety: "Syntactic Variety",
        durationCompliance: "Duration Compliance",
      } as Readonly<Record<IeltsSpeakingSignalKey, string>>,
      signalRating: {
        strong: "Strong",
        developing: "Developing",
        needs_work: "Needs Work",
      } as Readonly<Record<IeltsSpeakingSignalRating, string>>,
      evidenceQuotesHeading: "Transcript Evidence Quotes & Refinements",
      matchedExpressionPrefix: "Matched expression: ",
      upgradeRewritePrefix: "More natural phrasing: ",
      avoidWrittenHeading: "Stiff written connectors to avoid in speech:",
    },
  },
} as const;

export type IeltsCopy = (typeof IELTS_COPY)[OpeningLocale];

export function getIeltsCopy(locale: OpeningLocale = "zh"): IeltsCopy {
  return IELTS_COPY[locale === "en" ? "en" : "zh"];
}

/* -------------------------------------------------------------------------- */
/* English Presentation Helpers for Domain/Fixture-Generated Chinese Strings  */
/* -------------------------------------------------------------------------- */

const TEMPLATE_ADVICE_EN: Readonly<Record<string, string>> = {
  "with the rapid development of":
    "Drop the generic memorized opening and name the concrete policy tension directly.",
  "every coin has two sides":
    "Replace the cliché proverb with the exact trade-off, such as short-term speed versus long-term cost.",
  "it is a double-edged sword":
    "Avoid universal metaphors; state the specific benefits and drawbacks directly.",
  "there is no denying the fact that":
    "Remove the padded filler stem and state the core premise directly.",
  "a heated debate has been sparked":
    "Use topic-specific wording that shows what each side actually prioritizes.",
  "nowadays, more and more people":
    "Avoid generic openings and specify the affected commuters, groups, or urban trend.",
  "as far as i am concerned":
    "Use a concise stance marker such as \"I contend that\" or \"In my view\".",
  "last but not least":
    "Use a logical transition that signals the relationship (e.g., \"Equally important\" or \"Beyond immediate cost\").",
  "in a nutshell":
    "Too colloquial for an academic conclusion; prefer \"Ultimately\" or \"In conclusion\".",
  "from where i stand":
    "Use a more objective academic stance frame rather than conversational filler.",
};

const FIXTURE_TARGET_LABELS_EN: Readonly<Record<string, string>> = {
  "ielts-target-collocations": "Precise Urban Transport & Fiscal Collocations",
  "ielts-target-syntax": "Concessive & Non-Defining Relative Clauses",
  "ielts-target-cohesion": "Causal Referencing & Formal Conclusion",
  "ielts-target-counterargument": "Counterargument Concession & Induced-Demand Mechanism",
};

const FIXTURE_TARGET_GUIDANCE_EN: Readonly<Record<string, string>> = {
  "ielts-target-collocations":
    "Replace vague Draft 1 phrases such as \"very important\" and \"good for\" with precise urban infrastructure collocations.",
  "ielts-target-syntax":
    "Use a \"While...\" concessive clause for short-term benefits, followed by a \"which...\" non-defining clause highlighting long-term drawbacks.",
  "ielts-target-cohesion":
    "Replace informal transitions such as \"In a nutshell\" with \"Consequently\" or \"Ultimately\" for tighter logical flow.",
  "ielts-target-counterargument":
    "Acknowledge outer-suburban commuting constraints first, then complete the rebuttal with induced traffic demand and feeder buses.",
};

const FIXTURE_SPAN_DIAGNOSIS_EN: Readonly<Record<string, string>> = {
  "d1-tr-1":
    "Captures the right intuition, but lacks a clear causal mechanism and a response to suburban transit gaps.",
  "d1-cc-1":
    "\"In a nutshell\" sounds too informal for an academic conclusion and weakens register control.",
  "d1-lr-1":
    "A memorized opening paired with vague modifiers (\"very important\") reduces lexical precision and naturalness.",
  "d1-gra-1":
    "\"There will be\" creates a flat clause structure; using a gerund subject with a stronger verb tightens expression.",
  "d2-tr-1":
    "Upgrades Draft 1's intuition into an explicit transport-economics mechanism and follows up with a feeder-bus solution.",
  "d2-cc-1":
    "Builds directly on the preceding capacity point to form a clear causal chain instead of mechanical \"Firstly / Secondly\" signposts.",
  "d2-lr-1":
    "Replaces Draft 1's vague \"good for urban development\" with precise fiscal and environmental phrasing.",
  "d2-lr-2":
    "Uses accurate verb-noun collocations naturally while avoiding repetitive general modifiers.",
  "d2-gra-1":
    "Combines a concessive clause with a non-defining relative clause to contrast short-term relief with long-term reversal.",
};

const FIXTURE_CRITERION_SUMMARY_EN: Readonly<Record<string, string>> = {
  "立场清楚但反方段偏简略，未解释道路再次拥堵的背后机制。":
    "Position is clear, but the counterargument is brief and does not explain why widened roads congest again.",
  "分段合理，但结尾使用偏口语套语，段间逻辑张力偏弱。":
    "Paragraphing is sensible, though the conclusion uses an informal cliché and inter-paragraph logic could be tighter.",
  "开头落入高频模板套话，正文重复出现 very important / good for。":
    "Opens with a memorized cliché and repeats vague expressions such as \"very important\" and \"good for\".",
  "基础主从句准确，但句式节奏偏平，缺少精准让步与嵌套修饰。":
    "Basic clauses are accurate, yet sentence rhythm is flat and lacks concessive or nested modifiers.",
  "全程紧扣公共预算分配权衡，反方让步与接驳补救方案完整自洽。":
    "Stays tightly focused on public budget trade-offs with a coherent counterargument and feeder-bus remedy.",
  "因果过渡与段尾回扣紧密，整体阅读阻力低且不依赖机械序数词。":
    "Causal transitions and paragraph wrap-ups flow smoothly without relying on mechanical ordinal markers.",
  "已完全清除模板开篇，三组核心学术搭配均准确落地且语域统一。":
    "Eliminates memorized openings and applies all three core academic collocations accurately in a consistent register.",
  "让步从句与非限定修饰运用稳健，长短句交替控制良好。":
    "Uses concessive and non-defining clauses accurately with well-paced variation in sentence length.",
  "内容偏离题干核心主题（与题干关键词零重合），任务回应与综合估分已按偏题封顶。":
    "Off-topic relative to the prompt's core terms; Task Response and overall band are capped accordingly.",
  "论证与题干核心主题关联薄弱，任务回应分数已受限。":
    "Weak alignment with the prompt's core topic; Task Response score is limited.",
  "立场一贯且兼顾反方权衡，任务回应充分。":
    "Maintains a consistent stance while addressing counterarguments thoroughly.",
  "立场明确，但反方回应与例证展开仍有提升空间。":
    "Stance is clear, though counterarguments and supporting examples can be developed further.",
  "段落中心突出，逻辑指代自然流畅。":
    "Paragraphs have clear central ideas with natural logical referencing.",
  "段落结构清楚，可通过更精准的因果与对照指代减少生硬衔接。":
    "Paragraph structure is clear; sharper causal and contrastive referencing would smooth transitions.",
  "存在模板套话，需替换为具体贴题的学术搭配。":
    "Contains memorized clichés that should be replaced with topic-specific academic collocations.",
  "学术搭配自然准确，有效避免了低效重复。":
    "Academic collocations are natural and precise, avoiding vague repetition.",
  "词汇基本达意，可进一步用精准搭配替换泛化表达。":
    "Vocabulary conveys meaning clearly; more precise collocations can replace general expressions.",
  "复合句与让步结构控制稳健，标点准确。":
    "Complex and concessive structures are well controlled with accurate punctuation.",
  "基础句法准确，建议增加让步与因果复合结构丰富节奏。":
    "Core grammar is accurate; adding concessive and causal complex clauses will improve variety.",
};

const DETERMINISTIC_SPAN_DIAGNOSIS_EN: Readonly<Record<string, string>> = {
  "当前作答未覆盖题干核心主题词，疑似偏题；任务回应与综合估分已按偏题规则封顶，请紧扣题干争议重写作答。":
    "Does not cover core prompt terms and appears off-topic; Task Response and overall band are capped. Rewrite directly around the prompt issue.",
  "当前作答与题干主题词汇重合度极低，疑似跑题或泛谈，任务回应分数已受限。":
    "Very low lexical overlap with the prompt topic; Task Response is capped until the argument addresses the prompt directly.",
  "核心立场与反方权衡已落地，论证不再停留在单边泛谈。":
    "Core stance and counterargument trade-offs are grounded rather than one-sided.",
  "该段论证可进一步回应反方前提（如短期道路扩容的边际效益递减），增强立场深度。":
    "Address the opposing premise (such as diminishing returns of short-term road widening) to deepen Task Response.",
  "段内因果与对照指代衔接自然，推进节奏清晰。":
    "Causal and contrastive referencing links ideas naturally with clear progression.",
  "句间逻辑过渡偏依赖平铺连接，可用指代回指（this shift / consequently）收紧段落主线。":
    "Sentence links feel flat; tighten cohesion with referring expressions such as \"this shift\" or \"consequently\".",
  "已有效迁移精准学术搭配，用词具体且语域得体。":
    "Precise academic collocations transferred effectively with appropriate register.",
  "建议将笼统形容词替换为具体城市交通学术搭配（如 alleviate chronic congestion / per-capita emissions）。":
    "Replace general modifiers with specific urban-transport collocations (e.g., \"alleviate chronic congestion\", \"per-capita emissions\").",
  "让步从句与非限定修饰结构运用准确，句式层次更丰富。":
    "Concessive and non-defining structures are used accurately, adding syntactic range.",
  "简单句与并列句偏多，建议加入 While/Although 让步结构或非限定定语从句提升句法控制。":
    "Relies heavily on simple or compound clauses; add \"While / Although\" concessions or non-defining relative clauses.",
};

const DEFAULT_AVOID_WRITTEN_EN: Readonly<Record<string, string>> = {
  "Furthermore / Moreover（口语中显得像背作文，改用 On top of that / Another factor is）":
    "Furthermore / Moreover (sounds memorized in speech; prefer \"On top of that\" or \"Another factor is\")",
  "In conclusion（口语收束更自然用 So overall / Taken together）":
    "In conclusion (prefer natural spoken wrap-ups such as \"So overall\" or \"Taken together\")",
  "Every coin has two sides（套话谚语，直接说出具体权衡点）":
    "Every coin has two sides (cliché proverb; state the concrete trade-off directly)",
};

export function formatWritingPromptTaskType(label: string, locale: OpeningLocale): string {
  if (locale !== "en" || !CJK_RE.test(label)) return label;
  if (label === "Academic Writing Task 2 · 观点论证") {
    return "Academic Writing Task 2 · Opinion Essay";
  }
  return label.replace(/·\s*观点论证/u, "· Opinion Essay");
}

export function formatWritingPromptTitle(
  titleZh: string,
  promptId: string,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(titleZh)) return titleZh;
  if (
    promptId === "ielts-task2-urban-rail-funding" ||
    titleZh === "城市公共预算：优先投资轨道交通，还是继续拓宽公路？"
  ) {
    return "Urban Public Budgets: Prioritize Rail Transit or Expand Roads?";
  }
  return titleZh;
}

export function formatDraftLabel(
  label: string,
  sheetMode: "draft1" | "draft2",
  locale: OpeningLocale,
): string {
  if (locale !== "en") return label;
  if (label === "一稿") return "Draft 1";
  if (label === "二稿") return "Draft 2";
  if (!CJK_RE.test(label)) return label;
  return sheetMode === "draft1" ? "Draft 1" : "Draft 2";
}

export function formatTemplateHitAdvice(
  hit: IeltsMemorizedTemplateHit,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(hit.advice)) return hit.advice;
  return (
    TEMPLATE_ADVICE_EN[hit.phrase.toLowerCase()] ??
    "Replace this memorized template phrase with topic-specific wording."
  );
}

export function formatUpgradeTargetLabel(
  target: Pick<IeltsUpgradeTarget, "id" | "label" | "category"> | Pick<IeltsUpgradeTransferItem, "targetId" | "label" | "category">,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(target.label)) return target.label;
  const id = "id" in target ? target.id : target.targetId;
  return FIXTURE_TARGET_LABELS_EN[id] ?? IELTS_COPY.en.writing.upgradeCategory[target.category];
}

export function formatUpgradeTargetGuidance(
  target: Pick<IeltsUpgradeTarget, "id" | "guidance" | "targetPatterns">,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(target.guidance)) return target.guidance;
  const mapped = FIXTURE_TARGET_GUIDANCE_EN[target.id];
  if (mapped) return mapped;
  return target.targetPatterns.length > 0
    ? `Apply target expressions naturally in context: ${target.targetPatterns.join(", ")}.`
    : "Revise the relevant paragraph with topic-specific wording and structure.";
}

export function formatWritingCriterionSummary(
  code: IeltsCriterion,
  assessment: IeltsCriterionAssessment,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(assessment.summary)) return assessment.summary;
  return (
    FIXTURE_CRITERION_SUMMARY_EN[assessment.summary] ??
    `${IELTS_COPY.en.writing.criterionFocus[code]} (Band ${assessment.band.toFixed(1)}).`
  );
}

export function formatWritingSpanDiagnosis(
  span: IeltsSpanEvidence,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(span.diagnosis)) return span.diagnosis;
  if (FIXTURE_SPAN_DIAGNOSIS_EN[span.id]) return FIXTURE_SPAN_DIAGNOSIS_EN[span.id]!;
  if (DETERMINISTIC_SPAN_DIAGNOSIS_EN[span.diagnosis]) {
    return DETERMINISTIC_SPAN_DIAGNOSIS_EN[span.diagnosis]!;
  }
  const templateMatch = span.diagnosis.match(/^检测到高频模板表达（(.+)），/u);
  if (templateMatch?.[1]) {
    return `Detected memorized cliché ("${templateMatch[1]}"), lowering lexical originality and register naturalness.`;
  }
  return `Review this excerpt for ${IELTS_COPY.en.writing.criterionFocus[span.criterion].toLowerCase()}.`;
}

export function formatWritingDisqualificationReason(
  reason: string | undefined,
  locale: OpeningLocale,
): string | undefined {
  if (!reason || locale !== "en" || !CJK_RE.test(reason)) return reason;
  if (reason.includes("请先提交至少一段写作正文")) {
    return "Submit at least one English paragraph before evaluating your revision.";
  }
  if (reason.includes("请先提交含英文正文的一稿")) {
    return "Provide a Draft 1 baseline containing English prose before verifying cross-draft transfer.";
  }
  if (reason.includes("同一题目下") || reason.includes("题目版本")) {
    return "Cross-draft transfer requires advancing a revision under the same prompt.";
  }
  if (reason.includes("未配置目标迁移项")) {
    return "No upgrade targets are configured for this prompt, so this remains practice feedback.";
  }
  if (reason.includes("偏题")) {
    return "The essay does not substantively address the prompt's core debate and counts as practice feedback only.";
  }
  if (reason.includes("缺少实质性句法或内容改写")) {
    return "The revision lacks substantive syntactic or content changes from Draft 1 and remains practice feedback.";
  }
  if (reason.includes("低信息量重复填充")) {
    return "Detected low-information repetitive filler; downgraded to practice feedback only.";
  }
  if (reason.includes("机械关键词拼贴")) {
    return "Detected mechanical keyword pasting outside complete argument clauses; downgraded to practice feedback only.";
  }
  if (reason.includes("模板套话堆砌")) {
    return "Detected memorized cliché stuffing; replace with original topic-specific phrasing for verified evidence.";
  }
  if (reason.includes("出现回退")) {
    return "Some target dimensions regressed relative to Draft 1; resolve regressions before formal verification.";
  }
  return "Cross-draft transfer criteria are not yet satisfied; this remains practice feedback.";
}

export function formatWritingEpistemicReason(
  receipt: IeltsRubricReceipt,
  effectiveStatus: IeltsEpistemicStatus,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(receipt.epistemicReason)) return receipt.epistemicReason;
  if (effectiveStatus === "rubric_verified_evidence") {
    return receipt.evidenceSource === "unassisted_fresh_prompt_transfer"
      ? "Independent fresh-prompt transfer completed with no memorized clichés; confirmed as rubric-verified evidence."
      : "Independent multi-draft revision completed with core upgrade targets transferred; confirmed as rubric-verified evidence.";
  }
  if (receipt.evidenceSource === "assisted_revision" && receipt.epistemicReason.includes("提示或脚手架辅助")) {
    return IELTS_COPY.en.writing.assistedFallbackNotice;
  }
  const wordGateMatch = receipt.epistemicReason.match(/有效词数为\s*(\d+)\s*词，低于独立复核门槛（(\d+)\s*词）/u);
  if (wordGateMatch) {
    return `Current word count is ${wordGateMatch[1]} words, below the independent verification threshold (${wordGateMatch[2]} words). Recorded as practice feedback.`;
  }
  if (receipt.epistemicReason.includes("单稿初评")) {
    return "Single-draft initial critique identifies revision priorities and does not count toward mastery. Complete an independent Draft 2 transfer to unlock rubric-verified evidence.";
  }
  if (receipt.epistemicReason.includes("尚未达到跨草稿迁移确认标准")) {
    return "Current revision has not yet met cross-draft transfer verification criteria and remains practice feedback.";
  }
  return formatWritingDisqualificationReason(receipt.epistemicReason, locale) ?? receipt.epistemicReason;
}

export function formatTransferItemExplanation(
  item: IeltsUpgradeTransferItem,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(item.explanation)) return item.explanation;
  switch (item.status) {
    case "transferred":
      return item.revisedMatched.length > 0
        ? `Transferred into Draft 2 with ${item.revisedMatched.join(", ")}.`
        : "Target upgrade transferred into Draft 2.";
    case "memorized_cliche":
      return item.clicheHits.length > 0
        ? `Memorized cliché detected in Draft 2 (${item.clicheHits.join(" / ")}); replace with topic-specific expression.`
        : "Memorized cliché detected in Draft 2; replace with topic-specific expression.";
    case "regressed":
      return item.baselineMatched.length > 0
        ? `Target expression present in Draft 1 (${item.baselineMatched.join(" / ")}) was lost during revision; restore and refine it.`
        : "A weaker expression was introduced in Draft 2 without upgrading to the target structure.";
    case "pending":
      if (item.explanation.includes("机械拼贴")) {
        return "Detected isolated target phrases without full argumentative context; weave them into complete clauses.";
      }
      if (item.explanation.includes("未作实质性改写")) {
        return "The sentence containing the target expression was not substantively revised from Draft 1.";
      }
      if (item.explanation.includes("重复")) {
        return "Overlaps with already-credited transfer evidence; apply another target expression in a distinct context.";
      }
      if (item.explanation.includes("同一题目")) {
        return "Cross-draft transfer requires advancing revisions under the same prompt.";
      }
      return "Target expression not yet observed in Draft 2; revise the relevant paragraph to incorporate it.";
  }
}

export function formatSpeakingScopeNote(note: string, locale: OpeningLocale): string {
  if (locale !== "en" || !CJK_RE.test(note)) return note;
  return "Based on spoken transcript and duration only. Does not assess pronunciation or acoustic fluency, and does not constitute an official Speaking Band score.";
}

export function formatSpeakingFollowUpHint(
  seed: IeltsSpeakingPart3Seed,
  locale: OpeningLocale,
): string {
  if (locale !== "en") return seed.followUpQuestionZh;
  return `Respond naturally in ${seed.timeWindowSeconds.min}–${seed.timeWindowSeconds.max} sec, presenting your core claim and a balanced counterargument.`;
}

export function formatSpeakingBridgeCue(
  cue: string,
  index: number,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(cue)) return cue;
  if (cue.startsWith("直接亮明核心判断：")) {
    if (cue.includes("轨道交通")) {
      return "State your core claim directly: prioritizing high-capacity urban rail delivers stronger long-term fiscal and environmental returns than endless road widening.";
    }
    return "State your core position directly right at the start.";
  }
  if (cue.startsWith("给出因果展开：")) {
    if (cue.includes("高峰拥堵") || cue.includes("人均排放")) {
      return "Explain the causal payoff: rail moves far more commuters without claiming extra urban land, alleviating chronic congestion and lowering per-capita emissions.";
    }
    return "Develop the causal reasoning with a concrete real-world mechanism.";
  }
  if (cue.startsWith("自然带出让步视角：") || cue.includes("让步视角")) {
    if (cue.includes("接驳巴士") || cue.includes("远郊")) {
      return "Add a natural concession: outer-suburban residents still rely on cars in the short term, so frequent feeder buses are essential for the last mile.";
    }
    return "Introduce a balanced concession (\"Admittedly...\" / \"That said...\") to add depth.";
  }
  return `Speaking cue ${index + 1}`;
}

export function formatSpeakingEpistemicReason(
  receipt: IeltsSpeakingFeedbackReceipt,
  seed: IeltsSpeakingPart3Seed,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(receipt.epistemicReason)) return receipt.epistemicReason;
  const { min, max } = seed.timeWindowSeconds;
  const windowLabel = `${min}–${max} sec`;
  const totalTargets =
    receipt.transferredCollocations.length + receipt.pendingCollocations.length;

  if (receipt.masteryQualified) {
    return `Completed independently within ${windowLabel} using ${receipt.transferredCollocations.length} target collocations; confirmed as spoken transcript transfer evidence (excludes pronunciation scoring).`;
  }
  if (receipt.wordCount === 0) {
    return "Enter a spoken retelling or English transcript before generating feedback.";
  }
  if (receipt.assisted) {
    return "This retelling referenced the writing draft or hints and counts as transcript practice feedback only, not toward mastery.";
  }
  if (receipt.evaluationContext?.writingReceiptEligible === false) {
    return "Complete verified cross-draft transfer on the source writing task first; recorded as transcript practice feedback only.";
  }
  if (receipt.paceStatus === "invalid_duration") {
    return `Duration is missing or invalid, so the ${windowLabel} window cannot be verified. Recorded as transcript practice feedback only.`;
  }
  if (receipt.paceStatus === "too_short") {
    return `Duration (${receipt.durationSeconds} sec) is under the ${windowLabel} target window. Recorded as transcript practice feedback only.`;
  }
  if (receipt.paceStatus === "over_time") {
    return `Duration (${receipt.durationSeconds} sec) exceeds the ${windowLabel} target window. Tighten your response and retry.`;
  }
  if (totalTargets === 0) {
    return "No target spoken collocations are configured for this card; recorded as transcript practice feedback only.";
  }
  if (receipt.epistemicReason.includes("孤立拼贴")) {
    return "Detected isolated target phrases outside full spoken clauses; weave them into natural sentences before re-evaluating.";
  }
  if (receipt.epistemicReason.includes("模板套话") || receipt.epistemicReason.includes("重复填充")) {
    return "Detected memorized clichés or repetitive filler; recorded as transcript practice feedback only, not toward mastery.";
  }
  if (receipt.epistemicReason.includes("书面连接词")) {
    return "Detected stiff written connectors (e.g., \"Furthermore\" / \"In conclusion\"); switch to natural spoken transitions and re-evaluate.";
  }
  if (receipt.epistemicReason.includes("有效词数为")) {
    return `Current transcript has ${receipt.wordCount} words, below the ${windowLabel} speaking depth threshold (75 words). Recorded as transcript practice feedback.`;
  }
  const required = Math.min(2, totalTargets);
  return `Matched ${receipt.transferredCollocations.length}/${totalTargets} target collocations (at least ${required} required); recorded as transcript practice feedback only.`;
}

export function formatSpeakingSignalNote(
  signal: IeltsSpeakingTranscriptSignal,
  receipt: IeltsSpeakingFeedbackReceipt,
  seed: IeltsSpeakingPart3Seed,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(signal.note)) return signal.note;
  const { min, max } = seed.timeWindowSeconds;
  const windowLabel = `${min}–${max} sec`;
  const totalTargets =
    receipt.transferredCollocations.length + receipt.pendingCollocations.length;

  switch (signal.key) {
    case "fluencyCohesion":
      if (signal.note.includes("书面语连接词")) {
        return "Stiff written connectors appeared; switch to natural spoken signposts like \"That said\" or \"On top of that\".";
      }
      if (signal.note.includes("具备清晰")) {
        return "Uses clear spoken signposts and balanced progression (does not measure acoustic pauses).";
      }
      return "Add spoken signposts such as \"Personally\", \"That said\", or \"For instance\" to guide rhythm.";
    case "lexicalTransfer":
      if (totalTargets === 0) {
        return "No target collocations configured; recording general vocabulary use only.";
      }
      if (signal.note.includes("孤立词组拼贴")) {
        return "Detected isolated phrase pasting; integrate target expressions into complete spoken clauses.";
      }
      if (receipt.transferredCollocations.length > 0) {
        return `Transferred ${receipt.transferredCollocations.length}/${totalTargets} active collocations from Draft 2.`;
      }
      return `No target collocations matched yet (0/${totalTargets}); aim to weave at least 2 naturally into your next attempt.`;
    case "syntacticVariety":
      if (signal.note.includes("自然运用了")) {
        return "Uses concessive or causal clauses (\"While\" / \"Whereas\" / \"Because\") naturally for spoken variety.";
      }
      return "Sentence structure is fairly flat; add \"While\" or \"Even though\" clauses to build contrast.";
    case "durationCompliance":
      if (receipt.paceStatus === "invalid_duration") {
        return `Invalid duration; record a valid timed attempt within ${windowLabel}.`;
      }
      if (receipt.paceStatus === "on_target") {
        return `Spoke for ${receipt.durationSeconds} sec, right inside the ${windowLabel} target window.`;
      }
      if (receipt.paceStatus === "too_short") {
        return `Spoke for ${receipt.durationSeconds} sec, below the ${min} sec minimum; develop your example further.`;
      }
      return `Spoke for ${receipt.durationSeconds} sec, above the ${max} sec cap; wrap up more concisely.`;
  }
}

export function formatSpeakingQuoteDiagnosis(
  item: IeltsSpeakingEvidenceQuote,
  receipt: IeltsSpeakingFeedbackReceipt,
  seed: IeltsSpeakingPart3Seed,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(item.diagnosis)) return item.diagnosis;
  const { min, max } = seed.timeWindowSeconds;
  if (item.signal === "lexicalTransfer") {
    if (item.matchedExpression) {
      return `Naturally transferred target expression ("${item.matchedExpression}") into spoken argument.`;
    }
    if (item.diagnosis.includes("孤立拼贴")) {
      return "Detected isolated target phrases only; weave them into complete spoken sentences.";
    }
    return "No target active collocations matched yet; try working core Draft 2 collocations naturally into speech.";
  }
  if (item.diagnosis.includes("书面连接词")) {
    return "Contains stiff written connectors (such as \"Furthermore\" / \"In conclusion\"); prefer \"That said\" or \"On top of that\".";
  }
  if (item.diagnosis.includes("开头直接切入")) {
    return "Opens directly with the policy trade-off using clear spoken signposts within the target time window.";
  }
  if (receipt.paceStatus === "too_short") {
    return `Response is too short (under ${min} sec); add a concrete commuter or city perspective to expand your point.`;
  }
  if (receipt.paceStatus === "invalid_duration") {
    return `No valid speaking duration recorded; time yourself within ${min}–${max} sec and retry.`;
  }
  return "Link both sides of your argument with spoken signposts such as \"Personally\", \"That said\", or \"For instance\".";
}

export function formatSpeakingQuoteRewrite(
  item: IeltsSpeakingEvidenceQuote,
  receipt: IeltsSpeakingFeedbackReceipt,
  locale: OpeningLocale,
): string {
  if (locale !== "en" || !CJK_RE.test(item.upgradeRewrite)) return item.upgradeRewrite;
  if (item.upgradeRewrite.includes("尚未用到的表达") && receipt.pendingCollocations.length > 0) {
    return `In your next round, try weaving in remaining target phrases: ${receipt.pendingCollocations.slice(0, 2).join(", ")}.`;
  }
  if (item.upgradeRewrite.includes("可尝试在完整从句中自然带出") && receipt.pendingCollocations.length > 0) {
    return `Try weaving these naturally into a full clause: ${receipt.pendingCollocations.slice(0, 2).join(", ")}.`;
  }
  if (item.upgradeRewrite.includes("继续保持")) {
    return "Keep integrating precise collocations into natural spoken sentences without sounding memorized.";
  }
  return item.upgradeRewrite;
}

export function formatAvoidWrittenPhrase(phrase: string, locale: OpeningLocale): string {
  if (locale !== "en" || !CJK_RE.test(phrase)) return phrase;
  return DEFAULT_AVOID_WRITTEN_EN[phrase] ?? phrase;
}
