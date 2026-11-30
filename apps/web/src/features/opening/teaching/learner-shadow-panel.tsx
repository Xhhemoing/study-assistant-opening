"use client";

import { useEffect, useState } from "react";
import { z } from "zod";

const metricSchema = z.number().finite().nonnegative().nullable();
const unitMetricSchema = z.number().min(0).max(1).nullable();

const baselineModelSchema = z.object({
  modelId: z.enum(["classical-bkt", "pfa", "smoothed-frequency"]),
  count: z.number().int().nonnegative(),
  aboveThresholdCount: z.number().int().nonnegative(),
  failedAboveThreshold: z.number().int().nonnegative(),
  failureRateAboveThreshold: unitMetricSchema,
  brier: metricSchema,
  logLoss: metricSchema,
});

const extendedModelSchema = z.object({
  modelId: z.enum([
    "classical-bkt",
    "pfa",
    "smoothed-frequency",
    "cold-start-kt-64-128",
    "fsrs-7-bistable",
  ]),
  count: z.number().int().nonnegative(),
  aboveThresholdCount: z.number().int().nonnegative(),
  failedAboveThreshold: z.number().int().nonnegative(),
  failureRateAboveThreshold: unitMetricSchema,
  brier: metricSchema,
  logLoss: metricSchema,
  ece: unitMetricSchema,
});

const coldStartTierSchema = z.object({
  tier: z.enum(["lt_64", "64_to_127", "gte_128"]),
  label: z.enum(["<64", "64-127", "128+"]),
  count: z.number().int().nonnegative(),
  coldStartKtBrier: metricSchema,
  classicalBktBrier: metricSchema,
  fsrsBistableBrier: metricSchema,
  meanShrinkageWeight: unitMetricSchema,
});

const dualHoldoutCellSchema = z.object({
  count: z.number().int().nonnegative(),
  learnerCount: z.number().int().nonnegative(),
  models: z.array(extendedModelSchema),
});

const dualHoldoutSchema = z.object({
  mode: z.literal("shadow"),
  calibrated: z.literal(false),
  writebackAllowed: z.literal(false),
  splitPolicy: z.literal("student_x_time_v1"),
  cutoff: z.string(),
  trainPreCutoffCount: z.number().int().nonnegative(),
  excludedIneligibleCount: z.number().int().nonnegative(),
  cohortPriorCorrectRate: z.number().min(0).max(1),
  cells: z.object({
    seenLearnerPostCutoff: dualHoldoutCellSchema,
    unseenLearnerPreCutoff: dualHoldoutCellSchema,
    unseenLearnerPostCutoff: dualHoldoutCellSchema,
  }),
  tierBreakdown: z.array(coldStartTierSchema),
});

export const learnerShadowComparisonSchema = z.object({
  mode: z.literal("shadow"),
  calibrated: z.literal(false),
  shadowIsolation: z.object({
    mode: z.literal("shadow"),
    calibrated: z.literal(false),
    writebackAllowed: z.literal(false),
  }).optional(),
  count: z.number().int().nonnegative(),
  families: z.array(z.string()),
  cutoff: z.string().datetime().nullable(),
  advanceThreshold: z.number().min(0).max(1),
  thresholdPolicyVersion: z.string(),
  dataAsOf: z.string().datetime(),
  excluded: z.record(z.string(), z.number().int().nonnegative()),
  models: z.array(baselineModelSchema).length(3),
  extendedModels: z.array(extendedModelSchema).optional(),
  coldStartTiers: z.array(coldStartTierSchema).optional(),
  fsrsBistableSummary: z.object({
    count: z.number().int().nonnegative(),
    brier: metricSchema,
    logLoss: metricSchema,
    ece: unitMetricSchema,
    regimeCounts: z.object({
      labile: z.number().int().nonnegative(),
      consolidating: z.number().int().nonnegative(),
      consolidated: z.number().int().nonnegative(),
    }),
  }).optional(),
  dualHoldout: dualHoldoutSchema.optional(),
});

