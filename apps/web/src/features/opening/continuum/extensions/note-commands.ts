/**
 * Extensible `/slash` note command registry & `[[wikilink]]` parser for free-form study notes.
 * Secondary developers can register domain-specific note blocks without modifying editor UI.
 */
export type NoteSlashCommand = {
  id: string;
  trigger: string;
  label: string;
  hint: string;
  insertText: string;
};

const BUILTIN_NOTE_COMMANDS: NoteSlashCommand[] = [
  {
    id: "intuition",
    trigger: "/抓手",
    label: "一句话抓手",
    hint: "提炼最核心的几何/直觉判别句",
    insertText: "\n【一句话抓手】",
  },
  {
    id: "steps",
    trigger: "/步骤",
    label: "标准解题步骤",
    hint: "插入 1-2-3 规范推导骨架",
    insertText: "\n【标准步骤】\n1. 先检查前提/定义域：\n2. 核心变换：\n3. 回代或求导验算：",
  },
  {
    id: "pitfall",
    trigger: "/避坑",
    label: "高频失分坑",
    hint: "记录容易忽略的边界条件或符号陷阱",
    insertText: "\n⚠ 避坑提醒：",
  },
  {
    id: "counter",
    trigger: "/反例",
    label: "边界反例",
    hint: "去掉某个前提后的反例对照",
    insertText: "\n【反例对照】去掉前提 ___ 时，反例为：",
  },
  {
    id: "formula",
    trigger: "/公式",
    label: "独立公式块",
    hint: "插入 KaTeX 居中数学公式模板",
    insertText: "\n$$\n\\lim_{n \\to \\infty} a_n = L\n$$\n",
  },
  {
    id: "selfcheck",
    trigger: "/自测",
    label: "闭卷自测题",
    hint: "写一道留给明天的盲测小问",
    insertText: "\n【明日盲测】不看讲义复述：",
  },
];

const commandRegistry = new Map<string, NoteSlashCommand>(
  BUILTIN_NOTE_COMMANDS.map((cmd) => [cmd.id, cmd]),
);

export function registerNoteCommand(command: NoteSlashCommand): void {
  commandRegistry.set(command.id, command);
}

export function listNoteCommands(): NoteSlashCommand[] {
  return [...commandRegistry.values()];
}

export function matchNoteCommands(query: string): NoteSlashCommand[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized || normalized === "/") return listNoteCommands();
  const token = normalized.startsWith("/") ? normalized.slice(1) : normalized;
  return listNoteCommands().filter(
    (cmd) =>
      cmd.trigger.toLowerCase().includes(token) ||
      cmd.label.toLowerCase().includes(token) ||
      cmd.id.toLowerCase().includes(token),
  );
}

export type WikiLinkMatch = {
  raw: string;
  targetLabel: string;
};

export function extractWikiLinks(markdown: string): WikiLinkMatch[] {
  const matches: WikiLinkMatch[] = [];
  const seen = new Set<string>();
  const regex = /\[\[([^[\]\n]{1,120})\]\]/g;
  let match = regex.exec(markdown);
  while (match) {
    const targetLabel = match[1]!.trim();
    if (targetLabel && !seen.has(targetLabel)) {
      seen.add(targetLabel);
      matches.push({ raw: match[0], targetLabel });
    }
    match = regex.exec(markdown);
  }
  return matches;
}
