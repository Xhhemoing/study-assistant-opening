import { cookies } from "next/headers";
import { uuidSchema } from "@aistudy/contracts";
import { PhotoPractice } from "../../../../features/opening/learning/photo-practice";
import { getMath1Curriculum } from "../../../../features/opening/practice/math1/math1-curriculum-loader";
import { isMath1LiveModelReady } from "../../../../features/opening/practice/math1-tutor-service";
import { PracticeWorkbenchHost } from "../../../../features/opening/practice/practice-workbench-host";
import { isProblemExposedForLearner } from "../../../../features/opening/practice/studio-attempt-scope";
import {
  normalizeLearnerKey,
  WORKBENCH_LEARNER_COOKIE,
} from "../../../../features/opening/practice/workbench-ledger-service";
import { createInitialWorkbenchEnvelope } from "../../../../features/opening/practice/workbench-session-token";

export const dynamic = "force-dynamic";

export default async function PhotoPracticePage({
  searchParams,
}: {
  searchParams: Promise<{ sourceId?: string; conversation?: string; view?: string; discipline?: string | string[] }>;
}) {
  const query = await searchParams;
  const source = uuidSchema.safeParse(query.sourceId);
  const conversation = uuidSchema.safeParse(query.conversation);
  if (!source.success) {
    let ssrLearnerKey: string | null = null;
    try {
      const cookieStore = await cookies();
      ssrLearnerKey = normalizeLearnerKey(cookieStore.get(WORKBENCH_LEARNER_COOKIE)?.value);
    } catch {
      // Outside request scope in direct SSR unit tests
    }
    const initialLf1Exposed = ssrLearnerKey ? isProblemExposedForLearner(ssrLearnerKey, "lf1_3_2") : false;
    const isCs408 = query.sourceId === undefined && query.discipline === "cs408";
    const initialStageMode = query.view === "studio" ? "study" : "sprint";
    const initialCourseScope = isCs408 ? "cs408" : "math";
    return (
      <PracticeWorkbenchHost
        entryMode="capture_blind"
        initialNav="today"
        initialStageMode={initialStageMode}
        initialCourseScope={initialCourseScope}
        math1Curriculum={getMath1Curriculum()}
        liveModelReady={isMath1LiveModelReady()}
        initialProblem={createInitialWorkbenchEnvelope({
          subject: isCs408 ? "cs408_pages" : "math_lf1",
          problemId: isCs408 ? "c408_page_1" : "lf1_3_2",
          librarySpoilerRevealed: initialLf1Exposed,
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
