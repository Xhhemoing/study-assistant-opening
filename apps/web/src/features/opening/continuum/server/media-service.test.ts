import type { Sql } from "postgres";
import { describe, expect, it, vi } from "vitest";
import {
  CONTINUUM_DUAL_INK_META_KEY,
  CONTINUUM_MEDIA_DENSITY_CURVE_KEY,
  CONTINUUM_MEDIA_SKIP_CUTS_KEY,
  CONTINUUM_PDF_READ_HORIZON_KEY,
  SkipCutValidationError,
  normalizeAndValidateSkipCuts,
  pdfNvsRectSchema,
  pdfReadHorizonSchema,
} from "../media-types";
import {
  createContinuumMediaService,
  isSafeSourceFrameObjectKey,
} from "./media-service";

const sourceId = "11111111-1111-4111-8111-111111111111";
const chunk1Id = "44444444-4444-4444-8444-444444444441";
const chunk2Id = "44444444-4444-4444-8444-444444444442";
const frameChunkId = "44444444-4444-4444-8444-444444444443";
const traversalChunkId = "44444444-4444-4444-8444-444444444444";

const scope = {
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};

function createInMemoryMediaDb(options?: {
  owned?: boolean;
  excluded?: boolean;
  mime?: string;
  version?: number;
  processingPolicy?: string;
  initialProperties?: Record<string, unknown>;
}) {
  const owned = options?.owned ?? true;
  const excluded = options?.excluded ?? false;
  const version = options?.version ?? 2;
  const mime = options?.mime ?? "video/mp4";
  const processingPolicy = options?.processingPolicy ?? "regional_cloud";

  // Keyed by `${subjectType}:${subjectId}:${key}`
  const properties = new Map<string, unknown>();
  for (const [k, v] of Object.entries(options?.initialProperties ?? {})) {
    properties.set(k, v);
  }

  const documents = new Map<
    string,
    {
      id: string;
      title: string;
      lifecycle: string;
      current_revision_number: number;
      created_at: string;
      updated_at: string;
    }
  >();
  const blocksByDoc = new Map<
    string,
    Array<{ id: string; type: string; position: number; content: unknown }>
  >();
  const revisions: Array<{ documentId: string; reason: string; blocks: unknown }> = [];
  const propertySubjectTypesSeen: string[] = [];

  const chunks = [
    {
      id: chunk1Id,
      page: 1,
      slide_label: null,
      start_ms: 0,
      end_ms: 18_000,
      text: "拉格朗日中值定理指出存在一点使得切线平行于割线。",
      image_object_key: null,
    },
    {
      id: chunk2Id,
      page: 2,
      slide_label: null,
      start_ms: 55_000,
      end_ms: 85_000,
      text: "接下来我们考察罗尔定理的边界条件。",
      image_object_key: null,
    },
    {
      id: frameChunkId,
      page: 3,
      slide_label: null,
      start_ms: 12_000,
      end_ms: 12_001,
      text: "[keyframe @ 12000ms]",
      image_object_key: `opening/sources/${sourceId}/v${version}/frames/12000.png`,
    },
    {
      id: traversalChunkId,
      page: 4,
      slide_label: null,
      start_ms: 16_000,
      end_ms: 16_001,
      text: "[keyframe @ 16000ms]",
      image_object_key: `opening/sources/${sourceId}/v${version}/frames/../../etc/passwd`,
    },
  ];

  const sql = Object.assign(
    vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?");

      if (query.includes("FROM opening_sources s") && query.includes("JOIN opening_source_chunks c")) {
        if (!owned || excluded || processingPolicy === "read_only") return [];
        const reqSourceId = String(values[0]);
        const reqChunkId = String(values[3]);
        if (reqSourceId !== sourceId) return [];
        const found = chunks.find((c) => c.id === reqChunkId && c.image_object_key !== null);
        if (!found) return [];
        return [
          {
            source_id: sourceId,
            source_version: version,
            processing_policy: processingPolicy,
            chunk_id: found.id,
            image_object_key: found.image_object_key,
          },
        ];
      }

      if (query.includes("FROM opening_sources s") && query.includes("JOIN workspaces w")) {
        if (!owned || excluded) return [];
        if (values[0] !== sourceId) return [];
        return [
          {
            id: sourceId,
            workspace_id: scope.workspaceId,
            name: "Week3-Lecture.mp4",
            mime,
            bytes: 4096,
            version,
            upload_state: "uploaded",
            parse_state: "ready",
            processing_policy: processingPolicy,
            updated_at: "2026-12-07T04:00:00.000Z",
          },
        ];
      }

      if (query.includes("FROM opening_source_chunks")) {
        return chunks;
      }

      if (query.includes("SELECT key, value") && query.includes("FROM library_properties")) {
        expect(query).toContain("subject_type = 'document'");
        propertySubjectTypesSeen.push("read:document");
        const subjId = String(values[1]);
        const keys = values.slice(2).map(String);
        const out: Array<{ key: string; value: unknown }> = [];
        for (const key of keys) {
          const val = properties.get(`document:${subjId}:${key}`);
          if (val !== undefined) out.push({ key, value: val });
        }
        return out;
      }

      if (query.includes("INSERT INTO library_properties")) {
        expect(query).toContain("'document'");
        expect(query).not.toContain("'opening_source'");
        propertySubjectTypesSeen.push("write:document");
        const subjId = String(values[1]);
        const key = String(values[2]);
        const val = values[3];
        properties.set(`document:${subjId}:${key}`, val);
        return [];
      }

      if (query.includes("INSERT INTO library_documents")) {
        const docId = String(values[0]);
        const title = String(values[2]);
        const lifecycle = String(values[3]);
        expect(["scratch", "candidate", "confirmed", "published", "archived", "discarded"]).toContain(
          lifecycle,
        );
        const nowIso = String(values[4]);
        documents.set(docId, {
          id: docId,
          title,
          lifecycle,
          current_revision_number: 1,
          created_at: nowIso,
          updated_at: nowIso,
        });
        blocksByDoc.set(docId, []);
        return [];
      }

      if (query.includes("INSERT INTO library_blocks")) {
        const blockId = String(values[0]);
        const docId = String(values[2]);
        const type = String(values[3]);
        const position = Number(values[4]);
        const content = values[5];
        blocksByDoc.get(docId)!.push({ id: blockId, type, position, content });
        return [];
      }

      if (query.includes("INSERT INTO library_revisions")) {
        revisions.push({
          documentId: String(values[2]),
          reason: "classroom_recording_merge",
          blocks: values[6],
        });
        return [];
      }

      if (query.includes("FROM library_documents d") && query.includes("JOIN library_properties p")) {
        expect(query).toContain("p.subject_type = 'document'");
        if (query.includes("FOR NO KEY UPDATE OF d")) {
          const docId = String(values[1]);
          const reqSourceId = String(values[3]);
          const doc = documents.get(docId);
          const meta = properties.get(`document:${docId}:${CONTINUUM_DUAL_INK_META_KEY}`) as
            | { sourceId?: string }
            | undefined;
          return doc && meta?.sourceId === reqSourceId ? [{ id: doc.id }] : [];
        }
        const reqSourceId = String(values[2]);
        const rows = [];
        for (const doc of documents.values()) {
          const meta = properties.get(`document:${doc.id}:${CONTINUUM_DUAL_INK_META_KEY}`) as
            | { sourceId?: string }
            | undefined;
          if (meta?.sourceId === reqSourceId) {
            rows.push({ ...doc, meta });
          }
        }
        return rows;
      }

      if (query.includes("FROM library_blocks") && query.includes("FOR UPDATE")) {
        const docId = String(values[1]);
        const blockId = String(values[2]);
        const list = blocksByDoc.get(docId) ?? [];
        const hit = list.find((b) => b.id === blockId);
        return hit ? [hit] : [];
      }

      if (query.includes("FROM library_blocks")) {
        const docId = String(values[1]);
        return [...(blocksByDoc.get(docId) ?? [])].sort((a, b) => a.position - b.position);
      }

      if (query.includes("UPDATE library_blocks")) {
        const nextContent = values[0];
        const docId = String(values[3]);
        const blockId = String(values[4]);
        const list = blocksByDoc.get(docId) ?? [];
        const hit = list.find((b) => b.id === blockId);
        if (hit) hit.content = nextContent;
        return [];
      }

      if (query.includes("UPDATE library_documents")) {
        const nowIso = String(values[0]);
        const docId = String(values[2]);
        const doc = documents.get(docId);
        if (doc) doc.updated_at = nowIso;
        return [];
      }

      return [];
    }),
    {
      begin: (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (val: unknown) => val,
    },
  );

  return {
    sql: sql as unknown as Sql,
    properties,
    documents,
    blocksByDoc,
    revisions,
    propertySubjectTypesSeen,
  };
}

