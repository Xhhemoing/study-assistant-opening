import { randomUUID } from "node:crypto";
import { createOpeningLearningAttemptRepository, createOpeningLearningRepository } from "@aistudy/database";
import type { LearningAttempt as Attempt } from "@aistudy/contracts";
import type { OpeningFixture } from "./opening-fixture";
import { backupRows } from "./opening-backup-records-fixture";
export async function learningAttemptFixture(fixture: OpeningFixture) {
  const rows = backupRows(fixture.sql, fixture.scope), sourceId = await rows.source(), chunkId = await rows.chunk(sourceId), courseId = randomUUID();
  // This fixture is a text question; visual cases explicitly attach their original image.
  await fixture.sql`UPDATE opening_source_chunks SET image_object_key=NULL WHERE id=${chunkId}`;
  await fixture.sql`INSERT INTO courses(id,workspace_id,title,slug) VALUES (${courseId},${fixture.scope.workspaceId},'Learning attempts',${courseId})`;
  await fixture.sql`INSERT INTO course_asset_memberships
    (id,workspace_id,course_id,asset_type,asset_id,role,sort_order,visibility,purpose)
    VALUES (${randomUUID()},${fixture.scope.workspaceId},${courseId},'source',${sourceId},'core',0,'course','teaching')`;
  const learning = createOpeningLearningRepository(fixture.sql), attempts = createOpeningLearningAttemptRepository(fixture.sql);
  const session = await learning.createSession(fixture.scope, { courseId, skillLabel: "fractions", sourceIds: [sourceId] });
  const start = (extra = {}) => attempts.create(fixture.scope, { sessionId: session.id, clientKey: randomUUID(),
    problem: { sourceId, chunkId, physicalPage: 1, stemSnapshot: "1/2 + 1/2?", artifactKind: "reference_item" }, ...extra });
  const submit = (attempt: Attempt, extra = {}, options: { preAnswerConfidence?: import("@aistudy/contracts").LearningAttemptSubmitInput["preAnswerConfidence"] } = {}) => learning.insertObservation(fixture.scope, {
    attemptId: attempt.id, sessionId: session.id, courseId, skillLabel: "fractions", sourceIds: [sourceId], problemId: attempt.problemId,
    answer: "1", outcome: "correct", assistance: "independent", clientKey: randomUUID(), ...extra,
  }, { ...options, autoGrade: { enabled: true, modelAvailable: true, dailyCap: 50,
    primaryModel: { modelSnapshot: { id: "fixture", providerId: "fixture", modelName: "fixture", inputCentsPerMillion: 0, outputCentsPerMillion: 0 }, inputCentsPerMillion: 0, outputCentsPerMillion: 0, billing: "free_tier", dailyRequestCap: 10000 },
    dayStart: new Date(Date.now() - 86400000), dayEnd: new Date(Date.now() + 86400000) } });
  const help = async (attempt: Attempt, level: "hinted" | "revealed" = "hinted") => {
    const conversation = await rows.conversation(), turnId = await rows.turn(conversation, [sourceId]);
    await fixture.sql`UPDATE opening_turns SET learning_session_id=${session.id},attempt_id=${attempt.id} WHERE id=${turnId}`;
    return learning.insertHelpExposure(fixture.scope, { id: randomUUID(), attemptId: attempt.id, sessionId: session.id,
      problemId: attempt.problemId, turnId, kind: level === "revealed" ? "solution" : "hint", level, delivered: true });
  };
  return { sourceId, chunkId, courseId, sessionId: session.id, learning, attempts, start, submit, help };
}
