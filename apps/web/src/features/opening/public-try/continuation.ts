import { challenges, type TryLocale, type TryReceipt } from "./challenges";

export type TrySearchParams = Record<string, string | string[] | undefined>;

export function materialPracticeHref(locale: TryLocale, authenticated = false) {
  const path = authenticated ? "/opening/practice?import=1" : "/try?studio=1&import=1";
  return locale === "en" ? `${path}&lang=en` : path;
}
export type TryContinuation = Pick<TryReceipt, "challenge" | "step"> & { lang?: TryLocale };

export function parseTryContinuation(params: TrySearchParams): TryContinuation | null {
  if (params.from !== "try") return null;
  const question = challenges.find(item => item.id === params.challenge);
  if (!question) return null;
  const step = question.steps.findIndex((_, index) => String(index) === params.step);
  if (step < 0) return null;
  const lang = params.lang === "en" ? "en" : undefined;
  return lang ? { challenge: question.id, step, lang } : { challenge: question.id, step };
}

function tryQuery({ challenge, step, lang }: TryContinuation) {
  const query = new URLSearchParams({ from: "try", challenge, step: String(step) });
  if (lang === "en") query.set("lang", "en");
  return query;
}

export function tryAuthHref(entry: "/login" | "/register", context: TryContinuation | null) {
  return context ? `${entry}?${tryQuery(context)}` : entry;
}

export function continuedTryHref(context: TryContinuation, mode: "login" | "register") {
  const query = tryQuery(context);
  query.set("continued", mode);
  return `/try?${query}`;
}