describe("normalizeAndValidateSkipCuts", () => {
  it("sorts intervals and merges overlapping or <=250ms adjacent ranges while keeping >250ms gaps separate", () => {
    const merged = normalizeAndValidateSkipCuts(
      [
        { id: "c3", startMs: 10_000, endMs: 12_000, reason: "manual" },
        { id: "c1", startMs: 1_000, endMs: 3_000, reason: "silence" },
        // Gap of exactly 250ms from c1 -> merges into c1!
        { id: "c2", startMs: 3_250, endMs: 5_000, reason: "filler" },
        // Overlapping with c3 -> merges into c3!
        { id: "c4", startMs: 11_500, endMs: 14_000, reason: "off_topic" },
      ],
      20_000,
    );

    expect(merged).toEqual([
      { id: "c1", startMs: 1_000, endMs: 5_000, reason: "silence" },
      { id: "c3", startMs: 10_000, endMs: 14_000, reason: "manual" },
    ]);
  });

  it("rejects sub-1000ms intervals and full-file skip traps leaving <1500ms playable", () => {
    expect(() =>
      normalizeAndValidateSkipCuts(
        [{ id: "too-short", startMs: 1000, endMs: 1999, reason: "silence" }],
        10_000,
      ),
    ).toThrow(SkipCutValidationError);

    // 10_000ms total, skipping 8_600ms leaves 1_400ms < 1_500ms playable -> rejected!
    expect(() =>
      normalizeAndValidateSkipCuts(
        [
          { id: "a", startMs: 0, endMs: 4_500, reason: "silence" },
          { id: "b", startMs: 5_000, endMs: 9_100, reason: "off_topic" },
        ],
        10_000,
      ),
    ).toThrow(/1500ms/);
  });
});

