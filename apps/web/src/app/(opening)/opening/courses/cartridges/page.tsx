import { STACK_408_REQUIREMENTS, stack408Cartridge } from "@aistudy/domain/opening/cartridges";
import { CartridgesHub, type StackCartridgeOverview } from "../../../../../features/opening/cartridges/cartridges-hub";

const STACK_REQUIREMENT_LABELS: Readonly<Record<(typeof STACK_408_REQUIREMENTS)[number], string>> = {
  "408.ds.stack.lifo-trace": "LIFO 出栈序列追踪",
  "408.ds.stack.pointer-convention": "顺序栈 top 指针约定",
  "408.ds.stack.pop-sequence-feasibility": "出栈序列可行性判定",
};

function projectStack408Overview(): StackCartridgeOverview {
  return {
    id: stack408Cartridge.manifest.id,
    version: stack408Cartridge.manifest.version,
    title: stack408Cartridge.manifest.title,
    level: stack408Cartridge.manifest.level,
    requirements: STACK_408_REQUIREMENTS.map((key) => ({
      key,
      label: STACK_REQUIREMENT_LABELS[key],
    })),
    probes: stack408Cartridge.listProbes().map((probe) => ({
      probeId: probe.probeId,
      requirementLabel:
        STACK_REQUIREMENT_LABELS[probe.requirementKey as (typeof STACK_408_REQUIREMENTS)[number]] ??
        probe.requirementKey,
      prompt: probe.prompt,
      misconceptionLabels: probe.hypotheses
        .filter((hypothesis) => hypothesis.role === "misconception")
        .map((hypothesis) => hypothesis.label),
    })),
  };
}

export default function OpeningCartridgesPage() {
  return <CartridgesHub stackCartridge={projectStack408Overview()} />;
}
