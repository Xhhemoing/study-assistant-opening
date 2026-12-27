import { conversationCanvas, type OpeningConversationScope } from "@aistudy/database";
import type { Sql } from "postgres";
import { z } from "zod";
import { ApiError } from "../../auth/service";
import { remoteSheet, revision, sheet } from "../assistant/canvas-schema";

const edit = z.object({ revision, sheet }).strict();

export async function syncConversationCanvas(sql: Sql, scope: OpeningConversationScope, id: string, body?: unknown) {
  const canvas = conversationCanvas(sql, scope, z.string().uuid().parse(id));
  if (body !== undefined) {
    const input = edit.parse(body);
    if (await canvas.write(input.revision, input.sheet)) {
      return { status: 200, data: { revision: input.revision + 1, sheet: input.sheet } };
    }
  }
  const row = await canvas.read();
  if (!row) throw new ApiError("NOT_FOUND", "找不到这段对话。", 404);
  return { status: body === undefined ? 200 : 409, data: remoteSheet.parse(row) };
}
