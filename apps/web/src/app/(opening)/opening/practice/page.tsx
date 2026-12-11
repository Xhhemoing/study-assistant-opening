import { uuidSchema } from "@aistudy/contracts";
import { PhotoPractice } from "../../../../features/opening/learning/photo-practice";
import { PracticeWorkbenchHost } from "../../../../features/opening/practice/practice-workbench-host";
import { createInitialWorkbenchEnvelope } from "../../../../features/opening/practice/workbench-session-token";

export default async function PhotoPracticePage({ searchParams }: { searchParams: Promise<{ sourceId?: string; conversation?: string }> }) {
  const query = await searchParams;
  const source = uuidSchema.safeParse(query.sourceId);
  const conversation = uuidSchema.safeParse(query.conversation);
  if (!source.success) {
    return (
      <PracticeWorkbenchHost
        entryMode="capture_blind"
        initialProblem={createInitialWorkbenchEnvelope({ subject: "math_lf1", problemId: "lf1_3_2" })}
      />
    );
  }
  return <PhotoPractice sourceId={source.data} conversationId={conversation.success ? conversation.data : undefined}
    conversationError={query.conversation && !conversation.success ? "原对话链接无效，已停止恢复原对话；仍可继续本次照片练习。" : undefined} />;
}
