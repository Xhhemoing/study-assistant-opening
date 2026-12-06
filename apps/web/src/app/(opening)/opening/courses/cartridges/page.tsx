import { validConversationId } from "../../../../../features/opening/assistant/conversation-links";
import {
  CartridgesHub,
  type CartridgeTrack,
  type StackCartridgeOverview,
} from "../../../../../features/opening/cartridges/cartridges-hub";
import { getStack408WorkbenchPayload } from "../../../../../features/opening/cartridges/stack-408-service";

type Props = {
  searchParams?: Promise<{
    conversation?: string | string[];
    track?: string | string[];
  }>;
};

// Keep a server-local allowlist parser so this Server Component never invokes a
// "use client" module export at runtime on the server.
function parseCartridgeTrack(raw: string | string[] | undefined): CartridgeTrack {
  if (raw === "408" || raw === "ielts") return raw;
  return "all";
}

function projectStack408Overview(): StackCartridgeOverview {
  const payload = getStack408WorkbenchPayload();
  return {
    title: "408 数据结构 · 顺序栈专项练习",
    requirements: payload.requirements.map((requirement) => requirement.label),
    probes: payload.probes.map((probe, idx) => ({
      index: idx + 1,
      requirementLabel: probe.requirementLabel,
      prompt: probe.prompt,
    })),
  };
}

export default async function OpeningCartridgesPage({ searchParams }: Props) {
  const query = searchParams ? await searchParams : {};
  const rawConversation = query.conversation;
  const conversationId =
    typeof rawConversation === "string" && validConversationId(rawConversation)
      ? rawConversation
      : undefined;
  const initialTrack = parseCartridgeTrack(query.track);
  return (
    <CartridgesHub
      stackCartridge={projectStack408Overview()}
      conversationId={conversationId}
      initialTrack={initialTrack}
    />
  );
}
