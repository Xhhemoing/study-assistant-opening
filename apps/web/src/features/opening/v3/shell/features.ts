import { DEFAULT_OPENING_LOCALE, getOpeningCopy, type OpeningLocale } from "../../opening-copy";
import { navigationIsActive, openingNavigation, type OpeningNavigationOptions } from "../../shell/navigation";

/**
 * 功能注册表：路由、导航位置、布局模板、层级与现有实现的唯一来源。
 * 导航、激活态、过渡方向、手机「更多」、设置子页都从这里派生；新增功能只加一行。
 * source 指向仓库里当前承载该路由的组件，迁移时按它替换外壳、保留数据逻辑。
 */
export type FeatureIcon =
  | "start" | "courses" | "review" | "library" | "sprint" | "cards" | "search" | "settings"
  | "assistant" | "add" | "exam" | "upload" | "connections" | "export" | "advanced" | "measure" | "canvas";

export type FeatureLayout = "start" | "thread" | "list" | "course" | "workspace" | "reader" | "canvas" | "form" | "settings" | "auth" | "redirect" | "summary" | "session";

export type Feature = {
  id: string;
  /** 路由模式，[x] 为动态段 */
  route: string;
  label: string;
  icon: FeatureIcon;
  /** core：一级；tool：学习工具；system：设置；none：不进导航 */
  placement: "core" | "tool" | "system" | "none";
  /** 0 一级、1 二级（列表/课程/设置子页）、2 任务（工作区/阅读/表单） */
  depth: 0 | 1 | 2;
  layout: FeatureLayout;
  /** 激活哪个导航入口（默认自身或最近的一级祖先） */
  parent?: string;
  /** 仓库现有实现，迁移对照 */
  source: string;
};

