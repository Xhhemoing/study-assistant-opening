import { Suspense } from "react";
import { ContinuumStudio } from "../../../../features/opening/continuum/components/continuum-studio";

function StudioLoadingFallback() {
  return (
    <div className="flex h-dvh w-full flex-col bg-vellum-paper text-vellum-ink-1">
      <div className="h-12 border-b border-vellum-hairline bg-vellum-float" />
      <div className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-6 py-10">
        <div className="h-8 w-48 animate-pulse rounded-lg bg-vellum-recess" />
        <div className="h-44 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/60" />
      </div>
    </div>
  );
}

export default function OpeningStudioPage() {
  return (
    <Suspense fallback={<StudioLoadingFallback />}>
      <ContinuumStudio />
    </Suspense>
  );
}
