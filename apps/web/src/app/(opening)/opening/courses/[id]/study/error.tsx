"use client";

import { StudyEntryState } from "../../../../../../features/opening/courses/study-entry-state";

export default function CourseStudyError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <StudyEntryState state="error" onRetry={reset} />;
}