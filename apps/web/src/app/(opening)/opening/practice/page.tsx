import { uuidSchema } from "@aistudy/contracts";
import { PhotoPractice } from "../../../../features/opening/learning/photo-practice";
import { getMath1Curriculum } from "../../../../features/opening/practice/math1/math1-curriculum-loader";
import { Math1PracticeEntry } from "../../../../features/opening/practice/math1/math1-practice-entry";
import { createInitialWorkbenchEnvelope } from "../../../../features/opening/practice/workbench-session-token";

export const dynamic = "force-dynamic";

export default async function PhotoPracticePage({
  searchParams,
}: {
  searchParams: Promise<{ sourceId?: string; conversation?: string; view?: string }>;
}) {
  const query = await searchParams;
  const source = uuidSchema.safeParse(query.sourceId);
  const conversation = uuidSchema.safeParse(query.conversation);
  if (!source.success) {
    const liveModelReady = Boolean(
      process.env.OPENING_MODEL_API_KEY?.trim() &&
        process.env.OPENING_MODEL_BASE_URL?.trim() &&
        process.env.OPENING_MODEL_NAME?.trim(),
    );
    return (
      <Math1PracticeEntry
        initialView={query.view === "studio" ? "studio" : "math1"}
        curriculum={getMath1Curriculum()}
        liveModelReady={liveModelReady}
        studioInitialProblem={createInitialWorkbenchEnvelope({
          subject: "math_lf1",
          problemId: "lf1_3_2",
        })}
      />
    );
  }
  return (
    <PhotoPractice
      sourceId={source.data}
      conversationId={conversation.success ? conversation.data : undefined}
      conversationError={
        query.conversation && !conversation.success
          ? "原对话链接无效，已停止恢复原对话；仍可继续本次照片练习。"
          : undefined
      }
    />
  );
}