describe("PDF NVS [0, 1000]^2 & Read Horizon schemas", () => {
  it("validates NVS coordinates inside [0, 1000]^2 and rejects overflowing rectangles", () => {
    expect(pdfNvsRectSchema.safeParse({ x: 120.5, y: 340.25, w: 600, h: 48.5 }).success).toBe(true);
    expect(pdfNvsRectSchema.safeParse({ x: 850, y: 100, w: 200, h: 40 }).success).toBe(false);
    expect(
      pdfReadHorizonSchema.safeParse({
        readHorizonPage: 6,
        highWaterPage: 5,
        enforceSpoilerFence: true,
        updatedAt: "2026-12-07T04:00:00.000Z",
      }).success,
    ).toBe(false);
  });
});

describe("isSafeSourceFrameObjectKey", () => {
  it("allows canonical and policy-scoped PNG keys for exact source+version and blocks path traversal", () => {
    expect(
      isSafeSourceFrameObjectKey(
        `opening/sources/${sourceId}/v2/frames/12000.png`,
        sourceId,
        2,
      ),
    ).toBe(true);
    expect(
      isSafeSourceFrameObjectKey(
        `opening/sources/${sourceId}/v2/frames/policy-3-job_99/12000.png`,
        sourceId,
        2,
      ),
    ).toBe(true);
    expect(
      isSafeSourceFrameObjectKey(
        `opening/sources/${sourceId}/v1/frames/12000.png`,
        sourceId,
        2,
      ),
    ).toBe(false);
    expect(
      isSafeSourceFrameObjectKey(
        `opening/sources/${sourceId}/v2/frames/../../secret.png`,
        sourceId,
        2,
      ),
    ).toBe(false);
    expect(
      isSafeSourceFrameObjectKey(
        `opening/sources/${sourceId}/v2/frames/%2e%2e/12000.png`,
        sourceId,
        2,
      ),
    ).toBe(false);
  });
});

