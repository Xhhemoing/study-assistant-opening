import { z } from "zod";
import { createWorkbenchProblem } from "../../../../../../features/opening/practice/lf1-verifier-service";
import {
  activateLearnerClosedBook,
  isProblemExposedForLearner,
} from "../../../../../../features/opening/practice/studio-attempt-scope";
import {
  buildWorkbenchLearnerHeaders,
  resolveWorkbenchLearnerIdentity,
} from "../../../../../../features/opening/practice/workbench-ledger-service";

const headers = { "Cache-Control": "no-store" };

const requestSchema = z
  .object({
    learnerKey: z.string().max(64).optional(),
    subject: z.enum(["math_lf1", "math_lf2", "math_lf3", "cs408_pages", "cs408_tcp"]).optional(),
    problemId: z.string().min(1).max(64).optional(),
    capturedText: z.string().min(1).max(400).optional(),
    excludeProblemIds: z.array(z.string().min(1).max(64)).max(64).optional(),
    verifiedByRules: z.boolean().optional(),
    librarySpoilerRevealed: z.boolean().optional(),
    preservePracticeCap: z.boolean().optional(),
    activateClosedBook: z.boolean().optional(),
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const subjectParam = url.searchParams.get("subject");
  const subject =
    subjectParam === "cs408_tcp"
      ? "cs408_tcp"
      : subjectParam === "cs408_pages"
        ? "cs408_pages"
        : subjectParam === "math_lf3"
          ? "math_lf3"
          : subjectParam === "math_lf2"
            ? "math_lf2"
            : "math_lf1";
  const problemId = url.searchParams.get("problemId") ?? undefined;
  const verifiedByRules = url.searchParams.get("verified") !== "0";
  const librarySpoilerRevealed = url.searchParams.get("spoiler") === "1";
  const envelope = createWorkbenchProblem({
    subject,
    problemId,
    verifiedByRules,
    librarySpoilerRevealed,
  });
  return Response.json(envelope, { status: 200, headers });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = requestSchema.parse(raw);
    const { learnerKey, shouldSetCookie } = resolveWorkbenchLearnerIdentity(request, parsed.learnerKey);
    const exposedPreviously = isProblemExposedForLearner(learnerKey, parsed.problemId);
    const envelope = createWorkbenchProblem({
      ...parsed,
      preservePracticeCap: Boolean(parsed.preservePracticeCap || exposedPreviously),
    });
    if (parsed.activateClosedBook) {
      activateLearnerClosedBook(learnerKey, envelope.sessionToken, envelope.problemId);
    }
    return Response.json(envelope, {
      status: 200,
      headers: buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie),
    });
  } catch {
    return Response.json({ error: "题目参数无效，请重新加载题目。" }, { status: 400, headers });
  }
}
