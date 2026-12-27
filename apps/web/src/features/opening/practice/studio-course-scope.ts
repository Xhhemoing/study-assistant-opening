import type { WorkbenchSubject } from "./workbench-contract";

export type FocusedCourseId = "math" | "cs408";
export type CourseScope = "all" | FocusedCourseId;

export type CourseFamilyEntry = Readonly<{
  subject: WorkbenchSubject;
  label: string;
  shortLabel: string;
  defaultProblemId: string;
  variantCountLabel: string;
}>;

export type CourseMeta = Readonly<{
  id: FocusedCourseId;
  title: string;
  shortTitle: string;
  subtitle: string;
  defaultSubject: WorkbenchSubject;
  defaultProblemId: string;
  defaultModuleId: string;
  families: readonly CourseFamilyEntry[];
}>;

export const COURSE_CATALOG: Readonly<Record<FocusedCourseId, CourseMeta>> = {
  math: {
    id: "math",
    title: "高等数学",
    shortTitle: "高数",
    subtitle: "函数与极限 · 260 题符号库",
    defaultSubject: "math_lf1",
    defaultProblemId: "lf1_3_2",
    defaultModuleId: "mod-lf1-punctured",
    families: [
      {
        subject: "math_lf1",
        label: "有理分式约分",
        shortLabel: "有理约分",
        defaultProblemId: "lf1_3_2",
        variantCountLabel: "176 变式",
      },
      {
        subject: "math_lf2",
        label: "洛必达条件判别",
        shortLabel: "洛必达",
        defaultProblemId: "lf2_trap_0",
        variantCountLabel: "48 变式",
      },
      {
        subject: "math_lf3",
        label: "根式有理化极限",
        shortLabel: "根式有理化",
        defaultProblemId: "lf3_rad_0",
        variantCountLabel: "36 变式",
      },
    ],
  },
  cs408: {
    id: "cs408",
    title: "计算机 408",
    shortTitle: "408",
    subtitle: "虚存与 TCP · 24 题轨迹库",
    defaultSubject: "cs408_pages",
    defaultProblemId: "cs408_pages_v1",
    defaultModuleId: "mod-408-tlb",
    families: [
      {
        subject: "cs408_pages",
        label: "两级页表与快表 LRU",
        shortLabel: "页表与快表",
        defaultProblemId: "cs408_pages_v1",
        variantCountLabel: "12 变式",
      },
      {
        subject: "cs408_tcp",
        label: "TCP Reno 拥塞控制",
        shortLabel: "TCP 拥塞",
        defaultProblemId: "cs408_tcp_0",
        variantCountLabel: "12 变式",
      },
    ],
  },
};

/** Only fixed exercise identifiers can travel between the practice page and sign-in. */
export function catalogSubject(problemId: unknown): WorkbenchSubject | undefined {
  if (typeof problemId !== "string" || problemId.length > 32) return undefined;
  if (/^lf1_-?\d+_-?\d+$/.test(problemId)) return "math_lf1";
  if (/^lf2_(trap|order2)_\d+$/.test(problemId)) return "math_lf2";
  if (/^lf3_rad_\d+$/.test(problemId)) return "math_lf3";
  if (/^cs408_pages_(v1|\d+)$/.test(problemId)) return "cs408_pages";
  if (/^cs408_tcp_\d+$/.test(problemId)) return "cs408_tcp";
  return undefined;
}

export function courseForSubject(subject?: WorkbenchSubject): FocusedCourseId {
  if (subject === "cs408_pages" || subject === "cs408_tcp") return "cs408";
  return "math";
}

export function isSubjectInScope(subject: WorkbenchSubject, scope: CourseScope): boolean {
  if (scope === "all") return true;
  return courseForSubject(subject) === scope;
}

export function courseShortLabelForSubject(subject?: WorkbenchSubject): string {
  return courseForSubject(subject) === "cs408" ? "408" : "高数";
}

export function courseTitleForScope(scope: CourseScope): string {
  if (scope === "math") return COURSE_CATALOG.math.title;
  if (scope === "cs408") return COURSE_CATALOG.cs408.title;
  return "全部课程";
}

export type DailyFocusRecommendation = Readonly<{
  id: string;
  course: FocusedCourseId;
  courseShort: string;
  title: string;
  reason: string;
  subject: WorkbenchSubject;
  problemId: string;
  moduleId: string;
}>;

export const DAILY_FOCUS_QUEUE: readonly DailyFocusRecommendation[] = [
  {
    id: "df-lf1",
    course: "math",
    courseShort: "高数",
    title: "做 1 道有理分式去心约分极限",
    reason: "前天在约分变形时把正负号写反了，今天换组数字独立算通一次。",
    subject: "math_lf1",
    problemId: "lf1_3_2",
    moduleId: "mod-lf1-punctured",
  },
  {
    id: "df-408p",
    course: "cs408",
    courseShort: "408",
    title: "巩固 1 道两级页表与快表 LRU 轨迹",
    reason: "昨天首次访存未命中快表时漏了一步查页表，趁热独立填一遍。",
    subject: "cs408_pages",
    problemId: "cs408_pages_v1",
    moduleId: "mod-408-tlb",
  },
  {
    id: "df-lf3",
    course: "math",
    courseShort: "高数",
    title: "试 1 道根式有理化 0/0 极限",
    reason: "含根号分子乘共轭后分母容易漏乘同一个共轭因式，今天独立练透。",
    subject: "math_lf3",
    problemId: "lf3_rad_0",
    moduleId: "mod-lf3-radical",
  },
  {
    id: "df-408t",
    course: "cs408",
    courseShort: "408",
    title: "追踪 1 道 TCP Reno 拥塞窗口轨迹",
    reason: "上次把 3 次重复 ACK 快恢复和超时重传混在一起，今天独立填一遍。",
    subject: "cs408_tcp",
    problemId: "cs408_tcp_0",
    moduleId: "mod-408-tcp",
  },
  {
    id: "df-lf2",
    course: "math",
    courseShort: "高数",
    title: "辨认 1 道洛必达条件判别陷阱题",
    reason: "在非 0/0 型分式上容易习惯性直接求导，今天先验型再动笔。",
    subject: "math_lf2",
    problemId: "lf2_trap_0",
    moduleId: "mod-lf2-lhopital",
  },
];