export type LearnerShadowComparison = z.infer<typeof learnerShadowComparisonSchema>;

const modelNames: Record<string, string> = {
  "classical-bkt": "经典 BKT",
  pfa: "PFA",
  "smoothed-frequency": "平滑历史正确率",
  "cold-start-kt-64-128": "Cold-Start 64/128 分层 KT 对照预测",
  "fsrs-7-bistable": "FSRS-7 双稳态记忆对照预测",
};

const tierDescriptions: Record<"<64" | "64-127" | "128+", string> = {
  "<64": "强正则先验池化层",
  "64-127": "经验贝叶斯分层收缩层",
  "128+": "个体化细粒度参数层",
};

const defaultTiers: ReadonlyArray<z.infer<typeof coldStartTierSchema>> = [
  { tier: "lt_64", label: "<64", count: 0, coldStartKtBrier: null, classicalBktBrier: null, fsrsBistableBrier: null, meanShrinkageWeight: null },
  { tier: "64_to_127", label: "64-127", count: 0, coldStartKtBrier: null, classicalBktBrier: null, fsrsBistableBrier: null, meanShrinkageWeight: null },
  { tier: "gte_128", label: "128+", count: 0, coldStartKtBrier: null, classicalBktBrier: null, fsrsBistableBrier: null, meanShrinkageWeight: null },
];

const excludedLabels: Record<string, string> = {
  missing_family_or_target: "缺少正式题族或目标",
  family_previously_seen: "此题族此前已发放",
  pending_or_retracted: "尚未作答或已撤回",
  ai_grade_not_calibrated: "AI 评分未校准",
  outcome_ineligible: "作答不满足比较条件",
  prediction_not_before_answer: "预测未早于答案",
  invalidated_history: "预测依据已修订或失效",
};

const score = (value: number | null | undefined) =>
  value === null || value === undefined ? "样本不足" : value.toFixed(3);

const formatFailureRate = (value: number | null) =>
  value === null ? "样本不足" : `${(value * 100).toFixed(1)}%`;