export const FEATURES: Feature[] = [
  { id: "today", route: "/opening/today", label: "目标学习", icon: "start", placement: "core", depth: 0, layout: "start", source: "features/opening/planning/today-dashboard" },
  { id: "studio", route: "/opening/studio", label: "暖纸学习台", icon: "canvas", placement: "none", depth: 0, layout: "workspace", parent: "today", source: "features/opening/continuum/components/continuum-studio" },
  { id: "suggestions", route: "/opening/suggestions", label: "建议", icon: "assistant", placement: "none", depth: 1, layout: "redirect", parent: "agent", source: "app/(opening)/opening/suggestions → /opening/agent?panel=suggestions" },
  { id: "agent", route: "/opening/agent", label: "自由探索", icon: "assistant", placement: "core", depth: 0, layout: "workspace", source: "features/opening/assistant/agent-workspace" },
  { id: "assistant", route: "/opening/assistant", label: "对话", icon: "assistant", placement: "none", depth: 1, layout: "redirect", parent: "agent", source: "app/(opening)/opening/assistant → /opening/agent" },
  { id: "courses", route: "/opening/courses", label: "课程", icon: "courses", placement: "none", depth: 1, layout: "list", parent: "today", source: "app/(opening)/opening/courses/page" },
  { id: "course-new", route: "/opening/courses/new", label: "新建课程", icon: "add", placement: "none", depth: 2, layout: "form", parent: "courses", source: "features/opening/courses/course-create" },
  { id: "cartridges", route: "/opening/courses/cartridges", label: "专项练习", icon: "courses", placement: "none", depth: 1, layout: "list", parent: "courses", source: "features/opening/cartridges/cartridges-hub" },
  { id: "cartridge-stack-408", route: "/opening/courses/cartridges/stack-408", label: "408 栈练习", icon: "courses", placement: "none", depth: 2, layout: "workspace", parent: "courses", source: "features/opening/cartridges/stack-408-workbench" },
  { id: "course", route: "/opening/courses/[id]", label: "课程空间", icon: "courses", placement: "none", depth: 1, layout: "course", parent: "courses", source: "features/opening/courses/course-detail" },
  { id: "course-exam", route: "/opening/courses/[id]/exam", label: "考试", icon: "exam", placement: "none", depth: 2, layout: "form", parent: "courses", source: "features/opening/exam-sprint/course-exam-view" },
  { id: "course-teachback", route: "/opening/courses/[id]/teachback", label: "讲给我听", icon: "courses", placement: "none", depth: 2, layout: "workspace", parent: "courses", source: "features/opening/teachback/*" },
  { id: "study", route: "/opening/courses/[id]/study", label: "学习", icon: "courses", placement: "none", depth: 2, layout: "workspace", parent: "courses", source: "features/opening/study/*" },
  { id: "study-span", route: "/opening/courses/[id]/study/span", label: "向量张成", icon: "canvas", placement: "none", depth: 2, layout: "canvas", parent: "courses", source: "features/opening/teaching/span/span-lesson-session" },
  { id: "study-matrix", route: "/opening/courses/[id]/study/matrix", label: "矩阵变换", icon: "canvas", placement: "none", depth: 2, layout: "canvas", parent: "courses", source: "features/opening/courses/course-matrix-lesson" },
  { id: "study-summary", route: "/opening/courses/[id]/study/summary", label: "本次小结", icon: "courses", placement: "none", depth: 2, layout: "summary", parent: "courses", source: "新增：读取学习会话汇总（练习服务）" },
  { id: "review-session", route: "/opening/review/session", label: "复习会话", icon: "review", placement: "none", depth: 2, layout: "session", parent: "review", source: "新增：复用 features/opening/review 复习服务与 cards/card-review-view 的评分接口" },
  { id: "review", route: "/opening/review", label: "复习", icon: "review", placement: "none", depth: 1, layout: "list", parent: "today", source: "features/opening/review/review-hub" },
  { id: "library", route: "/opening/library", label: "笔记与知识库", icon: "library", placement: "core", depth: 0, layout: "list", source: "app/(opening)/opening/library/page" },
  { id: "library-new", route: "/opening/library/new", label: "新建笔记", icon: "add", placement: "none", depth: 2, layout: "form", parent: "library", source: "features/opening/editor/new-document" },
  { id: "document", route: "/opening/library/[id]", label: "资料", icon: "library", placement: "none", depth: 2, layout: "reader", parent: "library", source: "features/opening/editor/document-editor（原生文档）/ PDF·照片阅读" },
  { id: "sprint", route: "/opening/sprint", label: "冲刺", icon: "sprint", placement: "none", depth: 1, layout: "list", parent: "today", source: "features/opening/exam-sprint/sprint-course-chooser" },
  { id: "cards", route: "/opening/cards", label: "卡组", icon: "cards", placement: "none", depth: 1, layout: "list", parent: "review", source: "features/opening/review/review-route (legacyCardsHref)" },
  { id: "search", route: "/opening/search", label: "搜索", icon: "search", placement: "none", depth: 1, layout: "list", parent: "library", source: "features/opening/search/search-workspace" },
  { id: "settings", route: "/opening/settings", label: "设置", icon: "settings", placement: "system", depth: 0, layout: "settings", source: "app/(opening)/opening/settings/page" },
  { id: "settings-planning", route: "/opening/settings/planning", label: "学习安排", icon: "settings", placement: "none", depth: 1, layout: "settings", parent: "settings", source: "features/opening/planning/today-dashboard" },
  { id: "settings-learning", route: "/opening/settings/learning", label: "学习偏好", icon: "settings", placement: "none", depth: 1, layout: "settings", parent: "settings", source: "app/(opening)/opening/settings/learning/page" },
  { id: "settings-connections", route: "/opening/settings/connections", label: "连接", icon: "connections", placement: "none", depth: 1, layout: "settings", parent: "settings", source: "features/opening/connections/connection-settings" },
  { id: "settings-export", route: "/opening/settings/export", label: "导出", icon: "export", placement: "none", depth: 1, layout: "settings", parent: "settings", source: "app/(opening)/opening/settings/export/page" },
  { id: "settings-learning-test", route: "/opening/settings/learning-test", label: "学习测试", icon: "measure", placement: "none", depth: 1, layout: "settings", parent: "settings", source: "features/opening/measurement/measurement-view" },
  { id: "settings-advanced", route: "/opening/settings/advanced", label: "高级", icon: "advanced", placement: "none", depth: 1, layout: "settings", parent: "settings", source: "app/(opening)/opening/settings/advanced/page" },
  { id: "login", route: "/login", label: "登录", icon: "start", placement: "none", depth: 0, layout: "auth", source: "app/login/page" },
  { id: "register", route: "/register", label: "注册", icon: "start", placement: "none", depth: 0, layout: "auth", source: "app/register/page" },
  { id: "onboarding", route: "/onboarding", label: "开始使用", icon: "start", placement: "none", depth: 0, layout: "auth", source: "features/onboarding" },
];

