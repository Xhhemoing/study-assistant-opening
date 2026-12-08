export type PaletteKeyAction = "next" | "previous" | "select" | "close" | "none";
export const SEARCH_DEBOUNCE_MS = 150;

/** Default palette keeps the Opening learning loop; demoted surfaces stay out of the list. */
export type PaletteCommand = {
  id: string;
  label: string;
  description: string;
  href: string;
  kind: "command" | "page";
  action?: "open-assistant";
};
export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { id: "open-agent", label: "打开伴学 Agent（⌘J）", description: "随时唤起伴学侧栏提问、拍题或讨论当前页面", href: "", kind: "command", action: "open-assistant" },
  { id: "new-course", label: "新建课程", description: "创建一门新课程并开始整理资料与学习计划", href: "/opening/courses/new", kind: "command" },
  { id: "upload-material", label: "上传资料", description: "进入资料库上传教材、讲义、习题或截图", href: "/opening/library?tab=materials", kind: "command" },
  { id: "sprint", label: "考前冲刺", description: "执行与调整考前安排", href: "/opening/sprint", kind: "command" },
  { id: "today", label: "开始", description: "继续今天的学习任务", href: "/opening/today", kind: "page" },
  { id: "assistant", label: "全部对话", description: "查看与继续学习对话", href: "/opening/assistant", kind: "page" },
  { id: "notes", label: "笔记", description: "查看与新建学习笔记", href: "/opening/library?tab=notes", kind: "page" },
  { id: "courses", label: "课程", description: "查看课程与长期学习上下文", href: "/opening/courses", kind: "page" },
  { id: "review", label: "复习", description: "继续到期复习与练习", href: "/opening/review", kind: "page" },
  { id: "cards", label: "记忆卡片", description: "复习到期的记忆卡片", href: "/opening/review?tab=cards", kind: "page" },
  { id: "opening-review", label: "AI 建议", description: "审核助手生成的学习建议", href: "/opening/suggestions", kind: "page" },
  { id: "materials", label: "材料", description: "上传与整理课程材料", href: "/opening/library?tab=materials", kind: "page" },
  { id: "connections", label: "数据连接", description: "邮箱与钉钉等数据连接设置", href: "/opening/settings/connections", kind: "page" },
  { id: "search", label: "全局搜索", description: "搜索笔记和课程", href: "/opening/search", kind: "page" },
  { id: "settings", label: "设置", description: "数据连接、排程与学习偏好", href: "/opening/settings", kind: "page" },
  { id: "settings-advanced", label: "高级设置", description: "AI 模型、每日额度、诊断与导出备份", href: "/opening/settings/advanced", kind: "page" },
] as const;

export function filterPaletteCommands(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  return PALETTE_COMMANDS.filter((command) => !normalized || `${command.label} ${command.description} ${command.href}`.toLocaleLowerCase().includes(normalized));
}
export function getPaletteKeyAction(key: string, isComposing = false): PaletteKeyAction {
  if (isComposing) return "none";
  if (key === "ArrowDown") return "next";
  if (key === "ArrowUp") return "previous";
  if (key === "Enter") return "select";
  if (key === "Escape") return "close";
  return "none";
}
export function getNextPaletteIndex(currentIndex: number, action: "next" | "previous", optionCount: number): number {
  if (optionCount === 0) return -1;
  if (action === "next") return (currentIndex + 1 + optionCount) % optionCount;
  return (currentIndex - 1 + optionCount) % optionCount;
}
