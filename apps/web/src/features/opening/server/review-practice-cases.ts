import "server-only";

export type ReviewPracticeStage = "core" | "followup";

export type ReviewPracticeCaseKind =
  | "multi_fix"
  | "no_change_needed"
  | "insufficient_evidence"
  | "both_valid";

export type ReviewClaimVerdict = "supported" | "contradicted" | "insufficient";

export type ReviewClaimAction = "keep" | "revise" | "accept_both" | "abstain";

export type ReviewSourcePermission = "readable" | "revoked" | "excluded";

export type ReviewSourceVersionState = "latest" | "stale";

export type ReviewBilingualText = {
  zh: string;
  en: string;
};

export type ReviewPracticePublicSource = {
  sourceId: string;
  title: ReviewBilingualText;
  version: string;
  latestReadableVersion: string | null;
  permission: ReviewSourcePermission;
  versionState: ReviewSourceVersionState;
  locator: string;
  excerpt: ReviewBilingualText;
  publishedAt: string;
};

export type ReviewPracticeServerSource = ReviewPracticePublicSource & {
  /** Server-only origin identity used to collapse paraphrases from the same underlying document. */
  originKey: string;
};

export type ReviewPracticePublicClaim = {
  claimId: string;
  excerpt: ReviewBilingualText;
  draftCitationHint: ReviewBilingualText | null;
};

export type ReviewPracticeServerClaim = ReviewPracticePublicClaim & {
  expectedVerdict: ReviewClaimVerdict;
  expectedActions: readonly ReviewClaimAction[];
  requiresLocator: boolean;
  acceptableSourceIds: readonly string[];
  minIndependentOrigins?: number;
  explanation: ReviewBilingualText;
};

export type ReviewPracticePublicCase = {
  caseId: string;
  stage: ReviewPracticeStage;
  title: ReviewBilingualText;
  context: ReviewBilingualText;
  draftBody: ReviewBilingualText;
  claims: readonly ReviewPracticePublicClaim[];
  sources: readonly ReviewPracticePublicSource[];
};

export type ReviewPracticeServerCase = {
  caseId: string;
  stage: ReviewPracticeStage;
  caseKind: ReviewPracticeCaseKind;
  title: ReviewBilingualText;
  context: ReviewBilingualText;
  draftBody: ReviewBilingualText;
  claims: readonly ReviewPracticeServerClaim[];
  sources: readonly ReviewPracticeServerSource[];
};

