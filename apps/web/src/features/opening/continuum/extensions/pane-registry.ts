import type { ContinuumScale } from "../types";

/**
 * Pluggable Workspace Pane Registry for secondary development.
 * Adding a new panel/tool to Continuum requires only registering a pane entry here;
 * it automatically becomes available in arbitrary left/right split combinations.
 */
export type ContinuumPaneId =
  | "desk"
  | "insights"
  | "mindmap"
  | "outline"
  | "study"
  | "source"
  | "agent";

export type ContinuumPaneDefinition = {
  id: ContinuumPaneId;
  label: string;
  shortLabel: string;
  description: string;
  /** Mapped primary continuum scale (null for cross-scale panels like standalone Agent or Insights). */
  scale: ContinuumScale | null;
  shortcut?: string;
  allowInSplit: boolean;
};

const BUILTIN_PANES: ContinuumPaneDefinition[] = [
  {
    id: "desk",
    label: "全景书桌",
    shortLabel: "书桌",
    description: "今日续学现场、全局掌握光谱与最短提分路径",
    scale: 1,
    shortcut: "1",
    allowInSplit: true,
  },
  {
    id: "insights",
    label: "五维洞察",
    shortLabel: "洞察",
    description: "独立与受助对比、48h 遗忘地平线、四根因矩阵、心流热力与消化漏斗",
    scale: 1,
    allowInSplit: true,
  },
  {
    id: "mindmap",
    label: "脉络导图",
    shortLabel: "脉络",
    description: "自由拖拽的先修知识图谱、主题泳道与掌握度热力",
    scale: 2,
    shortcut: "2",
    allowInSplit: true,
  },
  {
    id: "outline",
    label: "章节骨架",
    shortLabel: "骨架",
    description: "无边框连续书页流，可独立原地展开任意概念",
    scale: 3,
    shortcut: "3",
    allowInSplit: true,
  },
  {
    id: "study",
    label: "深水精学",
    shortLabel: "精学",
    description: "沉浸讲义、动态数学实验、行间共笔、自由手记与阻力拉链",
    scale: 4,
    shortcut: "4",
    allowInSplit: true,
  },
  {
    id: "source",
    label: "原书原材",
    shortLabel: "原材",
    description: "PDF 阅读地平线、网课语义密度曲线、跳废话剪辑与双墨录音",
    scale: 5,
    shortcut: "5",
    allowInSplit: true,
  },
  {
    id: "agent",
    label: "主 Agent 工作台",
    shortLabel: "Agent",
    description: "同能力强伴学工作台：追问推导、出变式题、补跳步与一键入笔记",
    scale: null,
    shortcut: "]",
    allowInSplit: true,
  },
];

const paneRegistry = new Map<ContinuumPaneId, ContinuumPaneDefinition>(
  BUILTIN_PANES.map((pane) => [pane.id, pane]),
);

export function registerContinuumPane(definition: ContinuumPaneDefinition): void {
  paneRegistry.set(definition.id, definition);
}

export function listContinuumPanes(): ContinuumPaneDefinition[] {
  return [...paneRegistry.values()];
}

export function listSplitCandidatePanes(): ContinuumPaneDefinition[] {
  return [...paneRegistry.values()].filter((pane) => pane.allowInSplit);
}

export function getContinuumPane(id: ContinuumPaneId): ContinuumPaneDefinition {
  return paneRegistry.get(id) ?? BUILTIN_PANES[0]!;
}

export function paneIdFromScale(scale: ContinuumScale): ContinuumPaneId {
  switch (scale) {
    case 1:
      return "desk";
    case 2:
      return "mindmap";
    case 3:
      return "outline";
    case 4:
      return "study";
    case 5:
      return "source";
  }
}
