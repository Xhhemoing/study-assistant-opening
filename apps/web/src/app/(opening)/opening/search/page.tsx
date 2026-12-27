import { redirect } from "next/navigation";
import { openingAliasHref, type LegacySearchParams } from "../../../../features/opening/shell/legacy-routes";

export default async function OpeningSearchPage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  const { q, courseId, lang, kind, status, sort, listPage } = await searchParams;
  redirect(openingAliasHref("/opening/library", { q, courseId, lang, kind, status, sort, listPage }));
}