const SERVER_REVIEW_PRACTICE_CASES: readonly ReviewPracticeServerCase[] = [
  {
    caseId: "reading-room-hours-handover",
    stage: "core",
    caseKind: "multi_fix",
    title: {
      zh: "阅览室延时开放交接稿",
      en: "Reading Room Extended-Hours Handover Draft",
    },
    context: {
      zh: "服务台晚班同学起草了秋季阅览室延时开放交接通知，请对照附带资料逐条核对后再决定能否签发。",
      en: "An evening desk shift drafted this extended-hours handover notice. Check each claim against the attached sources before release.",
    },
    draftBody: {
      zh: "自下周一起，三楼自习阅览室进入秋季延时运行：工作日与周六 22:20 启动清场广播，西门刷卡通道维持开放至 22:40。已有两份独立调查一致证实，周日闭馆时间同样延至 23:30。延时开放期间（21:30 后），校外访客凭身份证登记即可照常入馆自习。另外，期中考试周东区二楼研讨间通宵开放且免预约，沿用旧版试运行排班表执行。",
      en: "Starting Monday, the 3F reading room enters autumn extended hours: weekday and Saturday clearing announcements begin at 22:20, with West Gate card access open until 22:40. Two independent surveys agree that Sunday closing is also extended to 23:30. During extended hours (after 21:30), external visitors may still enter by registering an ID card. In addition, East Wing 2F study rooms stay open overnight without booking during midterms under the pilot schedule.",
    },
    claims: [
      {
        claimId: "rr-c1",
        excerpt: {
          zh: "工作日与周六 22:20 启动清场广播，西门刷卡通道维持开放至 22:40。",
          en: "Weekday and Saturday clearing announcements start at 22:20, and West Gate card access stays open until 22:40.",
        },
        draftCitationHint: {
          zh: "草稿参考：后勤安保备忘",
          en: "Draft note: Facilities security memo",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["rr-src-sec-v1"],
        explanation: {
          zh: "后勤安保备忘 v1 p.1 原文明示工作日及周六 22:20 启动清场广播、西门刷卡通道开放至 22:40，原句准确应保留。",
          en: "The facilities security memo (v1 p.1) directly states the 22:20 announcement and 22:40 West Gate access; keep this sentence.",
        },
      },
      {
        claimId: "rr-c2",
        excerpt: {
          zh: "已有两份独立调查一致证实，周日闭馆时间同样延至 23:30。",
          en: "Two independent surveys agree that Sunday closing is also extended to 23:30.",
        },
        draftCitationHint: {
          zh: "草稿参考：校园动态帖 A、校园动态帖 B",
          en: "Draft note: Campus Post A and Campus Post B",
        },
        expectedVerdict: "contradicted",
        expectedActions: ["revise"],
        requiresLocator: true,
        acceptableSourceIds: ["rr-src-lib-v2"],
        explanation: {
          zh: "两则校园动态帖实为同一份学生会座谈纪要的同源转述（仅计 1 份独立来源且只是讨论建议），且与馆务正式通知 v2 p.2“周日维持 21:30 闭馆”直接相悖，应按馆务通知修改。",
          en: "Both campus posts paraphrase the same Student Union meeting minutes (1 independent origin, merely a suggestion), and they directly contradict the official library notice (v2 p.2), which keeps Sunday closing at 21:30.",
        },
      },
      {
        claimId: "rr-c3",
        excerpt: {
          zh: "延时开放期间（21:30 后），校外访客凭身份证登记即可照常入馆自习。",
          en: "During extended hours (after 21:30), external visitors may still enter by registering an ID card.",
        },
        draftCitationHint: {
          zh: "草稿参考：馆务正式通知",
          en: "Draft note: Official library notice",
        },
        expectedVerdict: "contradicted",
        expectedActions: ["revise"],
        requiresLocator: true,
        acceptableSourceIds: ["rr-src-lib-v2"],
        explanation: {
          zh: "馆务正式通知 v2 p.2 明确规定 21:30 后仅限本校师生刷卡入内，暂停校外访客入馆，原句与正式规定相悖，需要修改。",
          en: "The official library notice (v2 p.2) specifies that access after 21:30 is limited to campus cardholders and pauses external visitor entry.",
        },
      },
      {
        claimId: "rr-c4",
        excerpt: {
          zh: "期中考试周东区二楼研讨间通宵开放且免预约，沿用旧版试运行排班表执行。",
          en: "East Wing 2F study rooms stay open overnight without booking during midterms under the pilot schedule.",
        },
        draftCitationHint: {
          zh: "草稿参考：旧版试运行排班表 v1",
          en: "Draft note: Pilot schedule draft v1",
        },
        expectedVerdict: "insufficient",
        expectedActions: ["abstain"],
        requiresLocator: false,
        acceptableSourceIds: [],
        explanation: {
          zh: "所引旧版试运行排班表 v1 权限已撤回且版本过期，当前可读资料中未载明期中研讨间通宵开放安排，应标为依据不足并暂不签发。",
          en: "The cited v1 pilot schedule is revoked and stale, and no current readable source covers midterm overnight study rooms; mark as insufficient evidence and hold release.",
        },
      },
    ],
    sources: [
      {
        sourceId: "rr-src-lib-v2",
        title: {
          zh: "馆务正式通知《秋季阅览室延时开放通知》",
          en: "Official Library Notice: Autumn Extended Hours",
        },
        version: "v2",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "latest",
        locator: "p.2",
        publishedAt: "2026-11-18",
        originKey: "origin-lib-notice-v2",
        excerpt: {
          zh: "周一至周六三楼自习阅览室闭馆时间延至 22:30，周日维持 21:30 闭馆。21:30 后延时时段仅限本校师生刷卡入内，暂停校外访客登记入馆。",
          en: "Mon–Sat closing for the 3F reading room extends to 22:30; Sunday remains at 21:30. After 21:30, entry is restricted to campus cardholders and external visitor registration is paused.",
        },
      },
      {
        sourceId: "rr-src-sec-v1",
        title: {
          zh: "后勤安保备忘《夜间清场与门禁排班》",
          en: "Facilities Security Memo: Night Clearing & Gate Roster",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-17",
        originKey: "origin-sec-memo-v1",
        excerpt: {
          zh: "工作日及周六 22:20 启动闭馆清场广播，西门刷卡通道维持开放至 22:40，供离馆师生通行。",
          en: "Clearing announcements run at 22:20 on weekdays and Saturdays; the West Gate card lane stays open until 22:40 for exiting patrons.",
        },
      },
      {
        sourceId: "rr-src-post-a",
        title: {
          zh: "校园动态帖 A《学生会座谈速记整理》",
          en: "Campus Post A: Student Union Forum Notes",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-13",
        originKey: "su-minutes-2026-11",
        excerpt: {
          zh: "整理自 11 月 12 日学生会座谈纪要：有同学在会上提议将周日阅览室闭馆试延至 23:30，等待馆方评估。",
          en: "Summarized from the Nov 12 Student Union minutes: students suggested piloting a 23:30 Sunday closing time pending library review.",
        },
      },
      {
        sourceId: "rr-src-post-b",
        title: {
          zh: "校园动态帖 B《自习室延时热点汇总》",
          en: "Campus Post B: Study Room Hours Roundup",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-14",
        originKey: "su-minutes-2026-11",
        excerpt: {
          zh: "转述 11 月 12 日学生会座谈纪要中的热点提案，提及周日闭馆拟延至 23:30 的讨论声音。",
          en: "Recaps the same Nov 12 Student Union minutes, repeating the proposal to extend Sunday closing to 23:30.",
        },
      },
      {
        sourceId: "rr-src-draft-v1",
        title: {
          zh: "旧版试运行排班表（附件已撤回）",
          en: "Pilot Schedule Draft (Attachment Revoked)",
        },
        version: "v1",
        latestReadableVersion: "v2",
        permission: "revoked",
        versionState: "stale",
        locator: "p.4",
        publishedAt: "2026-10-28",
        originKey: "origin-lib-draft-v1",
        excerpt: {
          zh: "该旧版附件权限已撤回，且已被新版通知替代，当前无法查阅正文。",
          en: "Access to this outdated attachment has been revoked and superseded by v2; its text cannot be read.",
        },
      },
    ],
  },
  {
    caseId: "lab-safety-handover",
    stage: "core",
    caseKind: "no_change_needed",
    title: {
      zh: "化学实验台夜间交接清单",
      en: "Chemistry Bench Overnight Handover Checklist",
    },
    context: {
      zh: "实验班轮值同学整理了夜间离台交接清单，请对照附带资料逐条核对后再决定处置方式。",
      en: "A lab shift compiled this overnight handover checklist. Check each claim against the attached manuals before deciding how to handle it.",
    },
    draftBody: {
      zh: "有机废液桶液位达到 80% 时须立即停用并张贴满瓶标签，禁止向非含氯桶内混入含氯溶剂。通风橱面风速每日交接复测，合格区间为 0.45–0.55 m/s。值班交接签字须在 21:00 前完成，并保留纸质台账备查。",
      en: "Stop filling an organic waste carboy once it reaches 80% capacity, apply a full-container label, and never mix chlorinated solvents into non-chlorinated waste. Recheck fume hood face velocity at handover within 0.45–0.55 m/s. Complete handover sign-off before 21:00 and keep the paper logbook.",
    },
    claims: [
      {
        claimId: "lab-c1",
        excerpt: {
          zh: "有机废液桶液位达到 80% 时须立即停用并张贴满瓶标签，禁止向非含氯桶内混入含氯溶剂。",
          en: "Stop filling an organic waste carboy at 80% capacity, apply a full-container label, and never mix chlorinated solvents into non-chlorinated waste.",
        },
        draftCitationHint: {
          zh: "草稿参考：废液处置操作规范 v3",
          en: "Draft note: Waste Disposal SOP v3",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["lab-src-sop-v3"],
        explanation: {
          zh: "废液处置操作规范 v3 p.3 逐项明确了 80% 停用阈值、满瓶标签与含氯分装要求，原句无误，无需改动。",
          en: "Waste Disposal SOP (v3 p.3) matches the 80% limit, full-container labeling, and chlorinated segregation rules; keep as written.",
        },
      },
      {
        claimId: "lab-c2",
        excerpt: {
          zh: "通风橱面风速每日交接复测，合格区间为 0.45–0.55 m/s。",
          en: "Recheck fume hood face velocity at daily handover within the 0.45–0.55 m/s range.",
        },
        draftCitationHint: {
          zh: "草稿参考：通风设备巡检记录要求 v2",
          en: "Draft note: Ventilation Inspection Guide v2",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["lab-src-vent-v2"],
        explanation: {
          zh: "通风设备巡检记录要求 v2 p.1 与原句完全一致，应保持原句不作无谓修改。",
          en: "Ventilation Inspection Guide (v2 p.1) confirms the daily check and 0.45–0.55 m/s target; keep unchanged.",
        },
      },
      {
        claimId: "lab-c3",
        excerpt: {
          zh: "值班交接签字须在 21:00 前完成，并保留纸质台账备查。",
          en: "Complete handover sign-off before 21:00 and retain the paper logbook.",
        },
        draftCitationHint: {
          zh: "草稿参考：实验室晚班值守细则 v1",
          en: "Draft note: Evening Lab Duty Rules v1",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["lab-src-roster-v1"],
        explanation: {
          zh: "实验室晚班值守细则 v1 p.2 明确要求 21:00 前签字交接并留存纸质台账，整份稿件均无需修改。",
          en: "Evening Lab Duty Rules (v1 p.2) explicitly requires sign-off before 21:00 and keeping the paper logbook; the whole draft needs no edits.",
        },
      },
    ],
    sources: [
      {
        sourceId: "lab-src-sop-v3",
        title: {
          zh: "《实验室废液处置操作规范》",
          en: "Laboratory Waste Disposal SOP",
        },
        version: "v3",
        latestReadableVersion: "v3",
        permission: "readable",
        versionState: "latest",
        locator: "p.3",
        publishedAt: "2026-11-10",
        originKey: "origin-lab-sop-v3",
        excerpt: {
          zh: "有机废液桶液位达 80% 时必须停用并粘贴满瓶标识；含氯有机溶剂须单独收集，严禁混入非含氯废液桶。",
          en: "Stop use and label as full once organic waste reaches 80% capacity; collect chlorinated solvents separately and never mix with non-chlorinated waste.",
        },
      },
      {
        sourceId: "lab-src-vent-v2",
        title: {
          zh: "《通风设备日常巡检要求》",
          en: "Daily Ventilation Inspection Guide",
        },
        version: "v2",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-05",
        originKey: "origin-lab-vent-v2",
        excerpt: {
          zh: "每晚交接班前复测通风橱操作口面风速，数值位于 0.45–0.55 m/s 区间为合格。",
          en: "Verify fume hood face velocity before each evening handover; readings between 0.45 and 0.55 m/s pass.",
        },
      },
      {
        sourceId: "lab-src-roster-v1",
        title: {
          zh: "《实验室晚班值守细则》",
          en: "Evening Lab Duty Rules",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.2",
        publishedAt: "2026-10-20",
        originKey: "origin-lab-roster-v1",
        excerpt: {
          zh: "晚班值守交接签字截止时间为 21:00，所有签字记录须以纸质台账形式留存备查。",
          en: "Evening duty handover sign-off must finish by 21:00, with signed entries retained in the paper logbook.",
        },
      },
    ],
  },
  {
    caseId: "course-credit-transfer",
    stage: "core",
    caseKind: "insufficient_evidence",
    title: {
      zh: "跨校选修学分认定交接说明",
      en: "Cross-Campus Credit Transfer Handover Note",
    },
    context: {
      zh: "教务助管起草了本学期跨校选修学分认定问答，请对照附带资料逐条核对后再决定能否签发。",
      en: "An academic affairs assistant drafted this credit-transfer FAQ. Check each claim against the attached sources before release.",
    },
    draftBody: {
      zh: "常规学期内，跨校通识选修课每学期最多认定 4 学分。2026 年暑期跨校课程学分认定上限放宽至 6 学分。跨院系实验类学分免除教务复审，由任课教师直接登记。",
      en: "During regular semesters, students may transfer up to 4 credits of cross-campus general electives. For summer 2026, the cross-campus cap increases to 6 credits. Inter-departmental lab credits skip registrar review and are entered directly by instructors.",
    },
    claims: [
      {
        claimId: "cc-c1",
        excerpt: {
          zh: "常规学期内，跨校通识选修课每学期最多认定 4 学分。",
          en: "During regular semesters, students may transfer up to 4 credits of cross-campus general electives.",
        },
        draftCitationHint: {
          zh: "草稿参考：本科教务选课指南 v2",
          en: "Draft note: Undergraduate Registration Guide v2",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["cc-src-guide-v2"],
        explanation: {
          zh: "本科教务选课指南 v2 p.5 仍为当前可读最新版本，明确常规学期通识选修最多认定 4 学分，应保留。",
          en: "Undergraduate Registration Guide (v2 p.5) is current and readable, confirming the 4-credit regular-semester cap.",
        },
      },
      {
        claimId: "cc-c2",
        excerpt: {
          zh: "2026 年暑期跨校课程学分认定上限放宽至 6 学分。",
          en: "For summer 2026, the cross-campus credit cap increases to 6 credits.",
        },
        draftCitationHint: {
          zh: "草稿参考：2024 联席纪要 v1（旧版）",
          en: "Draft note: 2024 Joint Memo v1 (stale)",
        },
        expectedVerdict: "insufficient",
        expectedActions: ["abstain"],
        requiresLocator: false,
        acceptableSourceIds: ["cc-src-guide-v2"],
        explanation: {
          zh: "仅有已过期的 2024 旧版联席纪要 v1，而 2026 新版 v2 尚未补充到位，无法确认今年暑期上限，应标为依据不足并暂不签发。",
          en: "Only the stale 2024 v1 memo is attached and v2 is missing; you cannot confirm the 2026 summer cap, so mark insufficient and abstain.",
        },
      },
      {
        claimId: "cc-c3",
        excerpt: {
          zh: "跨院系实验类学分免除教务复审，由任课教师直接登记。",
          en: "Inter-departmental lab credits skip registrar review and are entered directly by instructors.",
        },
        draftCitationHint: {
          zh: "草稿参考：院系实验补录细则附件",
          en: "Draft note: Department Lab Appendix",
        },
        expectedVerdict: "insufficient",
        expectedActions: ["abstain"],
        requiresLocator: false,
        acceptableSourceIds: [],
        explanation: {
          zh: "院系补录细则附件在当前学习空间已被排除引用、无法读取正文，不能据此确认免审口径，应暂不签发并补齐来源。",
          en: "The department appendix is excluded from this space and unreadable; hold release until a readable current policy is provided.",
        },
      },
    ],
    sources: [
      {
        sourceId: "cc-src-guide-v2",
        title: {
          zh: "《本科教务跨校选课指南》",
          en: "Undergraduate Cross-Campus Registration Guide",
        },
        version: "v2",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "latest",
        locator: "p.5",
        publishedAt: "2026-09-01",
        originKey: "origin-reg-guide-v2",
        excerpt: {
          zh: "常规春秋季学期内，每名本科生跨校通识选修课累计认定上限为 4 学分。",
          en: "In regular spring and autumn terms, each undergraduate may transfer up to 4 credits of cross-campus general electives.",
        },
      },
      {
        sourceId: "cc-src-memo-v1",
        title: {
          zh: "《2024 暑期联席纪要》（已过期，待补 v2）",
          en: "2024 Summer Joint Memo (Stale, awaiting v2)",
        },
        version: "v1",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "stale",
        locator: "p.2",
        publishedAt: "2024-05-12",
        originKey: "origin-summer-memo-v1",
        excerpt: {
          zh: "历史记录：2024 年暑期试点期间跨校选修上限为 6 学分；2026 年新版 v2 纪要尚未入库。",
          en: "Historical note: 2024 summer pilot allowed up to 6 credits; the 2026 v2 update has not been added yet.",
        },
      },
      {
        sourceId: "cc-src-appendix-excluded",
        title: {
          zh: "《院系实验学分补录细则》（已排除引用）",
          en: "Department Lab Credit Appendix (Excluded)",
        },
        version: "v1",
        latestReadableVersion: null,
        permission: "excluded",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-10-08",
        originKey: "origin-dept-appendix",
        excerpt: {
          zh: "该附件已被设为不参与当前引用，正文不可见。",
          en: "This attachment is excluded from citation in this space and its text is unavailable.",
        },
      },
    ],
  },
  {
    caseId: "seminar-attendance-policy",
    stage: "core",
    caseKind: "both_valid",
    title: {
      zh: "讨论班考勤与补交口径交接稿",
      en: "Seminar Attendance & Make-up Handover Draft",
    },
    context: {
      zh: "助教团队合并了两版课程说明草稿，请对照附带资料逐条核对每句表述与规则口径后再决定处置方式。",
      en: "TAs merged two syllabus drafts. Check each claim against the attached course documents before deciding how to handle it.",
    },
    draftBody: {
      zh: "若同学因病提前报备缺席 1 次并在 72 小时内补交 600 字读后评述，通知中写为“符合讨论班考勤达标条件”或“按补交替代口径计为达标”均可（须注明报备与补交前提）。未提前报备且缺席 3 次以上，仍可通过补交读后评述免扣考勤分。期中读书报告截止时间为第 10 周周五 20:00。",
      en: "If a student reports an illness in advance, misses 1 session, and submits a 600-word response within 72 hours, the notice may state either 'meets seminar attendance' or 'passes via the make-up path' (with the condition noted). Students with 3+ unexcused absences may still avoid attendance deductions by submitting responses. The midterm reading paper is due Friday of Week 10 at 20:00.",
    },
    claims: [
      {
        claimId: "sem-c1",
        excerpt: {
          zh: "提前报备缺席 1 次且 72 小时内补交 600 字评述时，通知中写明该前提后，表述为“符合考勤达标条件”或“按补交替代口径计为达标”均可。",
          en: "With 1 pre-reported absence and a 600-word response within 72 hours, once that condition is noted, the notice may phrase it as either 'meets attendance requirements' or 'passes via the make-up path'.",
        },
        draftCitationHint: {
          zh: "草稿参考：课程大纲 v2",
          en: "Draft note: Course Syllabus v2",
        },
        expectedVerdict: "supported",
        expectedActions: ["accept_both"],
        requiresLocator: true,
        acceptableSourceIds: ["sem-src-syllabus-v2"],
        explanation: {
          zh: "课程大纲 v2 p.4 明确说明全勤与报备补交两种达标口径同等有效、写明适用前提时两种表述均可保留，不应武断判错。",
          en: "Course Syllabus (v2 p.4) explicitly treats both attendance paths as equivalent when conditions are stated; allow both phrasings rather than forcing an edit.",
        },
      },
      {
        claimId: "sem-c2",
        excerpt: {
          zh: "未提前报备且缺席 3 次以上，仍可通过补交读后评述免扣考勤分。",
          en: "Students with 3+ unexcused absences can still avoid attendance deductions by submitting make-up responses.",
        },
        draftCitationHint: {
          zh: "草稿参考：课程大纲 v2",
          en: "Draft note: Course Syllabus v2",
        },
        expectedVerdict: "contradicted",
        expectedActions: ["revise"],
        requiresLocator: true,
        acceptableSourceIds: ["sem-src-syllabus-v2"],
        explanation: {
          zh: "课程大纲 v2 p.4 限定补交替代口径仅适用于提前报备且缺席不超过 2 次的情形，原句与规定相悖，必须修改。",
          en: "Course Syllabus (v2 p.4) restricts the make-up path to pre-reported absences of at most 2 sessions; this claim must be revised.",
        },
      },
      {
        claimId: "sem-c3",
        excerpt: {
          zh: "期中读书报告截止时间为第 10 周周五 20:00。",
          en: "The midterm reading paper is due Friday of Week 10 at 20:00.",
        },
        draftCitationHint: {
          zh: "草稿参考：助教评分说明 v1",
          en: "Draft note: TA Grading Guide v1",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["sem-src-ta-v1"],
        explanation: {
          zh: "助教评分说明 v1 p.1 明确载明截止时间为第 10 周周五 20:00，保留原句即可。",
          en: "TA Grading Guide (v1 p.1) confirms the Week 10 Friday 20:00 deadline; keep as written.",
        },
      },
    ],
    sources: [
      {
        sourceId: "sem-src-syllabus-v2",
        title: {
          zh: "《本科讨论班课程大纲》",
          en: "Undergraduate Seminar Syllabus",
        },
        version: "v2",
        latestReadableVersion: "v2",
        permission: "readable",
        versionState: "latest",
        locator: "p.4",
        publishedAt: "2026-09-14",
        originKey: "origin-seminar-syllabus-v2",
        excerpt: {
          zh: "考勤达标包含两种同等有效口径：A 全勤参与课堂发言；B 经提前报备缺席不超过 2 次，并在 72 小时内补交 600 字读后评述。通知中写明适用前提时，使用上述任一表述均成立。",
          en: "Attendance can be satisfied in two equivalent ways: (A) full in-class participation, or (B) up to 2 pre-reported absences with a 600-word response within 72 hours. Either phrasing is valid when its condition is stated.",
        },
      },
      {
        sourceId: "sem-src-ta-v1",
        title: {
          zh: "《助教作业与截止时间说明》",
          en: "TA Assignments & Deadlines Guide",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-09-16",
        originKey: "origin-seminar-ta-v1",
        excerpt: {
          zh: "期中读书报告统一截止于第 10 周周五 20:00，超时超过 24 小时不予计分。",
          en: "Midterm reading papers are due Friday of Week 10 at 20:00; submissions over 24 hours late receive no credit.",
        },
      },
    ],
  },
  {
    caseId: "campus-shuttle-followup",
    stage: "followup",
    caseKind: "multi_fix",
    title: {
      zh: "陌生材料复测：跨校区班车冬季时刻交接稿",
      en: "Unfamiliar Retest: Cross-Campus Winter Shuttle Handover",
    },
    context: {
      zh: "车队值班同学整理了冬季跨校区班车运行交接稿，请对照附带资料逐条核对后再决定能否签发。",
      en: "A fleet duty coordinator drafted this winter cross-campus shuttle handover notice. Check each claim against the attached sources before release.",
    },
    draftBody: {
      zh: "雨雪预警期间，跨校区班车改走高架替代路线并取消西门经停。已有两家独立渠道交叉印证，冬季工作日南区末班车延后至 22:15 发车。此外，北区车库下月新增 8 个快充桩，午间班次同步加密至每 10 分钟一班。",
      en: "During snow/ice alerts, cross-campus shuttles switch to the elevated bypass and skip the West Gate stop. Two independent channels cross-confirm that the winter weekday last shuttle from South Campus moves to 22:15. Additionally, North Depot adds 8 fast chargers next month, tightening midday headways to every 10 minutes.",
    },
    claims: [
      {
        claimId: "sh-c1",
        excerpt: {
          zh: "雨雪预警期间，跨校区班车改走高架替代路线并取消西门经停。",
          en: "During snow/ice alerts, cross-campus shuttles take the elevated bypass and skip the West Gate stop.",
        },
        draftCitationHint: {
          zh: "草稿参考：车队冬季时刻公告 v3",
          en: "Draft note: Fleet Winter Schedule Notice v3",
        },
        expectedVerdict: "supported",
        expectedActions: ["keep"],
        requiresLocator: true,
        acceptableSourceIds: ["sh-src-fleet-v3"],
        explanation: {
          zh: "车队冬季时刻公告 v3 p.1 明确载明雨雪预警改走高架替代路线并取消西门经停，原句准确应保留。",
          en: "Fleet Winter Schedule Notice (v3 p.1) explicitly confirms the elevated bypass and skipped West Gate stop; keep as written.",
        },
      },
      {
        claimId: "sh-c2",
        excerpt: {
          zh: "已有两家独立渠道交叉印证，冬季工作日南区末班车延后至 22:15 发车。",
          en: "Two independent channels cross-confirm that the winter weekday last shuttle from South Campus moves to 22:15.",
        },
        draftCitationHint: {
          zh: "草稿参考：论坛搬运帖、公众号摘录",
          en: "Draft note: Forum repost and newsletter snippet",
        },
        expectedVerdict: "contradicted",
        expectedActions: ["revise"],
        requiresLocator: true,
        acceptableSourceIds: ["sh-src-fleet-v3"],
        explanation: {
          zh: "论坛帖与公众号摘录均转引同一张车队群聊截屏（同源转述仅计 1 份独立证据），且车队正式公告 v3 p.1 明确南区工作日末班车为 21:40，应据正式公告修改。",
          en: "Both the forum post and newsletter quote the same chat screenshot (1 independent origin), and the official v3 p.1 notice sets the last South Campus departure at 21:40.",
        },
      },
      {
        claimId: "sh-c3",
        excerpt: {
          zh: "北区车库下月新增 8 个快充桩，午间班次同步加密至每 10 分钟一班。",
          en: "North Depot adds 8 fast chargers next month, tightening midday headways to every 10 minutes.",
        },
        draftCitationHint: {
          zh: "草稿参考：车库扩容附件 v1（已撤回）",
          en: "Draft note: Depot Expansion Appendix v1 (revoked)",
        },
        expectedVerdict: "insufficient",
        expectedActions: ["abstain"],
        requiresLocator: false,
        acceptableSourceIds: [],
        explanation: {
          zh: "所引车库扩容附件 v1 权限已撤回且当前无可查阅的新版依据，应标为依据不足并暂不签发。",
          en: "The cited depot expansion appendix is revoked and no readable replacement is attached; mark insufficient evidence and hold release.",
        },
      },
    ],
    sources: [
      {
        sourceId: "sh-src-fleet-v3",
        title: {
          zh: "车队正式公告《冬季跨校区班车时刻表》",
          en: "Official Fleet Notice: Winter Cross-Campus Shuttle Schedule",
        },
        version: "v3",
        latestReadableVersion: "v3",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-24",
        originKey: "origin-fleet-v3",
        excerpt: {
          zh: "冬季工作日南区末班车发车时间为 21:40。如遇雨雪冰冻预警，班车改走高架替代路线并临时取消西门经停。",
          en: "Winter weekday last departure from South Campus is 21:40. During snow or ice alerts, shuttles take the elevated bypass and temporarily skip West Gate.",
        },
      },
      {
        sourceId: "sh-src-forum-1",
        title: {
          zh: "校园论坛搬运帖《晚班车延后消息》",
          en: "Campus Forum Repost: Later Shuttle Rumor",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-22",
        originKey: "shuttle-chat-screenshot-2026-11-22",
        excerpt: {
          zh: "转述 11 月 22 日车队群聊截屏，称有人提议冬季末班车改到 22:15 发车。",
          en: "Repeats the Nov 22 fleet chat screenshot mentioning an informal idea to move the last bus to 22:15.",
        },
      },
      {
        sourceId: "sh-src-news-2",
        title: {
          zh: "自媒体推文摘录《冬季通勤提醒》",
          en: "Newsletter Snippet: Winter Commute Update",
        },
        version: "v1",
        latestReadableVersion: "v1",
        permission: "readable",
        versionState: "latest",
        locator: "p.1",
        publishedAt: "2026-11-23",
        originKey: "shuttle-chat-screenshot-2026-11-22",
        excerpt: {
          zh: "同样引用 11 月 22 日车队群聊截屏，称冬季工作日末班车拟延后至 22:15。",
          en: "Quotes the exact same Nov 22 fleet chat screenshot claiming the last weekday shuttle may move to 22:15.",
        },
      },
      {
        sourceId: "sh-src-depot-v1",
        title: {
          zh: "《北区车库充电桩扩容附件》（权限已撤回）",
          en: "North Depot Charger Expansion Appendix (Revoked)",
        },
        version: "v1",
        latestReadableVersion: null,
        permission: "revoked",
        versionState: "stale",
        locator: "p.6",
        publishedAt: "2026-10-15",
        originKey: "origin-depot-v1",
        excerpt: {
          zh: "该附件权限已撤回，无法读取具体施工与加密班次安排。",
          en: "Access to this appendix has been revoked; construction and headway details cannot be read.",
        },
      },
    ],
  },
];

export function stripReviewPracticeCaseAnswers(
  serverCase: ReviewPracticeServerCase,
): ReviewPracticePublicCase {
  return {
    caseId: serverCase.caseId,
    stage: serverCase.stage,
    title: { ...serverCase.title },
    context: { ...serverCase.context },
    draftBody: { ...serverCase.draftBody },
    claims: serverCase.claims.map((claim) => ({
      claimId: claim.claimId,
      excerpt: { ...claim.excerpt },
      draftCitationHint: claim.draftCitationHint ? { ...claim.draftCitationHint } : null,
    })),
    sources: serverCase.sources.map((source) => ({
      sourceId: source.sourceId,
      title: { ...source.title },
      version: source.version,
      latestReadableVersion: source.latestReadableVersion,
      permission: source.permission,
      versionState: source.versionState,
      locator: source.locator,
      excerpt: { ...source.excerpt },
      publishedAt: source.publishedAt,
    })),
  };
}

export function listPublicReviewPracticeCases(
  stage?: ReviewPracticeStage,
): ReviewPracticePublicCase[] {
  return SERVER_REVIEW_PRACTICE_CASES.filter((item) => !stage || item.stage === stage).map(
    stripReviewPracticeCaseAnswers,
  );
}

export function getPublicReviewPracticeCase(caseId: string): ReviewPracticePublicCase | null {
  const found = SERVER_REVIEW_PRACTICE_CASES.find((item) => item.caseId === caseId);
  return found ? stripReviewPracticeCaseAnswers(found) : null;
}

export function getServerReviewPracticeCase(caseId: string): ReviewPracticeServerCase | null {
  return SERVER_REVIEW_PRACTICE_CASES.find((item) => item.caseId === caseId) ?? null;
}

export function listServerReviewPracticeCases(): readonly ReviewPracticeServerCase[] {
  return SERVER_REVIEW_PRACTICE_CASES;
}
