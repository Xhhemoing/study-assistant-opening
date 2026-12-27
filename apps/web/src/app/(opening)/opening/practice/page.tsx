import { uuidSchema } from "@aistudy/contracts";
import { allowsPublicTryChallenge, publicTryEntry } from "../../../../features/opening/access-policy";
import { HandoutPractice } from "../../../../features/opening/practice/math1/handout-practice";
import { PartnerGauntletSheet } from "../../../../features/opening/public-try/partner-gauntlet-sheet";
import { resolvePartnerProfile } from "../../../../features/opening/public-try/partner-cohort";
import { PhotoPractice } from "../../../../features/opening/learning/photo-practice";
import { getMath1Curriculum } from "../../../../features/opening/practice/math1/math1-curriculum-loader";
import { isMath1LiveModelReady } from "../../../../features/opening/practice/math1-tutor-service";
import { PracticeWorkbenchHost } from "../../../../features/opening/practice/practice-workbench-host";
import { InvalidPracticeLink, resolveWorkbenchEntry } from "../../../../features/opening/practice/workbench-entry";

export const dynamic = "force-dynamic";

export default async function PhotoPracticePage({
  searchParams,
}: {
  searchParams: Promise<{
    sourceId?: string;
    conversation?: string;
    view?: string;
    problem?: string;
    discipline?: string | string[];
    import?: string | string[];
    sync?: string | string[];
    lang?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const source = uuidSchema.safeParse(query.sourceId);
  const conversation = uuidSchema.safeParse(query.conversation);
  if (!source.success) {
    const closedBook = query.view === "closed-book";
    const locale = query.lang === "en" ? "en" : "zh";
    if (query.sourceId === undefined && !closedBook && query.view !== "studio" && query.discipline !== "cs408") {
      if (query.view === "warmup" && allowsPublicTryChallenge()) {
        return <PartnerGauntletSheet embedded authenticated entry={publicTryEntry()} locale={locale}
          partner={resolvePartnerProfile(undefined, undefined)} />;
      }
      if (query.import === "1" || (query.discipline !== "math" && !query.sync)) {
        return <HandoutPractice guest={false} locale={locale} curriculum={getMath1Curriculum()}
          warmup={allowsPublicTryChallenge()} />;
      }
    }
    const entry = query.sourceId === undefined
      ? await resolveWorkbenchEntry(query.discipline === "cs408" ? "cs408" : "math", closedBook ? query.problem : undefined)
      : null;
    if (!entry) return <InvalidPracticeLink en={query.lang === "en"} />;
    const { initialCourseScope, initialProblem } = entry;
    const initialStageMode = closedBook || query.view === "studio" ? "study" : "sprint";
    return (
      <PracticeWorkbenchHost
        entryMode="capture_blind"
        initialLocale={locale}
        initialView={closedBook ? "closed-book" : "Z0_COMPASS"}
        key={`${initialStageMode}:${initialCourseScope}:${query.view}:${closedBook && query.problem ? initialProblem.problemId : "resume"}`}
        initialStageMode={initialStageMode}
        initialCourseScope={initialCourseScope}
        math1Curriculum={getMath1Curriculum()}
        liveModelReady={isMath1LiveModelReady()}
        initialProblem={initialProblem}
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
