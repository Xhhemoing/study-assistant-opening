import { teachingHintRequestSchema, type Scope } from "@aistudy/contracts";
import { createOpeningTeachingHintRepository } from "@aistudy/database";
import type { Sql } from "postgres";

export function createTeachingHintService(sql: Sql) {
  const repository = createOpeningTeachingHintRepository(sql);
  return {
    /** The first partial hint ends independent verification when its help is released.
     * This uses the existing attempt and release transaction. Submission is a separate action. */
    read(scope: Scope, raw: unknown) {
      return repository.read(scope, teachingHintRequestSchema.parse(raw));
    },
    readReleased(scope: Scope, raw: unknown) { return repository.readReleased(scope, teachingHintRequestSchema.pick({ attemptId: true }).strict().parse(raw)); },
  };
}
