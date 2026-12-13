"use client";

/**
 * CS 408 Systems Discipline Cartridge Entry — Second Real Heterogeneous Subject on <StudyTemplateShell>
 *
 * Proves zero-edit extensibility of the Universal Study Kernel:
 *   - Module-level stable surfaces (`sprint_exam` & `single_shot_or`) sharing one `cs408.state_or_ops.v1` DraftBus
 *   - Session-pinned 90s deadline that NEVER resets when switching between Sprint and Urgent-90 surfaces
 *   - Plugs in `DisciplineVerifierSlot(slot="cs408_vm")` instrument + `BUILTIN_CS408_SYSTEMS_CARTRIDGE` V1 verifier
 */

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type ComponentType,
} from "react";
import {
  BUILTIN_CS408_SYSTEMS_CARTRIDGE,
  classifyVerificationEvidence,
  createDisciplineCartridgeRegistry,
  type KernelJson,
  type StudyBoundary,
} from "@aistudy/domain";
import type { StoredVariantRecord } from "@aistudy/domain";
import {
  StudyTemplateShell,
  type OpenSurfaceContext,
  type SealedPublicInputContext,
  type StudyInstrumentSlot,
  type StudySurfaceSlot,
} from "../study-template-shell";
import { useSealedBlindRetest } from "../use-sealed-blind-retest";
import { DisciplineVerifierSlot } from "../verifier-slot-bar";

export type Cs408DraftShape = Readonly<{
  pdxHex: string;
  ptxHex: string;
  physicalAddrOrFault: string;
  notes: string;
}>;

const EMPTY_CS408_DRAFT: Cs408DraftShape = {
  pdxHex: "",
  ptxHex: "",
  physicalAddrOrFault: "",
  notes: "",
};

function readCs408Draft(raw: KernelJson): Cs408DraftShape {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY_CS408_DRAFT;
  const obj = raw as Record<string, KernelJson>;
  return {
    pdxHex: typeof obj.pdxHex === "string" ? obj.pdxHex : "",
    ptxHex: typeof obj.ptxHex === "string" ? obj.ptxHex : "",
    physicalAddrOrFault: typeof obj.physicalAddrOrFault === "string" ? obj.physicalAddrOrFault : "",
    notes: typeof obj.notes === "string" ? obj.notes : "",
  };
}

const DEFAULT_408_PROBLEM: StoredVariantRecord = {
  family: "page_bits",
  skillId: "cs408.vm.two_level",
  instance: {
    branch: "two_level_hit",
    vaUnsigned32: 0x10a8_1abc, // PDX = 0x42, PTX = 0x281, Offset = 0xABC
    pfn: 0x00123,
    decoySwappedIdxPfn: 0x00234,
    pdePresent: true,
    present: true,
  },
  identity: {
    skillId: "cs408.vm.two_level",
    exactContentHash: "cs408_va_10a81abc",
    shapeKey: "page_bits:two_level_hit",
    decisions: ["page_walk_topology:two_level_hit", "pte_present_gate:true"],
  },
  promptBlocks: [
    {
      kind: "text",
      text: "32 位系统采用两级页表 [31..22 | 21..12 | 11..0]（4KB 页），逻辑地址 0x10A81ABC，按 PDE->PTE 查表求物理地址十六进制或 PAGE_FAULT：",
    },
    {
      kind: "table",
      headers: ["Level", "Index(Hex)", "Target/PFN", "P"],
      rows: [
        ["PDE", "0x42", "PT_A", "1"],
        ["PDE", "0x281", "PT_B", "1"],
        ["PT_A.PTE", "0x281", "0x00123", "1"],
        ["PT_B.PTE", "0x42", "0x00234", "1"],
      ],
    },
  ],
  inputSpec: { kind: "hex_or_fault", faultToken: "PAGE_FAULT", placeholder: "0x... 或 PAGE_FAULT" },
  generatorVersion: "sv1",
  oracleVersion: "sv1",
};

