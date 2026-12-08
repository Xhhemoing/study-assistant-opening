"use client";

import type { ContinuumCourseAssembly } from "../types";
import { ScaleFiveWorkbench } from "./scale-five-workbench";

export type ScaleFivePreviewProps = {
  course: ContinuumCourseAssembly | null;
  selectedSourceId: string | null;
  onSelectSource: (sourceId: string) => void;
};

export function ScaleFivePreview({
  course,
  selectedSourceId,
  onSelectSource,
}: ScaleFivePreviewProps) {
  return (
    <ScaleFiveWorkbench
      course={course}
      selectedSourceId={selectedSourceId}
      onSelectSource={onSelectSource}
    />
  );
}
