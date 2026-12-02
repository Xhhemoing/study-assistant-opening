import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import { expect } from "vitest";
import {
  createOpeningJobRepository,
  createOpeningPdfSegmentsRepository,
  createOpeningSourceChunksRepository,
  createOpeningSourceEmbeddingsRepository,
  createOpeningSourceRepository,
  readOpeningSourceContent,
  type PdfSegmentPage,
} from "@aistudy/database";
import { segmentMaterialChunks } from "@aistudy/ai";
import { createParseSourceHandler } from "../../../apps/worker/src/jobs/parse-source";
import { preserveOpeningKnowledgeDefinitions } from "../../../packages/database/src/repositories/opening-knowledge-definitions";
import type { OpeningFixture } from "../opening-fixture";

export const embeddingsTestModel = {
  modelKey: "https://embedding.example.test|model|3",
  dimensions: 3,
};

export function createEmbeddingsTestHelpers(getFixture: () => OpeningFixture) {
  const model = embeddingsTestModel;

  async function seed(text: string | string[], scope = getFixture().scope) {
    const f = getFixture();
    const pages = typeof text === "string" ? [text] : text;
    const sourceId = randomUUID();
    await f.sql`INSERT INTO opening_sources(id,workspace_id,name,mime,bytes,sha256,version,upload_state,parse_state)
      VALUES(${sourceId},${scope.workspaceId},'material.txt','text/plain',${Buffer.byteLength(pages.join(""))},${"ab".repeat(32)},1,'uploaded','running')`;
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(scope, {
      sourceId,
      sourceVersion: 1,
      chunks: pages.map((pageText, i) => ({
        text: pageText,
        page: i + 1,
        slideLabel: null,
        startMs: null,
        endMs: null,
        imageObjectKey: null,
      })),
    });
    const repository = createOpeningSourceEmbeddingsRepository(f.sql);
    const snapshot = (await repository.snapshot(scope, sourceId))!;
    await repository.store(
      scope,
      snapshot,
      model,
      segmentMaterialChunks(snapshot.chunks).map((segment) => ({ ...segment, vector: [1, 0, 0] })),
    );
    return { sourceId, snapshot, repository };
  }

  async function startPdfRetry(
    sourceId: string,
    pages: PdfSegmentPage[],
    recognition: Pick<Parameters<typeof createParseSourceHandler>[0], "recognizePage" | "recognizePages"> = {},
    failedStarts: number[] = [],
    afterPageSeal?: (page: PdfSegmentPage) => Promise<void>,
  ) {
    const f = getFixture();
    const bytes = Buffer.from("%PDF synthetic retry");
    await f.sql`UPDATE opening_sources SET mime='application/pdf',parse_state='running',bytes=${bytes.length},
      sha256=${createHash("sha256").update(bytes).digest("hex")} WHERE id=${sourceId}`;
    const jobs = createOpeningJobRepository(f.sql);
    const payload = { sourceId, sourceVersion: 1 };
    const job = await jobs.createOnce(f.scope, {
      kind: "parse",
      key: randomUUID(),
      payload,
      privacyEpoch: await jobs.workspacePrivacyEpoch(f.scope.workspaceId),
    });
    const claimed = await jobs.claim(job.id);
    expect(claimed?.claimToken).toBeTruthy();
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const sources = createOpeningSourceRepository(f.sql);
    const segments = createOpeningPdfSegmentsRepository(f.sql);
    const handler = createParseSourceHandler({
      ...recognition,
      sources,
      chunks,
      tempDir: os.tmpdir(),
      segments: afterPageSeal
        ? {
            ...segments,
            async save(...args) {
              await segments.save(...args);
              const [, identity, segment] = args;
              if (identity.parserProfile === "pdf-publication-page-seal-v1" && segment.state === "ready") {
                await afterPageSeal(segment.pages[0]!);
              }
            },
          }
        : segments,
      ...(failedStarts.length ? { segmentPages: 1 } : {}),
      storage: {
        finalKey: () => "synthetic-original",
        presignGet: async () => `data:application/pdf;base64,${bytes.toString("base64")}`,
      },
      runner: async (argv) => {
        if (argv.includes("--inspect-pdf")) return { exitCode: 0, stdout: JSON.stringify({ pageCount: pages.length }) };
        const start = Number(argv[argv.indexOf("--page-start") + 1]);
        const end = Number(argv[argv.indexOf("--page-end") + 1]);
        if (failedStarts.includes(start)) return { exitCode: 4, stdout: "" };
        return { exitCode: 0, stdout: JSON.stringify({ pages: pages.slice(start - 1, end) }) };
      },
    });
    return {
      chunks,
      sources,
      run: () => handler(claimed!, payload),
      finish: (pageCount: number) => jobs.finish(claimed!.id, "succeeded", { pages: pageCount }, claimed!.claimToken),
    };
  }

  async function backfilledPages(pdf: Awaited<ReturnType<typeof seed>>) {
    const f = getFixture();
    const courseId = randomUUID();
    const nodes = pdf.snapshot.chunks.map((chunk) => ({
      id: randomUUID(),
      courseId,
      label: `Page ${chunk.page}`,
      kind: "concept",
      evidenceChunkIds: [chunk.id],
      status: "supported",
    }));
    return f.sql.begin(async (tx) => {
      await tx`INSERT INTO opening_source_versions(source_id,version,workspace_id,bytes,sha256,availability)
        SELECT id,version,workspace_id,bytes,sha256,'available' FROM opening_sources WHERE id=${pdf.sourceId} ON CONFLICT DO NOTHING`;
      await tx`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${courseId},${f.scope.workspaceId},'PDF evidence',${courseId})`;
      await tx`INSERT INTO course_asset_memberships(id,workspace_id,course_id,asset_type,asset_id,role,sort_order,visibility)
        VALUES(${randomUUID()},${f.scope.workspaceId},${courseId},'source',${pdf.sourceId},'core',0,'course')`;
      await tx`INSERT INTO opening_course_knowledge(workspace_id,owner_user_id,course_id,version,snapshot,source_versions)
        VALUES(${f.scope.workspaceId},${f.scope.ownerUserId},${courseId},1,${tx.json({ courseId, version: 1, nodes, edges: [] })},
          ${tx.json({ [pdf.sourceId]: 1 })})`;
      await preserveOpeningKnowledgeDefinitions(tx, f.scope, pdf.sourceId, 1);
      const [graph] = await tx`SELECT node_definitions FROM opening_course_knowledge WHERE course_id=${courseId}`;
      await tx`DELETE FROM opening_course_knowledge WHERE course_id=${courseId}`;
      await tx`DELETE FROM course_asset_memberships WHERE course_id=${courseId}`;
      await tx`DELETE FROM courses WHERE id=${courseId}`;
      return nodes.flatMap(({ id }, index) => (graph?.node_definitions?.[id] ? [index + 1] : []));
    });
  }

  async function expectArchivedPdfPages(
    texts: string[],
    pages: number[],
    blockedPage: number,
    blockedImage = false,
  ) {
    const f = getFixture();
    const pdf = await seed(texts);
    if (blockedImage) {
      await f.sql`UPDATE opening_source_chunks SET text='',image_object_key='archive/image' WHERE id=${pdf.snapshot.chunks[blockedPage - 1]!.id}`;
    }
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    const publicChunks = pdf.snapshot.chunks.filter((chunk) => pages.includes(chunk.page!));
    const blockedChunk = pdf.snapshot.chunks[blockedPage - 1]!;
    expect(await chunks.listChunks(f.scope, pdf.sourceId)).toEqual(publicChunks);
    expect(await chunks.listForSources(f.scope, [pdf.sourceId])).toEqual(publicChunks);
    expect(await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [blockedPage, ...pages])).toEqual(publicChunks);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: blockedPage })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    // The list and citation assertions cover every page. Sample the reader's first and last public pages.
    for (const page of new Set([pages[0], pages.at(-1)])) {
      if (page === undefined) continue;
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page })).resolves.toMatchObject({
        pages,
        text: texts[page - 1],
      });
    }
    expect(await backfilledPages(pdf)).toEqual(pages);
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks).toEqual(publicChunks);
    expect(
      (await pdf.repository.search(f.scope, query)).map(({ chunk }) => chunk.page).sort((a, b) => a! - b!),
    ).toEqual(pages);
    expect(await pdf.repository.search(f.scope, { ...query, chunkIds: [blockedChunk.id] })).toEqual([]);
    expect((await pdf.repository.authorizeChunks(f.scope, pdf.snapshot.chunks)).chunks).toEqual(publicChunks);
    expect(await pdf.repository.hasIndex(f.scope, { ...query, chunkIds: [blockedChunk.id] })).toBe(false);
    expect(await pdf.repository.hasIndex(f.scope, query)).toBe(pages.length > 0);
    return pdf;
  }

  return { model, seed, startPdfRetry, backfilledPages, expectArchivedPdfPages };
}