describe("createContinuumMediaService", () => {
  it("filters out stale densityCurve sourceVersion, hides unsafe frameUrls, and persists skipCuts + pdfReadHorizon under subject_type = 'document'", async () => {
    const db = createInMemoryMediaDb({
      version: 2,
      initialProperties: {
        // Stale v1 curve must be ignored when source.version === 2
        [`document:${sourceId}:${CONTINUUM_MEDIA_DENSITY_CURVE_KEY}`]: {
          sourceVersion: 1,
          durationMs: 90_000,
          binWidthMs: 5625,
          highThreshold: 0.68,
          bins: new Array(16).fill(0.5),
        },
      },
    });
    const service = createContinuumMediaService(db.sql, {
      now: () => new Date("2026-12-07T05:00:00.000Z"),
    });

    const initial = await service.getSourceMediaState(scope, sourceId);
    expect(initial.densityCurve).toBeNull();
    // Safe keyframe chunk exposes authenticated route URL; traversal chunk is stripped
    const safeFrame = initial.chunks.find((c) => c.id === frameChunkId)!;
    const badFrame = initial.chunks.find((c) => c.id === traversalChunkId)!;
    expect(safeFrame).toMatchObject({
      hasFrame: true,
      frameUrl: `/api/opening/sources/${sourceId}/frames/${frameChunkId}`,
    });
    expect(badFrame).toMatchObject({ hasFrame: false, frameUrl: null });

    // Patch both skipCuts and pdfReadHorizon with NVS highlights
    const updated = await service.patchSourceMediaState(scope, sourceId, {
      skipCuts: {
        enabled: true,
        ranges: [
          { id: "cut-2", startMs: 2_100, endMs: 4_000, reason: "filler" },
          { id: "cut-1", startMs: 500, endMs: 2_000, reason: "silence" },
        ],
      },
      pdfReadHorizon: {
        readHorizonPage: 4,
        enforceSpoilerFence: true,
        highlights: [
          {
            id: "hl-1",
            page: 3,
            color: "yellow",
            rects: [{ x: 100, y: 220, w: 450, h: 32 }],
            text: "拉格朗日中值定理",
          },
        ],
        spoilerZones: [
          {
            id: "sz-1",
            page: 4,
            rect: [{ x: 80, y: 500, w: 800, h: 300 }][0]!,
            label: "定理证明解答区",
            revealed: false,
          },
        ],
      },
    });

    expect(updated.skipCuts).toEqual({
      schemaVersion: 1,
      sourceVersion: 2,
      enabled: true,
      ranges: [{ id: "cut-1", startMs: 500, endMs: 4_000, reason: "silence" }],
    });
    expect(updated.pdfReadHorizon).toMatchObject({
      readHorizonPage: 4,
      highWaterPage: 4,
      enforceSpoilerFence: true,
      updatedAt: "2026-12-07T05:00:00.000Z",
    });
    expect(updated.pdfReadHorizon?.highlights).toHaveLength(1);
    expect(updated.pdfReadHorizon?.spoilerZones).toHaveLength(1);
    expect(
      db.properties.get(`document:${sourceId}:${CONTINUUM_MEDIA_SKIP_CUTS_KEY}`),
    ).toBeTruthy();
    expect(
      db.properties.get(`document:${sourceId}:${CONTINUUM_PDF_READ_HORIZON_KEY}`),
    ).toBeTruthy();
  });

  it("merges Dual-Ink classroom recording preserving verbatim humanInk and atomically toggles aiAdopted", async () => {
    const db = createInMemoryMediaDb({ version: 2 });
    const service = createContinuumMediaService(db.sql, {
      now: () => new Date("2026-12-07T06:00:00.000Z"),
    });

    const verbatimJotting = "  ★ 切线 // 割线？！注意开区间可导条件  \n  -- 原话速记 ";
    const merged = await service.mergeDualInkRecording(scope, sourceId, {
      recordingId: "rec-wave3-01",
      title: "高数第三讲双墨课堂",
      stamps: [
        {
          stampId: "st-1",
          anchorMs: 8_000,
          kind: "star_backtrack_15s",
          humanText: verbatimJotting,
        },
      ],
    });

    expect(merged.title).toBe("高数第三讲双墨课堂");
    expect(merged.currentRevisionNumber).toBe(1);
    expect(merged.blocks).toHaveLength(2);
    expect(merged.blocks[0]!.content).toMatchObject({
      schemaVersion: 1,
      sourceId,
      sourceVersion: 2,
      stampKind: "star_backtrack_15s",
      humanInk: verbatimJotting,
      aiInk: "拉格朗日中值定理指出存在一点使得切线平行于割线。",
      aiAdopted: false,
    });
    // Uncovered second chunk [55_000, 85_000] becomes an unstamped topic window
    expect(merged.blocks[1]!.content).toMatchObject({
      stampKind: null,
      humanInk: "",
      aiInk: "接下来我们考察罗尔定理的边界条件。",
      aiAdopted: false,
    });
    expect(db.revisions).toHaveLength(1);

    const adopted = await service.adoptDualInkBlock(scope, sourceId, {
      documentId: merged.id,
      blockId: merged.blocks[0]!.id,
      aiAdopted: true,
    });
    expect(adopted.block.content.aiAdopted).toBe(true);
    // Verbatim humanInk is never altered when toggling aiAdopted
    expect(adopted.block.content.humanInk).toBe(verbatimJotting);

    const state = await service.getSourceMediaState(scope, sourceId);
    expect(state.dualInkDocuments).toHaveLength(1);
    expect(state.dualInkDocuments[0]!.blocks[0]!.content.aiAdopted).toBe(true);
    expect(state.dualInkDocuments[0]!.blocks[0]!.content.humanInk).toBe(verbatimJotting);
  });

  it("denies access with 404 when source belongs to another workspace or is in opening_privacy_exclusions", async () => {
    const foreignService = createContinuumMediaService(createInMemoryMediaDb({ owned: false }).sql);
    await expect(foreignService.getSourceMediaState(scope, sourceId)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });

    const excludedService = createContinuumMediaService(
      createInMemoryMediaDb({ excluded: true }).sql,
    );
    await expect(excludedService.getSourceMediaState(scope, sourceId)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
  });
});