const CS408_REGISTRY = createDisciplineCartridgeRegistry([BUILTIN_CS408_SYSTEMS_CARTRIDGE]);

type Cs408SessionRuntime = Readonly<{
  problem: StoredVariantRecord;
  urgentDeadlineMs: number;
  nowMs: () => number;
  verdictZh: string;
  onVerifyAnswer: (answer: string) => Promise<void>;
}>;

const Cs408SessionContext = createContext<Cs408SessionRuntime | null>(null);

const fieldClass =
  "min-h-11 min-w-0 rounded-md border border-line bg-studio-float px-3 font-mono text-xs text-text focus-visible:outline focus-visible:outline-2";
const actionBtnClass =
  "min-h-11 rounded-md border border-line bg-studio-float px-3 text-xs text-text disabled:opacity-50 focus-visible:outline focus-visible:outline-2";

function Cs408SharedAnswerEditor({
  bus,
  compact,
}: {
  bus: OpenSurfaceContext["bus"];
  compact: boolean;
}) {
  const id = useId();
  const ctx = useContext(Cs408SessionContext);
  const draft = readCs408Draft(bus.state.draft.value);
  if (!ctx) return null;

  const patch = (next: Partial<Cs408DraftShape>, blockId: string) => {
    const merged: Cs408DraftShape = { ...draft, ...next };
    bus.edit({ schema: "cs408.state_or_ops.v1", value: merged });
    bus.focus({ blockId, offset: (merged.physicalAddrOrFault || merged.notes).length });
  };

  return (
    <div className="space-y-3 rounded-md border border-line-hair bg-studio-float p-4 text-xs text-text">
      {ctx.problem.promptBlocks.map((b, idx) =>
        b.kind === "text" ? (
          <p key={idx} className="text-sm font-medium">{b.text}</p>
        ) : b.kind === "table" ? (
          <div key={idx} className="overflow-x-auto">
            <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
              <caption className="sr-only">408 页表项数据</caption>
              <thead>
                <tr className="border-b border-line">
                  {b.headers.map((h, j) => <th key={j} scope="col" className="p-1.5">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j} className="border-b border-line-hair">
                    {r.map((c, k) => <td key={k} className="p-1.5">{c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null,
      )}

      {!compact ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">
            一级页目录索引 PDX
            <input
              data-testid="cs408-pdx-input"
              className={`${fieldClass} mt-1 block w-full`}
              value={draft.pdxHex}
              placeholder="如 0x42"
              onChange={(e) => patch({ pdxHex: e.target.value }, "pdx")}
            />
          </label>
          <label className="block">
            二级页表索引 PTX
            <input
              data-testid="cs408-ptx-input"
              className={`${fieldClass} mt-1 block w-full`}
              value={draft.ptxHex}
              placeholder="如 0x281"
              onChange={(e) => patch({ ptxHex: e.target.value }, "ptx")}
            />
          </label>
        </div>
      ) : null}

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <label htmlFor={id} className="block font-medium">
            最终物理地址或异常标记
          </label>
          <input
            id={id}
            data-testid="cs408-pa-input"
            className={`${fieldClass} mt-1 block w-full`}
            value={draft.physicalAddrOrFault}
            placeholder="0x... 或 PAGE_FAULT"
            onChange={(e) => patch({ physicalAddrOrFault: e.target.value }, "pa")}
          />
        </div>
        <button
          type="button"
          data-testid="cs408-verify-btn"
          className={actionBtnClass}
          disabled={draft.physicalAddrOrFault.trim() === ""}
          onClick={() => { void ctx.onVerifyAnswer(draft.physicalAddrOrFault); }}
        >
          V1 位运算真值判定
        </button>
      </div>
      {ctx.verdictZh ? (
        <p role="status" data-testid="cs408-verdict" className="font-medium">
          {ctx.verdictZh}
        </p>
      ) : null}
    </div>
  );
}

function Cs408SprintBenchSurface({ bus }: OpenSurfaceContext) {
  return (
    <div data-testid="cs408-surface-sprint" className="mx-auto max-w-[72ch] space-y-3 p-4">
      <h2 className="font-serif text-[17px] font-medium">408 统考结构精练台（两级页表与地址映射）</h2>
      <Cs408SharedAnswerEditor bus={bus} compact={false} />
    </div>
  );
}

function Cs408Urgent90Surface({ bus }: OpenSurfaceContext) {
  const ctx = useContext(Cs408SessionContext);
  const [remainSec, setRemainSec] = useState(() =>
    ctx ? Math.max(0, Math.ceil((ctx.urgentDeadlineMs - ctx.nowMs()) / 1000)) : 90,
  );

  useEffect(() => {
    if (!ctx) return undefined;
    const sync = () => setRemainSec(Math.max(0, Math.ceil((ctx.urgentDeadlineMs - ctx.nowMs()) / 1000)));
    sync();
    const timer = setInterval(sync, 500);
    return () => clearInterval(timer);
  }, [ctx]);

  return (
    <div data-testid="cs408-surface-urgent90" className="mx-auto max-w-[72ch] space-y-3 p-4">
      <div className="flex items-center justify-between border-b border-line-hair pb-2 text-xs">
        <h2 className="font-serif text-[17px] font-medium">90 秒考场速算急诊台</h2>
        <span data-testid="cs408-urgent-timer" className="font-mono tabular-nums text-warn">
          剩余 {remainSec}s（切视图不重置）
        </span>
      </div>
      <Cs408SharedAnswerEditor bus={bus} compact />
    </div>
  );
}

function Cs408BitfieldInstrumentView() {
  return (
    <div className="mx-auto max-w-[72ch] px-4 pb-4">
      <DisciplineVerifierSlot slot="cs408_vm" />
    </div>
  );
}

const CS408_SURFACES: readonly StudySurfaceSlot[] = [
  { id: "sprint_exam", labelZh: "408 真题精练台", View: Cs408SprintBenchSurface, instrumentIds: ["cs408.bitfield"] },
  { id: "single_shot_or", labelZh: "90秒考场急诊", View: Cs408Urgent90Surface, instrumentIds: ["cs408.bitfield"] },
];

const CS408_INSTRUMENTS: ReadonlyMap<string, StudyInstrumentSlot> = new Map([
  ["cs408.bitfield", { id: "cs408.bitfield", View: Cs408BitfieldInstrumentView }],
]);

function Cs408SealedTextInput({
  bus,
  prompt,
  pending,
  lockedDone,
  feedbackZh,
  submit,
}: SealedPublicInputContext) {
  const id = useId();
  const textVal = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-3"
    >
      <p className="whitespace-pre-wrap text-sm">{typeof prompt === "string" ? prompt : "请完成 408 闭卷结构变式"}</p>
      <label htmlFor={id} className="block text-xs font-medium">
        闭卷独立答案（链表操作用分号分隔，地址填十六进制或 PAGE_FAULT）
      </label>
      <input
        id={id}
        disabled={pending || lockedDone}
        value={textVal}
        onChange={(e) => bus.edit({ schema: bus.state.draft.schema, value: e.target.value })}
        className="min-h-11 w-full rounded-md border border-line bg-studio-float px-3 font-mono text-xs text-text"
      />
      <button
        type="submit"
        disabled={pending || lockedDone || textVal.trim() === ""}
        className="min-h-11 rounded-md border border-line bg-studio-float px-3 text-xs text-text disabled:opacity-50"
      >
        {pending ? "提交确认中…" : lockedDone ? "已提交闭卷答案" : "提交 408 闭卷答案"}
      </button>
      <p role="status" className="text-xs">{feedbackZh}</p>
    </form>
  );
}

const CS408_PUBLIC_INPUTS: ReadonlyMap<string, ComponentType<SealedPublicInputContext>> = new Map([
  ["text.v1", Cs408SealedTextInput],
]);

export type Cs408PracticeEntryProps = {
  initialSurface?: "sprint_exam" | "single_shot_or";
  boundary?: StudyBoundary;
  nowMs?: () => number;
};

export function Cs408PracticeEntry({
  initialSurface = "sprint_exam",
  boundary = { kind: "open", scope: "practice:cs408:vm-1", epoch: 1 },
  nowMs = () => Date.now(),
}: Cs408PracticeEntryProps) {
  const [urgentDeadlineMs] = useState(() => nowMs() + 90_000);
  const [e1Count, setE1Count] = useState(0);
  const [verdictZh, setVerdictZh] = useState("");
  const blind = useSealedBlindRetest({
    discipline: "cs408",
    scope: boundary.scope,
    externalBoundary: boundary,
    initialE2: 0,
  });
  const firstDue = blind.dueSlots[0];

  async function handleVerifyAnswer(rawAns: string) {
    const verifier = CS408_REGISTRY.resolveVerifier("cs.408", "1.0.0", "systems-state-interpreter", "sv1")!;
    const res = await verifier.verify({
      attemptId: "att-cs408-1",
      itemVersionId: "iv-cs408-1",
      input: rawAns,
      privateSpec: DEFAULT_408_PROBLEM,
    });
    const cls = classifyVerificationEvidence(res, true);
    if (cls === "verified_current") {
      setE1Count((c) => (c > 0 ? c : 1));
      setVerdictZh("V1 精确位运算通过：PDE(0x42)->PT_A->PTE(0x281)->PFN 0x00123 | 0xABC = 0x00123ABC");
    } else if (res.tier === "V1" && res.failedCheck === "swapped_pde_pte_index_bits") {
      setVerdictZh("错因定位：把一级页目录 PDX 与二级页表 PTX 的 10 位索引颠倒了（命中了 PT_B 诱饵页框）");
    } else {
      setVerdictZh("物理地址不匹配或格式有误，请用下方位域切分尺复核 [31..22 | 21..12 | 11..0]。");
    }
  }

  return (
    <Cs408SessionContext.Provider
      value={{
        problem: DEFAULT_408_PROBLEM,
        urgentDeadlineMs,
        nowMs,
        verdictZh,
        onVerifyAnswer: handleVerifyAnswer,
      }}
    >
      {blind.activeBoundary.kind === "open" && firstDue ? (
        <div
          role="status"
          data-testid="cs408-due-blind-retest-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-well px-4 py-2 text-xs text-text"
        >
          <span>已有 {blind.dueSlots.length} 项 408 满 48 小时结构变式到期，独立通过即点亮实心掌握章。</span>
          <button
            type="button"
            onClick={() => void blind.startBlindRetest(firstDue)}
            className="min-h-9 rounded-md bg-studio-pine px-3 text-xs font-semibold text-studio-on-pine hover:opacity-90"
          >
            开启 408 闭卷复测
          </button>
        </div>
      ) : null}
      <StudyTemplateShell
        boundary={blind.activeBoundary}
        initialDraft={{ schema: "cs408.state_or_ops.v1", value: EMPTY_CS408_DRAFT }}
        preferredSurfaceId={initialSurface}
        surfaces={CS408_SURFACES}
        instruments={CS408_INSTRUMENTS}
        publicInputs={CS408_PUBLIC_INPUTS}
        mastery={{ e2: blind.e2Total, e1: e1Count }}
        settledBannerZh={blind.settledBannerZh}
        onSubmitSealed={blind.isInternalSealed ? blind.submitSealed : undefined}
        agentHandoffHref={(draft, scope) => {
          const raw = typeof draft.value === "string" ? draft.value.trim().slice(0, 240) : "";
          const prompt = raw
            ? `请基于我的 408 页表推导草稿帮我定位误区（先别直接给答案）：${raw}`
            : `请帮我整理 408 虚拟内存与页表薄弱点（${scope}）`;
          return `/opening/agent?prompt=${encodeURIComponent(prompt)}`;
        }}
      />
    </Cs408SessionContext.Provider>
  );
}