const byId = new Map(FEATURES.map(feature => [feature.id, feature]));
const patterns = FEATURES
  .map(feature => ({ feature, regex: new RegExp(`^${feature.route.replace(/\[[^\]]+\]/g, "[^/]+")}$`), weight: feature.route.split("/").length * 10 - (feature.route.match(/\[/g)?.length ?? 0) }))
  .sort((a, b) => b.weight - a.weight); // 静态段优先于动态段：/courses/new 先于 /courses/[id]

export function localizeFeature(feature: Feature, locale: OpeningLocale = DEFAULT_OPENING_LOCALE): Feature {
  const labels = getOpeningCopy(locale).features as Record<string, string>;
  const label = labels[feature.id];
  return label ? { ...feature, label } : feature;
}

export function resolveFeature(pathname: string, locale: OpeningLocale = DEFAULT_OPENING_LOCALE): Feature | null {
  const path = (pathname.split("?")[0] ?? "").replace(/\/$/, "") || "/";
  const found = patterns.find(entry => entry.regex.test(path))?.feature ?? null;
  return found ? localizeFeature(found, locale) : null;
}

export function featureHref(id: string, params: Record<string, string> = {}): string {
  const feature = byId.get(id);
  if (!feature) throw new Error(`unknown feature ${id}`);
  return feature.route.replace(/\[([^\]]+)\]/g, (_, key: string) => params[key] ?? "");
}

/** 当前路径应高亮的导航入口 id（每个路径只高亮一个） */
export function activeNavId(pathname: string, options: OpeningNavigationOptions = {}): string | null {
  const primary = openingNavigation(options).find(item => navigationIsActive(item.href, pathname, "", options));
  if (primary) return resolveFeature(primary.href)?.id ?? null;
  let feature = resolveFeature(pathname);
  while (feature && feature.placement === "none" && feature.parent) feature = byId.get(feature.parent) ?? null;
  return feature?.placement === "system" || feature?.placement === "tool" ? feature.id : null;
}

/** 过渡方向：进入更深为 forward，返回更浅为 back，同级切换为 swap */
export function navDirection(from: string, to: string): "forward" | "back" | "swap" {
  const a = resolveFeature(from)?.depth ?? 0;
  const b = resolveFeature(to)?.depth ?? 0;
  return b > a ? "forward" : b < a ? "back" : "swap";
}

export function shellNavigationFeatures(options: OpeningNavigationOptions = {}) {
  const locale = options.locale ?? DEFAULT_OPENING_LOCALE;
  return openingNavigation(options).map(({ href, label, group }) => {
    const feature = resolveFeature(href, locale);
    if (!feature) throw new Error(`Missing feature for navigation route ${href}`);
    return { ...feature, label, placement: group === "core" ? "core" as const : "tool" as const };
  });
}

export const NAV_CORE = shellNavigationFeatures().filter(feature => feature.placement === "core");
export const NAV_TOOLS = FEATURES.filter(feature => feature.placement === "tool");
export const NAV_SYSTEM = FEATURES.filter(feature => feature.placement === "system");
export const SETTINGS_PAGES = FEATURES.filter(feature => feature.id === "settings" || feature.parent === "settings");