export function LearnerShadowComparisonBody({ report }: { report: LearnerShadowComparison }) {
  const extendedRows = report.extendedModels ?? [
    { modelId: "cold-start-kt-64-128" as const, count: 0, aboveThresholdCount: 0, failedAboveThreshold: 0, failureRateAboveThreshold: null, brier: null, logLoss: null, ece: null },
    { modelId: "fsrs-7-bistable" as const, count: 0, aboveThresholdCount: 0, failedAboveThreshold: 0, failureRateAboveThreshold: null, brier: null, logLoss: null, ece: null },
  ];
  const tiers = report.coldStartTiers ?? defaultTiers;
  const holdout = report.dualHoldout;

  return <div className="space-y-3 pt-3 text-xs leading-6 text-text-2">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 p-2.5">
      <span className="rounded border border-line bg-surface px-2 py-0.5 font-semibold text-text">实验对照 · 未校准不参与正式排课决策</span>
      <span>只读对照：绝不修改真实排课、FSRS 正式复习记忆记录、掌握度定级或阶段推进条件</span>
    </div>
    <p>仅实验，三个模型均未校准；新增的 Cold-Start 64/128 分层 KT 与 FSRS-7 双稳态记忆模型同样处于未校准只读对照态。这里只比较作答前保存的预测，不用于调整学习安排、判断掌握或决定哪些作答可计入学习结果。</p>
    <p>可比较样本：{report.count} 次，覆盖 {report.families.length} 个题族。预先设置的“可独立推进”预测阈值为 {(report.advanceThreshold * 100).toFixed(0)}%；此阈值不是经验证的学习能力界线。</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[40rem] border-collapse text-left">
      <caption className="sr-only">未校准基线与双稳态及冷启动分层对照预测模型在同一组保留作答上的实验比较</caption>
      <thead><tr className="border-b border-line"><th scope="col" className="p-2">模型</th><th scope="col" className="p-2">样本</th><th scope="col" className="p-2">Brier</th><th scope="col" className="p-2">Log loss</th><th scope="col" className="p-2">ECE</th><th scope="col" className="p-2">阈值以上失败 / 样本</th><th scope="col" className="p-2">失败率</th></tr></thead>
      <tbody>
        {report.models.map(model => <tr key={model.modelId} className="border-b border-line">
          <th scope="row" className="p-2 font-medium text-text">{modelNames[model.modelId] ?? model.modelId}</th>
          <td className="p-2 tabular-nums">{model.count}</td>
          <td className="p-2 tabular-nums">{score(model.brier)}</td>
          <td className="p-2 tabular-nums">{score(model.logLoss)}</td>
          <td className="p-2 tabular-nums">—</td>
          <td className="p-2 tabular-nums">{model.failedAboveThreshold} / {model.aboveThresholdCount}</td>
          <td className="p-2 tabular-nums">{formatFailureRate(model.failureRateAboveThreshold)}</td>
        </tr>)}
        {extendedRows.map(model => <tr key={model.modelId} className="border-b border-line bg-surface-2">
          <th scope="row" className="p-2 font-medium text-text">{modelNames[model.modelId] ?? model.modelId}</th>
          <td className="p-2 tabular-nums">{model.count}</td>
          <td className="p-2 tabular-nums">{score(model.brier)}</td>
          <td className="p-2 tabular-nums">{score(model.logLoss)}</td>
          <td className="p-2 tabular-nums">{score(model.ece)}</td>
          <td className="p-2 tabular-nums">{model.failedAboveThreshold} / {model.aboveThresholdCount}</td>
          <td className="p-2 tabular-nums">{formatFailureRate(model.failureRateAboveThreshold)}</td>
        </tr>)}
      </tbody>
    </table></div>

    <div className="space-y-2 rounded-lg border border-line bg-surface-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-text">Cold-Start 64/128 样本分档实验对照</h3>
        <span>按独立有效历史样本数平滑收缩（&lt;64 / 64-127 / 128+）</span>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[34rem] border-collapse text-left">
        <caption className="sr-only">64/128 冷启动样本分档误差对比</caption>
        <thead><tr className="border-b border-line"><th scope="col" className="p-1.5">样本分档</th><th scope="col" className="p-1.5">分层机制</th><th scope="col" className="p-1.5">样本</th><th scope="col" className="p-1.5">收缩权重</th><th scope="col" className="p-1.5">分层 KT Brier</th><th scope="col" className="p-1.5">经典 BKT Brier</th><th scope="col" className="p-1.5">双稳态 Brier</th></tr></thead>
        <tbody>{tiers.map(tier => <tr key={tier.tier} className="border-b border-line">
          <th scope="row" className="p-1.5 font-medium text-text tabular-nums">{tier.label}</th>
          <td className="p-1.5">{tierDescriptions[tier.label]}</td>
          <td className="p-1.5 tabular-nums">{tier.count}</td>
          <td className="p-1.5 tabular-nums">{score(tier.meanShrinkageWeight)}</td>
          <td className="p-1.5 tabular-nums">{score(tier.coldStartKtBrier)}</td>
          <td className="p-1.5 tabular-nums">{score(tier.classicalBktBrier)}</td>
          <td className="p-1.5 tabular-nums">{score(tier.fsrsBistableBrier)}</td>
        </tr>)}</tbody>
      </table></div>
      {report.fsrsBistableSummary ? <p>FSRS-7 双稳态分布：易忘工作态（Labile）{report.fsrsBistableSummary.regimeCounts.labile} 次、过渡巩固态（Consolidating）{report.fsrsBistableSummary.regimeCounts.consolidating} 次、长效稳态（Consolidated）{report.fsrsBistableSummary.regimeCounts.consolidated} 次；ECE：{score(report.fsrsBistableSummary.ece)}。</p> : null}
    </div>

    <div className="space-y-2 rounded-lg border border-line bg-surface-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-text">Student × Time 双重留出误差对比</h3>
        <span>严禁未来响应与同题族时间穿越泄漏</span>
      </div>
      {holdout ? <>
        <p className="tabular-nums">时间截断点：{holdout.cutoff}；截断前先验样本：{holdout.trainPreCutoffCount} 次；过滤受助/未确认记录：{holdout.excludedIneligibleCount} 次。</p>
        {holdout.cells.unseenLearnerPreCutoff.count + holdout.cells.unseenLearnerPostCutoff.count === 0 ? <p>当前个人空间仅展示按时间切分的留出对照，跨学习者留出由独立离线评估提供。</p> : null}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([
            ["已见学习者 · 截断后未来响应", holdout.cells.seenLearnerPostCutoff],
            ["未见留出学习者 · 截断后双重留出", holdout.cells.unseenLearnerPostCutoff],
          ] as const).map(([label, cell]) => {
            const ktModel = cell.models.find(m => m.modelId === "cold-start-kt-64-128");
            const bistableModel = cell.models.find(m => m.modelId === "fsrs-7-bistable");
            const bktModel = cell.models.find(m => m.modelId === "classical-bkt");
            return <div key={label} className="rounded border border-line bg-surface p-2.5">
              <div className="font-medium text-text">{label}（{cell.count} 次）</div>
              <p className="tabular-nums">分层 KT Brier：{score(ktModel?.brier)} · 双稳态 Brier：{score(bistableModel?.brier)} · 经典 BKT Brier：{score(bktModel?.brier)}</p>
              <p className="tabular-nums">分层 KT Log loss：{score(ktModel?.logLoss)} · 双稳态 ECE：{score(bistableModel?.ece)}</p>
            </div>;
          })}
        </div>
      </> : <p>双重留出切分（学习者留出 × 时间截断后响应）：样本不足。当前个人空间仅展示按时间切分的留出对照，跨学习者留出由独立离线评估提供。</p>}
    </div>

    <p>Brier 和 Log loss 越低，表示这组已发生答案上的预测误差越小；少量数据不能证明哪个模型更好。没有对应分母时，指标保留为空，不按零失败率解释。</p>
    <p>隔离规则：只使用预测截止点之前、同课程与目标的已确认独立记录；训练排除待预测题族。比较使用各模型共同合格的作答，并排除当前个人空间此前已发放的题族、助答、AI 未校准自评、撤回与已失效的依据。</p>
    {Object.keys(report.excluded).length ? <p>未纳入：{Object.entries(report.excluded).map(([reason, count]) => `${excludedLabels[reason] ?? "其他不完整记录"} ${count} 次`).join("；")}。</p> : null}
    <p>数据截止：{report.dataAsOf}。{report.cutoff ? `最新已评分预测的截止点：${report.cutoff}。` : "尚无可评分的预答预测。"}</p>
  </div>;
}

export function LearnerShadowPanel({ courseId, revision = 0 }: { courseId?: string; revision?: number }) {
  const [expanded, setExpanded] = useState(false), [report, setReport] = useState<LearnerShadowComparison | null>(null), [error, setError] = useState("");
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    setReport(null); setError("");
    void fetch(`/api/opening/learning/shadow-comparison${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ""}`, { cache: "no-store", signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error("预测对照实验暂时无法读取"); return learnerShadowComparisonSchema.parse(await response.json()); })
      .then(value => { if (!controller.signal.aborted) setReport(value); })
      .catch(() => { if (!controller.signal.aborted) setError("预测对照实验暂时无法读取"); });
    return () => controller.abort();
  }, [expanded, courseId, revision]);
  return <details className="border-t border-line pt-3 text-xs text-text-2" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer py-1 font-medium">预测对照 · 实验对照 · 未校准不参与正式排课决策</summary>
    {error ? <p role="status" className="pt-3 leading-6">{error}；未将读取失败当成没有样本。</p> : report ? <LearnerShadowComparisonBody report={report} /> : expanded ? <p role="status" className="pt-3">正在读取…</p> : null}
  </details>;
}
