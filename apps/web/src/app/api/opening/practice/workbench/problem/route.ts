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
const missingProblem = () => Response.json({ error: "这道题已失效，请重新选择练习。" }, { status: 404, headers });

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
  const identity = await resolveWorkbenchLearnerIdentity(request);
  if (identity instanceof Response) return identity;
  const envelope = createWorkbenchProblem({
    ledgerOwner: identity.workspaceId ? identity.learnerKey : undefined,
    subject,
    problemId,
    verifiedByRules,
    librarySpoilerRevealed: librarySpoilerRevealed || isProblemExposedForLearner(identity.learnerKey, problemId),
  });
  if (problemId && problemId !== envelope.problemId) return missingProblem();
  return Response.json(envelope, { status: 200, headers: buildWorkbenchLearnerHeaders(identity.learnerKey, identity.shouldSetCookie) });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = (await request.json()) as unknown;
    const parsed = requestSchema.parse(raw);
    const identity = await resolveWorkbenchLearnerIdentity(request, parsed.learnerKey);
    if (identity instanceof Response) return identity;
    const { learnerKey, shouldSetCookie } = identity;
    const exposedPreviously = isProblemExposedForLearner(learnerKey, parsed.problemId);
    const envelope = createWorkbenchProblem({
      ...parsed,
      ledgerOwner: identity.workspaceId ? learnerKey : undefined,
      preservePracticeCap: Boolean(parsed.preservePracticeCap || exposedPreviously),
    });
    if (parsed.problemId && !parsed.capturedText && envelope.problemId !== parsed.problemId) return missingProblem();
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
