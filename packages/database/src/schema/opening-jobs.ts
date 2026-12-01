import { foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { courses } from "./courses";
import { openingConversations, openingTurns } from "./opening-conversations";
import { users } from "./identity";
import { workspaces } from "./library";

export const agentRuns = pgTable("agent_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id").notNull(),
  sourceTurnId: uuid("source_turn_id").notNull().unique().references(() => openingTurns.id, { onDelete: "cascade" }),
  courseId: uuid("course_id").references(() => courses.id, { onDelete: "set null" }),
  revision: integer("revision").notNull().default(1),
  status: text("status").notNull().default("queued"),
  goalSummary: text("goal_summary").notNull(),
  steerInstruction: text("steer_instruction"),
  parentInteractionId: text("parent_interaction_id"),
  contextJson: jsonb("context_json").notNull().default({}),
  privacyEpoch: integer("privacy_epoch").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique().on(t.workspaceId, t.id),
  foreignKey({ columns: [t.workspaceId, t.userId], foreignColumns: [workspaces.id, workspaces.ownerUserId] }).onDelete("cascade"),
  foreignKey({ columns: [t.workspaceId, t.conversationId], foreignColumns: [openingConversations.workspaceId, openingConversations.id] }).onDelete("cascade"),
  index("agent_runs_conversation_updated_idx").on(t.workspaceId, t.userId, t.conversationId, t.updatedAt.desc(), t.id.desc()),
]);

export const openingJobs = pgTable(
  "opening_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    result: jsonb("result"),
    state: text("state").notNull().default("queued"),
    privacyEpoch: integer("privacy_epoch").notNull().default(0),
    claimToken: uuid("claim_token"),
    runId: uuid("run_id"),
    runRevision: integer("run_revision"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("opening_jobs_workspace_key_uidx").on(t.workspaceId, t.key),
    foreignKey({ name: "opening_jobs_agent_run_fk", columns: [t.workspaceId, t.runId],
      foreignColumns: [agentRuns.workspaceId, agentRuns.id] }).onDelete("cascade"),
  ],
);

export const openingOutbox = pgTable("opening_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").notNull().references(() => openingJobs.id, { onDelete: "cascade" }),
  topic: text("topic").notNull(),
  payload: jsonb("payload").notNull(),
  state: text("state").notNull().default("pending"),
  dispatchToken: uuid("dispatch_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const openingJobsSchema = { agentRuns, openingJobs, openingOutbox };
