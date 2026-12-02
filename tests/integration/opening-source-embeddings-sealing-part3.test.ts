import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createOpeningBudgetRepository, createOpeningSourceChunksRepository, createOpeningSourceEmbeddingsRepository, readOpeningSourceContent, type PdfSegmentPage } from "@aistudy/database";
import { segmentMaterialChunks } from "@aistudy/ai";
import * as network from "../../packages/ai/src/opening/provider-network";
import { createOpeningMaterialRetriever, retrievalBudgetId } from "../../apps/worker/src/runtime/material-retrieval";
import { createSourceVisualRecognition } from "../../apps/worker/src/runtime/source-visual-recognition";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { createEmbeddingsTestHelpers } from "./fixtures/opening-source-embeddings-helpers";

let f: OpeningFixture;
beforeAll(async () => { f = await createOpeningFixture(); });
afterAll(async () => { await f?.close(); });
const { model, seed, startPdfRetry, backfilledPages, expectArchivedPdfPages } = createEmbeddingsTestHelpers(() => f);
describe("pgvector material repository (part 3)", { timeout: 30_000 }, () => {
  it("withholds an archived proof after the Vision proof boundary is staged and before chunks are replaced", async () => {
    const question = "Problem 1. Decide whether the claim holds.";
    const texts = ["Public notes before the question.", question, "Proof. The archived private argument.",
      "The rest of the private argument. ∎", "Chapter 2: Geometry\nThe next topic is public."];
    const pdf = await seed(texts);
    let checkedPendingSeal = false;
    const retry = await startPdfRetry(pdf.sourceId, texts.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: index === 1 ? ["picture"] : [],
    })), {
      recognizePage: async page => {
        expect(page.physicalPage).toBe(2);
        return { text: question + "\nAnswer:\nYes.", imageObjectKey: "vision/question" };
      },
    }, [], async marker => {
      if (marker.page !== 2) return;
      expect(marker).toMatchObject({ inlineProofBoundaryPendingAtEnd: true, publicationSealCommitted: false });
      expect(marker.inlineSealedAtEnd).toBe(false);
      const [archived] = await f.sql`SELECT text FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page=3`;
      expect(archived?.text).toBe(texts[2]);
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      const chunks = createOpeningSourceChunksRepository(f.sql);
      expect((await chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.page)).toEqual([1]);
      checkedPendingSeal = true;
    });
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 }))
      .resolves.toMatchObject({ text: texts[2] });
    await retry.run();
    expect(checkedPendingSeal).toBe(true);
    expect((await retry.chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.page)).toEqual([1, 2, 5]);
  });

  it("uses the native scan's trailing answer boundary when only Vision sees the same-page proof", async () => {
    const pdf = await seed("Previously published source.");
    const texts = ["1. Find x.", "The private derivation continues.", "The private derivation ends. ∎", "Public prose follows."];
    const retry = await startPdfRetry(pdf.sourceId, texts.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: index === 0 ? ["picture"] : [],
      ...(index === 0 ? { hadSealedContent: true, inlineSealedAtEnd: false,
        inlineProofBoundaryPendingAtEnd: true, previousNumberedQuestionAtEnd: false } : {}),
    })), { recognizePage: async () => ({ text: "[图片描述]\nProof. The private derivation begins.", imageObjectKey: "vision/proof" }) });
    const result = await retry.run();
    await retry.finish(result.pages);
    const published = await retry.chunks.listChunks(f.scope, pdf.sourceId);
    expect(published.filter(chunk => chunk.page !== 1).map(chunk => chunk.page)).toEqual([4]);
  });

  it("does not restore a stale committed proof boundary when saved Vision closes it and live Vision returns null", async () => {
    const texts = ["Problem 1. Decide whether the identity holds.\nAnswer: Yes.",
      "[视觉转写与描述]\n[图片描述]\nProof. The private argument ends. Q.E.D.",
      "Proof. This separate proof is public.", "The public proof ends. ∎"];
    const pdf = await seed(texts);
    const marker = { page: 2, text: "", imagePath: null, hadSealedContent: true, visualKinds: ["scan"],
      inlineProofBoundaryPendingAtEnd: true, publicationSealCommitted: true };
    await f.sql`INSERT INTO opening_pdf_parse_segments(workspace_id,source_id,source_version,parser_profile,page_start,page_end,state,pages)
      VALUES(${f.scope.workspaceId},${pdf.sourceId},1,'pdf-publication-page-seal-v1',2,2,'ready',${f.sql.json([marker])})`;
    const recognizePage = vi.fn(async () => null);
    const retry = await startPdfRetry(pdf.sourceId, texts.map((text, index) => ({
      page: index + 1, text: index === 1 ? "" : text, imagePath: null, visualKinds: index === 1 ? ["scan"] : [],
    })), { recognizePage });
    const result = await retry.run();
    await retry.finish(result.pages);
    expect(recognizePage).toHaveBeenCalledOnce();
    const published = await retry.chunks.listChunks(f.scope, pdf.sourceId);
    expect(published.filter(chunk => chunk.page && chunk.page > 2).map(chunk => chunk.text)).toEqual(texts.slice(2));
    const [row] = await f.sql`SELECT pages->0 AS marker FROM opening_pdf_parse_segments
      WHERE source_id=${pdf.sourceId} AND page_start=2 AND parser_profile='pdf-publication-page-seal-v1'`;
    expect(row?.marker?.publicationSealCommitted).toBe(true);
    expect(row?.marker?.inlineProofBoundaryPendingAtEnd).toBeUndefined();
  });

  it.each(["empty response", "confirmed native seal", "native seal with unverified picture", "batch setup failure"])(
    "withdraws archived images and continuations after %s", async failure => {
      const publicText = "Chapter 2: Geometry";
      const confirmed = failure === "confirmed native seal" || failure === "native seal with unverified picture";
      const nativeText = failure === "native seal with unverified picture" ? "123" : publicText;
      const markerPage = confirmed ? 1 : 2;
      const archived = [publicText, confirmed ? "5 units." : "123", "5 more units."];
      const pdf = await seed(archived);
      await f.sql`UPDATE opening_source_chunks SET image_object_key='archived/image'
        WHERE source_id=${pdf.sourceId} AND page=${markerPage}`;
      const reads: number[] = [];
      const visual = createSourceVisualRecognition({
        repository: { read: async (_scope, { physicalPage }) => {
          reads.push(physicalPage);
          if (physicalPage === 2) throw new Error("Scan cache unavailable");
          return null;
        }, save: vi.fn(), assertCurrent: vi.fn(), ledger: vi.fn(), releasedReservation: vi.fn() },
        gateway: { call: vi.fn() }, budget: vi.fn(), storage: { finalKey: () => "final" }, renderPdf: vi.fn(),
      });
      const retry = await startPdfRetry(pdf.sourceId, [
        { page: 1, text: nativeText, imagePath: null, visualKinds: confirmed || failure === "batch setup failure" ? ["picture"] : [],
          ...(confirmed ? { hadSealedContent: true, sectionSealedAtEnd: true } : {}) },
        { page: 2, text: confirmed ? "" : "123", imagePath: null, visualKinds: confirmed ? [] : ["scan"] },
        { page: 3, text: "5 more units.", imagePath: null, visualKinds: [] },
      ], failure === "batch setup failure" ? { recognizePages: visual.recognizePages } : {
        recognizePage: async () => {
          if (confirmed) throw new Error("Vision unavailable");
          return { text: "", imageObjectKey: "recognized/2" };
        },
      });
      expect((await retry.chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.text)).toEqual(archived);
      await expect(retry.run()).rejects.toThrow(confirmed ? "Vision unavailable"
        : failure === "batch setup failure" ? "Scan cache unavailable" : "no readable content");
      if (failure === "batch setup failure") expect(reads).toEqual([1, 2]);
      const markers = await f.sql`SELECT pages FROM opening_pdf_parse_segments
        WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1'`;
      expect(markers).toEqual([{ pages: [expect.objectContaining({ page: markerPage, publicationSealCommitted: false,
        hadSealedContent: confirmed, sectionSealedAtEnd: confirmed,
        publicationSealUnknown: !confirmed || failure === "native seal with unverified picture",
      })] }]);
      const expected = confirmed ? [] : [publicText];
      for (const state of ["running", "failed", "ready"]) {
        await f.sql`UPDATE opening_sources SET parse_state=${state} WHERE id=${pdf.sourceId}`;
        expect((await retry.chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.text)).toEqual(expected);
      }
      // Exercise the other readers after a status-only write claims the PDF is ready.
      expect((await retry.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).map(chunk => chunk.text)).toEqual(expected);
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: markerPage }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      if (!confirmed) await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 1 }))
        .resolves.toMatchObject({ text: publicText, pages: [1] });
      expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks.map(chunk => chunk.text)).toEqual(expected);
      const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
      expect((await pdf.repository.search(f.scope, query)).map(({ chunk }) => chunk.text)).toEqual(expected);
      expect(await backfilledPages(pdf)).toEqual(confirmed ? [] : [1]);
    },
  );

  it.each([
    { scenario: "later native seal", boundary: 2, section: true, inline: false, unknown: false },
    { scenario: "archived Vision seal", boundary: 1, section: false, inline: true, unknown: false },
    { scenario: "batch with a reusable scan", boundary: 3, section: false, inline: false, unknown: true },
  ])("keeps publication fenced after Vision fails with $scenario", async ({ boundary, section, inline, unknown }) => {
    const native = "Chapter 2: Geometry";
    const savedVision = "[视觉转写与描述]\n[原图忠实转写]\n";
    const savedScan = savedVision + "Public scan notes.";
    const archived = [
      inline ? "[原生提取]\n" + native + "\n\n" + savedVision + native + "\nSolution:" : native,
      unknown ? savedScan : "Archived page text.",
      unknown ? "123" : "5 units.",
      "5 more units.",
    ];
    const pdf = await seed(archived);
    await f.sql`UPDATE opening_source_chunks SET image_object_key='archived/image'
      WHERE source_id=${pdf.sourceId} AND (page=${boundary} OR (${unknown} AND page=2))`;
    const visual = createSourceVisualRecognition({
      repository: {
        read: async (_scope, { physicalPage }) => {
          if (physicalPage === 3) throw new Error("Vision unavailable");
          expect(physicalPage).toBe(1);
          return null;
        },
        save: vi.fn(), assertCurrent: vi.fn(), ledger: vi.fn(), releasedReservation: vi.fn(),
      },
      gateway: { call: vi.fn() }, budget: vi.fn(), storage: { finalKey: () => "final" }, renderPdf: vi.fn(),
    });
    const retry = await startPdfRetry(pdf.sourceId, [
      { page: 1, text: native, imagePath: null, visualKinds: ["picture"] },
      { page: 2, text: unknown || section ? "" : "5 units.", imagePath: null, visualKinds: unknown ? ["scan"] : [],
        ...(section ? { hadSealedContent: true, sectionSealedAtEnd: true } : {}) },
      { page: 3, text: unknown ? "123" : "5 units.", imagePath: null, visualKinds: unknown ? ["scan"] : [] },
      { page: 4, text: "5 more units.", imagePath: null, visualKinds: [] },
    ], unknown ? { recognizePages: visual.recognizePages } : {
      recognizePage: async () => { throw new Error("Vision unavailable"); },
    });
    const { chunks } = retry;
    // The archived inline answer and its first continuation are already hidden on read.
    expect((await chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.text))
      .toEqual(inline ? archived.slice(2) : archived);
    await expect(retry.run()).rejects.toThrow("Vision unavailable");
    expect(await f.sql`SELECT pages FROM opening_pdf_parse_segments
      WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1'`).toEqual([
      { pages: [expect.objectContaining({ page: boundary, hadSealedContent: section || inline,
        sectionSealedAtEnd: section, inlineSealedAtEnd: inline, publicationSealUnknown: unknown,
        publicationSealCommitted: false, ...(inline ? { publicationSealHadPublicPrefix: true } : {}),
      })] },
    ]);
    const expectedPages = unknown ? [1, 2] : section ? [1] : [];
    const publicChunks = await chunks.listForSources(f.scope, [pdf.sourceId]);
    expect(publicChunks.map(({ page }) => page)).toEqual(expectedPages);
    if (unknown) expect(publicChunks[1]).toMatchObject({ text: savedScan, imageObjectKey: "archived/image" });
    expect((await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).map(({ page }) => page)).toEqual(expectedPages);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: boundary }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 4 }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    if (unknown) await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 }))
      .resolves.toMatchObject({ pages: expectedPages, text: savedScan });
    expect(await backfilledPages(pdf)).toEqual(expectedPages);

    // A status write cannot settle the marker or re-admit the stale embeddings.
    await f.sql`UPDATE opening_sources SET parse_state='ready' WHERE id=${pdf.sourceId}`;
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks.map(({ page }) => page)).toEqual(expectedPages);
    expect((await pdf.repository.search(f.scope, query)).map(({ chunk }) => chunk.page).sort()).toEqual(expectedPages);
  });

  it.each([
    { archive: "[视觉转写与描述]\nChapter 1: Intro\nAnswer Key", fullySealed: false },
    { archive: "[视觉转写与描述]\nAnswer Key", fullySealed: true },
    { archive: "Answer Key", fullySealed: false },
    { archive: "Answer Key", fullySealed: true },
  ])("keeps archived Vision provenance on retry (archive: $archive, fully sealed: $fullySealed)", async ({ archive, fullySealed }) => {
    const texts = ["Chapter 1: Intro", "5 units.", "Chapter 2: Rings"];
    const pdf = await seed([archive, ...texts.slice(1)]);
    await f.sql`UPDATE opening_source_chunks SET image_object_key='vision/p1' WHERE source_id=${pdf.sourceId} AND page=1`;
    const pages: PdfSegmentPage[] = texts.map((text, index) => ({ page: index + 1, text, imagePath: null, visualKinds: [] }));
    const initialPages = fullySealed
      ? [{ ...pages[0]!, text: "", hadSealedContent: true, sectionSealedAtEnd: true }, ...pages.slice(1)]
      : pages;
    for (const extracted of [initialPages, pages]) {
      const retry = await startPdfRetry(pdf.sourceId, extracted);
      await expect(retry.run()).resolves.toEqual({ pages: 3 });
      await retry.finish(3);
      const published = await retry.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1);
      expect(published.map(({ page, text }) => [page, text])).toEqual([[3, texts[2]]]);
      const [marker] = await f.sql`SELECT pages FROM opening_pdf_parse_segments
        WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1' AND page_start=1`;
      expect(marker?.pages).toMatchObject([{ hadSealedContent: true, publicationSealCommitted: true,
        sectionSealedAtEnd: true, publicationSealHadPublicPrefix: false, visualKinds: [] }]);
    }
  });

  it.each([false, true].flatMap(failed => [
    { failed, form: "new prose", archivedAnswer: "The answer is deter-\nmined by factoring.",
      freshAnswer: "Voltage is a potential difference.", reflowed: false },
    { failed, form: "ordinary hyphen", archivedAnswer: "The polynomial has three roots.\nThe answer is deter-\nmined by factoring.",
      freshAnswer: "The polynomial has three roots. The answer is determined by factoring.", reflowed: true },
    { failed, form: "soft hyphen", archivedAnswer: "The answer is deter\u00ad\nmined by factoring.",
      freshAnswer: "The answer is determined by factoring.", reflowed: true },
    { failed, form: "CJK wrap", archivedAnswer: "此式由因式分\n解得到。", freshAnswer: "此式由因式分解得到。", reflowed: true },
  ]))("retries an archived native answer ($form, failed retry: $failed)", async ({ failed, archivedAnswer, freshAnswer, reflowed }) => {
    const archived = ["Answer Key", archivedAnswer,
      "Chapter 3: Fields\nThis chapter introduces fields."];
    const pdf = await expectArchivedPdfPages(archived, [3], 2);
    const fresh = ["This introduction explains polynomial rings.", freshAnswer, archived[2]!];
    const pages = fresh.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: [],
    }));
    const readMarker = async () => {
      const [row] = await f.sql`SELECT pages->0 AS marker FROM opening_pdf_parse_segments
        WHERE source_id=${pdf.sourceId} AND page_start=2 AND parser_profile='pdf-publication-page-seal-v1'`;
      return row?.marker;
    };
    if (failed) {
      const first = await startPdfRetry(pdf.sourceId, pages, {}, [2]);
      await expect(first.run()).resolves.toMatchObject({ pages: 2 });
      await first.finish(2);
      expect((await first.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, undefined,
        { unpublishedPdfForRecovery: true })).map(chunk => chunk.page)).toEqual([1, 3]);
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await first.sources.get(f.scope, pdf.sourceId)).toMatchObject({ error: { code: "PARSE_PARTIAL" } });
      const marker = await readMarker();
      expect(marker).toMatchObject({ publicationSealUnknown: true, failedRangeBoundary: true, publicationSealCommitted: true,
        text: "", withheldNativeDigest: expect.stringMatching(/^[a-f0-9]{64}$/u) });
      expect(marker).not.toHaveProperty("hadSealedContent", true);
      expect(marker).not.toHaveProperty("sectionSealedAtEnd", true);
    }
    const retry = await startPdfRetry(pdf.sourceId, pages);
    await expect(retry.run()).resolves.toEqual({ pages: 3 });
    await retry.finish(3);
    expect(await retry.sources.get(f.scope, pdf.sourceId)).toMatchObject({ parseState: "ready", error: null });
    if (reflowed) {
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await readMarker()).toMatchObject({ hadSealedContent: true, sectionSealedAtEnd: true, publicationSealCommitted: true });
    } else {
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).resolves.toMatchObject({ text: fresh[1] });
    }
  });

  it.each(["The complete construction is shown on page 12.", "完整推导见第 12 页。"])(
    "recovers native prose containing a page reference after a conversion failure (%j)", async text => {
      const first = "This introduction explains polynomial rings.";
      const pdf = await seed([first]);
      const pages: PdfSegmentPage[] = [first, text].map((body, index) => ({
        page: index + 1, text: body, imagePath: null, visualKinds: [],
      }));
      const failed = await startPdfRetry(pdf.sourceId, pages, {}, [2]);
      await expect(failed.run()).resolves.toMatchObject({ pages: 1 });
      await failed.finish(1);
      expect(await failed.sources.get(f.scope, pdf.sourceId)).toMatchObject({ error: { code: "PARSE_PARTIAL" } });
      const retry = await startPdfRetry(pdf.sourceId, pages);
      await expect(retry.run()).resolves.toEqual({ pages: 2 });
      await retry.finish(2);
      expect(await retry.sources.get(f.scope, pdf.sourceId)).toMatchObject({ parseState: "ready", error: null });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).resolves.toMatchObject({ text });
    },
  );

  it("persists a same-mode Vision seal across a subsequent native-only retry", async () => {
    const texts = ["Answer Key", "5 units.", "Chapter 3: Fields"];
    const pdf = await seed(texts);
    const pages: PdfSegmentPage[] = texts.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: [],
    }));
    const first = await startPdfRetry(pdf.sourceId, pages);
    await expect(first.run()).resolves.toEqual({ pages: 3 });
    await first.finish(3);
    const readMarker = async () => {
      const [marker] = await f.sql`SELECT pages FROM opening_pdf_parse_segments
        WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1' AND page_start=1`;
      return marker?.pages?.[0];
    };
    expect(await readMarker()).toMatchObject({ sectionSealedAtEnd: true, publicationSealCommitted: true });
    expect(await readMarker()).not.toHaveProperty("visualKinds");

    const nativeRecovery = { ...pages[0]!, text: "Chapter 2: Rings" };
    const recognizePage = vi.fn(async () => ({ text: "Answer Key", imageObjectKey: "vision/key" }));
    const vision = await startPdfRetry(pdf.sourceId,
      [{ ...nativeRecovery, visualKinds: ["picture"] }, ...pages.slice(1)], { recognizePage });
    await expect(vision.run()).resolves.toEqual({ pages: 3 });
    await vision.finish(3);
    expect(recognizePage).toHaveBeenCalledOnce();
    expect(await readMarker()).toMatchObject({ sectionSealedAtEnd: true, publicationSealCommitted: true, visualKinds: ["picture"] });

    const retry = await startPdfRetry(pdf.sourceId, [nativeRecovery, ...pages.slice(1)]);
    await expect(retry.run()).resolves.toEqual({ pages: 3 });
    await retry.finish(3);
    expect((await retry.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).map(({ page, text }) => [page, text]))
      .toEqual([[3, texts[2]]]);
  });

  it.each([false, true])("honors an archived Vision seal after a failed page (fresh description: %s)", async freshDescription => {
    const texts = ["Unavailable.", "Chapter 2: Rings", "5 units.", "Chapter 3: Fields"];
    const pdf = await seed([texts[0]!, "[视觉转写与描述]\nAnswer Key", ...texts.slice(2)]);
    await f.sql`DELETE FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page=1`;
    await f.sql`UPDATE opening_source_chunks SET image_object_key='vision/key' WHERE source_id=${pdf.sourceId} AND page=2`;
    const pages: PdfSegmentPage[] = texts.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: freshDescription && index === 1 ? ["picture"] : [],
    }));
    const recognizePage = freshDescription ? vi.fn(async () => ({
      text: "【图表观察描述，非原文或解答】\nA ring diagram.", imageObjectKey: "vision/page-two",
    })) : undefined;
    const retry = await startPdfRetry(pdf.sourceId, pages, { recognizePage }, [1]);
    await expect(retry.run()).resolves.toEqual({ pages: 3 });
    if (recognizePage) expect(recognizePage).toHaveBeenCalledOnce();
    await retry.finish(3);
    expect(await retry.sources.get(f.scope, pdf.sourceId)).toMatchObject({ error: { code: "PARSE_PARTIAL" } });
    const [marker] = await f.sql`SELECT pages FROM opening_pdf_parse_segments
      WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1' AND page_start=2`;
    expect(marker?.pages).toMatchObject([{ sectionSealedAtEnd: true, publicationSealCommitted: true,
      visualKinds: freshDescription ? ["picture"] : [] }]);
    expect((await retry.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).map(({ page, text }) => [page, text]))
      .toEqual([[4, texts[3]]]);
  });

  it("retains a bracketed qualified section seal after publication drops its heading", async () => {
    const texts = ["【参考答案】x = 3.", "5 units.", "Chapter 2: Rings"];
    const pdf = await seed(texts);
    const retry = await startPdfRetry(pdf.sourceId, texts.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: [],
    })));
    await expect(retry.run()).resolves.toEqual({ pages: 3 });
    await retry.finish(3);
    expect((await retry.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, undefined, { unpublishedPdfForRecovery: true }))
      .map(({ page, text }) => [page, text])).toEqual([[3, texts[2]]]);
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks.map(({ page }) => page)).toEqual([3]);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it.each([
    ["x = 3.", false], ["x = 3.", true], ["Chapter 2: Rings\nx = 3.", true],
  ] as const)(
    "keeps a Vision reopening and filters native %j on repeated retries after predecessor failure=%s", async (nativeText, failed) => {
      const predecessor = failed ? "Unavailable." : "This introduction explains sets and operations.";
      const pdf = await seed([predecessor, "[视觉转写与描述]\nAnswer Key\nx = 3.", "Rings have two operations."]);
      if (failed) await f.sql`DELETE FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page=1`;
      await f.sql`UPDATE opening_source_chunks SET image_object_key='vision/key' WHERE source_id=${pdf.sourceId} AND page=2`;
      expect(await f.sql`SELECT 1 FROM opening_pdf_parse_segments
        WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1'`).toHaveLength(0);
      const recognizePage = vi.fn(async () => ({
        text: "【原图忠实转写，尚需核对】\nChapter 2: Rings\nThis chapter studies polynomial rings.",
        imageObjectKey: "vision/page-two",
      }));
      const pages: PdfSegmentPage[] = [
        { page: 1, text: predecessor, imagePath: null, visualKinds: [] },
        { page: 2, text: nativeText, imagePath: null, visualKinds: ["picture"] },
        { page: 3, text: "Rings have two operations.", imagePath: null, visualKinds: [] },
      ];
      let firstText: string | undefined;
      for (const live of [true, true, false]) {
        const retry = await startPdfRetry(pdf.sourceId, pages, live ? { recognizePage } : {}, failed ? [1] : []);
        await expect(retry.run()).resolves.toEqual({ pages: failed ? 2 : 3 });
        await retry.finish(failed ? 2 : 3);
        if (failed) expect(await retry.sources.get(f.scope, pdf.sourceId)).toMatchObject({ error: { code: "PARSE_PARTIAL" } });
        const published = await retry.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, undefined, { unpublishedPdfForRecovery: true });
        expect(published.map(({ page }) => page)).toEqual(failed ? [2, 3] : [1, 2, 3]);
        const recovered = published.find(({ page }) => page === 2);
        expect(recovered?.text).toContain("Chapter 2: Rings\nThis chapter studies polynomial rings.");
        expect(recovered?.text).not.toContain("x = 3.");
        expect(recovered?.imageObjectKey).toBeNull();
        firstText ??= recovered?.text;
        expect(recovered?.text).toBe(firstText);
        expect(await f.sql`SELECT pages->0 AS marker FROM opening_pdf_parse_segments
          WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1' AND page_start=2`)
          .toMatchObject([{ marker: { hadSealedContent: true, reopenedSection: true, publicationSealCommitted: true,
            publicationSealHadPublicPrefix: true } }]);
        expect(await readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).toMatchObject({ text: firstText });
      }
      expect(recognizePage).toHaveBeenCalledTimes(2);
    },
  );

  it("seals sentence-case assessment sections before publication and index admission", async () => {
    const texts = ["Answers to exercises 1–5", "5 units.", "Chapter 2: Geometry"];
    const pdf = await seed(texts);
    const retry = await startPdfRetry(pdf.sourceId, texts.map((text, index) => ({
      page: index + 1, text, imagePath: null, visualKinds: [],
    })));
    await expect(retry.run()).resolves.toMatchObject({ pages: 3 });
    expect((await retry.chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.text)).toEqual([texts[2]]);
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks.map(chunk => chunk.text)).toEqual([texts[2]]);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("publishes fresh native prose and the continuation on the first retry after unreadable Vision", async () => {
    const texts = ["Public introduction.", "Chapter 2: Geometry\nThis section introduces triangles.", "Public continuation."];
    const pdf = await seed([texts[0]!, "123", texts[2]!]);
    const pages: PdfSegmentPage[] = texts.map((text, index) => ({ page: index + 1, text, imagePath: null, visualKinds: [] }));
    const failed = await startPdfRetry(pdf.sourceId, [pages[0]!,
      { ...pages[1]!, text: "123", visualKinds: ["picture"] }, pages[2]!],
    { recognizePage: async () => ({ text: "[unreadable]", imageObjectKey: "archived/image" }) });
    await expect(failed.run()).resolves.toMatchObject({ pages: 3, degraded: true });
    await failed.finish(3);
    expect((await failed.chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [2], { unpublishedPdfForRecovery: true }))[0]?.text)
      .toContain("[unreadable]");

    const retry = await startPdfRetry(pdf.sourceId, pages);
    await expect(retry.run()).resolves.toEqual({ pages: 3 });
    expect((await retry.chunks.listForSources(f.scope, [pdf.sourceId])).map(({ text, imageObjectKey }) => [text, imageObjectKey]))
      .toEqual(texts.map(text => [text, null]));
    expect(await retry.sources.get(f.scope, pdf.sourceId)).toMatchObject({ parseState: "ready", error: null });
  });

  it("ranks the three admitted pages even with 55 closer pages in the same book", async () => {
    const book = await seed(Array.from({ length: 58 }, (_, i) => `page ${i + 1}`));
    const other = await seed("another book");
    const targets = book.snapshot.chunks.filter(chunk => chunk.page! > 55);
    await book.repository.store(f.scope, book.snapshot, model,
      segmentMaterialChunks(targets).map(segment => ({ ...segment, vector: [0, 1, 0] })));
    const chunkIds = targets.map(chunk => chunk.id);
    const query = { ...model, vector: [1, 0, 0], sourceIds: [book.sourceId], privacyEpoch: book.snapshot.privacyEpoch,
      chunkIds: [...chunkIds, other.snapshot.chunks[0]!.id] };
    const search = (scope: typeof query) => book.repository.search(f.scope, scope);
    expect((await search(query)).map(row => row.chunk.id).sort()).toEqual(chunkIds.sort());
    expect(await search({ ...query, sourceIds: [] })).toEqual([]);
    expect(await search({ ...query, chunkIds: [] })).toEqual([]);
    expect(await search({ ...query, privacyEpoch: query.privacyEpoch + 1 })).toEqual([]);
    expect(await book.repository.hasIndex(f.scope, { ...query, chunkIds: [other.snapshot.chunks[0]!.id] })).toBe(false);
  });

  it("holds a timed-out embedding once, then admits the tutor within the remaining workspace cap", async () => {
    const { sourceId, snapshot, repository } = await seed("matrix kernel");
    const budget = createOpeningBudgetRepository(f.sql, { envCapCents: 10 });
    const retrieve = createOpeningMaterialRetriever(f.sql, budget, { ...model, modelName: "embedding",
      baseUrl: "https://embedding.example.test/v1", apiKey: "fixture", billing: "metered",
      inputCentsPerMillion: 1, requestDimensions: true, dailyRequestCap: null });
    const parentBudget = { id: `study-turn:${randomUUID()}` };
    const input = { courseContext: { courseId: null, materialUse: "citation" as const }, chunks: snapshot.chunks,
      sourceIds: [sourceId], query: "kernel", maxCharacters: 2000, operationId: randomUUID(), parentBudget };
    const send = vi.spyOn(network, "fetchOpeningProvider").mockImplementation((_url, init) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")), { once: true })));
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await retrieve(f.scope, input)).toMatchObject({ mode: "lexical", chunks: snapshot.chunks });
      }
      expect(send).toHaveBeenCalledTimes(1);
      const rows = await f.sql`SELECT state, amount_cents, outcome_unknown_at FROM opening_budget_reservations
        WHERE workspace_id=${f.scope.workspaceId} AND request_id=${`material-query:${input.operationId}`}`;
      expect(rows).toMatchObject([{ state: "reserved", amount_cents: 1, outcome_unknown_at: expect.any(Date) }]);
      const tutor = { purpose: "tutor", parentBudget, requestId: randomUUID() };
      await expect(budget.reserve(f.scope, { ...tutor, amountCents: 10 })).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
      await expect(budget.reserve(f.scope, { ...tutor, amountCents: 9 })).resolves.toMatchObject({ state: "reserved" });
      await budget.release(f.scope, tutor.requestId, "not_sent");
      expect(await budget.isParentNotSent(f.scope, parentBudget.id)).toBe(false);
      expect(await repository.isTurnWithRetrievalNotSent(f.scope, parentBudget.id, retrievalBudgetId(parentBudget.id))).toBe(false);
    } finally {
      send.mockRestore();
    }
  });

  it("enforces aggregate spend and call limits across retrieval and tutor under unlimited daily mode while isolating unknown blocking", async () => {
    const { sourceId, snapshot } = await seed("matrix kernel");
    const unlimitedBudget = createOpeningBudgetRepository(f.sql, { envCapCents: 0, dailyQuotaMode: "unlimited", parentCapCents: 10 });
    const retrieve = createOpeningMaterialRetriever(f.sql, unlimitedBudget, { ...model, modelName: "embedding",
      baseUrl: "https://embedding.example.test/v1", apiKey: "fixture", billing: "metered",
      inputCentsPerMillion: 1, requestDimensions: true, dailyRequestCap: null });
    const turnId = `study-turn:${randomUUID()}`;
    const parentBudget = { id: turnId, maxProviderCalls: 2 };
    const opId = randomUUID();
    const input = { courseContext: { courseId: null, materialUse: "citation" as const }, chunks: snapshot.chunks,
      sourceIds: [sourceId], query: "kernel", maxCharacters: 2000, operationId: opId, parentBudget };
    const send = vi.spyOn(network, "fetchOpeningProvider").mockImplementation((_url, init) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")), { once: true })));
    try {
      expect(await retrieve(f.scope, input)).toMatchObject({ mode: "lexical", chunks: snapshot.chunks });
      expect(await retrieve(f.scope, input)).toMatchObject({ mode: "lexical", chunks: snapshot.chunks });
      expect(send).toHaveBeenCalledTimes(1);

      // Unknown embedding (1c, 1 call) still counts toward the turn family cap (10c, 2 calls).
      await expect(unlimitedBudget.reserve(f.scope, { purpose: "tutor", parentBudget, requestId: randomUUID(), amountCents: 10 }))
        .rejects.toMatchObject({ code: "PARENT_BUDGET_EXCEEDED" });
      // Lexical fallback tutor (9c) is NOT blocked by retrieval's unknown outcome and fits within 10c & 2 calls.
      const tutor = await unlimitedBudget.reserve(f.scope, { purpose: "tutor", parentBudget, requestId: randomUUID(), amountCents: 9 });
      expect(tutor).toMatchObject({ state: "reserved", amountCents: 9, parentInteractionId: turnId });
      await unlimitedBudget.settle(f.scope, tutor.id, 5);
      // 1c embedding + 5c tutor = 6c <= 10c, but 2 family calls already reached maxProviderCalls: 2.
      await expect(unlimitedBudget.reserve(f.scope, { purpose: "tutor", parentBudget, requestId: randomUUID(), amountCents: 1 }))
        .rejects.toMatchObject({ code: "PARENT_BUDGET_CALL_LIMIT" });
    } finally {
      send.mockRestore();
    }
  });

  it("requires a tutor reservation and admits a fresh attempt only when every recorded call was unsent", async () => {
    const repository = createOpeningSourceEmbeddingsRepository(f.sql);
    const budget = createOpeningBudgetRepository(f.sql, { envCapCents: 50 });
    const tutorId = randomUUID(), retrievalId = retrievalBudgetId(tutorId);
    const proof = () => repository.isTurnWithRetrievalNotSent(f.scope, tutorId, retrievalId);
    expect(await proof()).toBe(false);
    const tutor = { requestId: randomUUID(), purpose: "tutor", parentBudget: { id: tutorId }, amountCents: 1 };
    await budget.reserve(f.scope, tutor);
    await budget.release(f.scope, tutor.requestId, "not_sent");
    expect(await proof()).toBe(true);
    const embedding = { ...tutor, purpose: "material-embedding", requestId: randomUUID(), parentBudget: { id: retrievalId } };
    await budget.reserve(f.scope, embedding);
    expect(await proof()).toBe(false);
    await budget.release(f.scope, embedding.requestId, "cancelled");
    expect(await proof()).toBe(true);
    const nestedEmbedding = { ...tutor, purpose: "material-embedding", requestId: randomUUID(), parentBudget: { id: `retrieval:${retrievalId}` } };
    await budget.reserve(f.scope, nestedEmbedding);
    expect(await proof()).toBe(false);
    expect(await budget.isParentNotSent(f.scope, tutorId)).toBe(false);
    await budget.release(f.scope, nestedEmbedding.requestId, "not_sent");
    expect(await proof()).toBe(true);
    expect(await budget.isParentNotSent(f.scope, tutorId)).toBe(true);
    expect(await repository.isTurnWithRetrievalNotSent(f.otherScope, tutorId, retrievalId)).toBe(false);
  });

  it("commits parsing readiness and index outbox together, and supports old-source reindex", async () => {
    const s = await seed("矩阵的零空间");
    const jobs = await f.sql`SELECT j.id,j.payload,o.payload AS dispatch FROM opening_jobs j JOIN opening_outbox o ON o.job_id=j.id
      WHERE j.kind='index-source' AND j.workspace_id=${f.scope.workspaceId} AND j.payload->>'sourceId'=${s.sourceId}`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.payload).toEqual({ sourceId: s.sourceId, sourceVersion: 1 });
    expect(jobs[0]?.dispatch).toMatchObject({ kind: "index-source", sourceId: s.sourceId });
    const rebuilt = await s.repository.reindex(f.scope, s.sourceId);
    expect(rebuilt.jobId).not.toBe(jobs[0]?.id);
    await expect(s.repository.reindex(f.otherScope, s.sourceId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("filters owner, privacy, source version, model and dimensions before cosine distance", async () => {
    const a = await seed("核空间 kernel"), b = await seed("foreign secret", f.otherScope);
    const query = { ...model, sourceIds: [a.sourceId, b.sourceId], vector: [1, 0, 0] };
    expect((await a.repository.search(f.scope, query)).map(row => row.chunk.sourceId)).toEqual([a.sourceId]);
    expect(await a.repository.search({ ...f.scope, ownerUserId: f.otherScope.ownerUserId }, query)).toEqual([]);
    expect(await a.repository.search(f.scope, { ...query, modelKey: "different-model" })).toEqual([]);
    await a.repository.store(f.scope, a.snapshot, { modelKey: "2d-model", dimensions: 2 },
      segmentMaterialChunks(a.snapshot.chunks).map(segment => ({ ...segment, vector: [1, 0] })));
    expect(await a.repository.search(f.scope, query)).toHaveLength(1);
    await f.sql`UPDATE opening_sources SET version=2,parse_state='running' WHERE id=${a.sourceId}`;
    expect(await a.repository.search(f.scope, query)).toEqual([]);
    expect(await a.repository.hasIndex(f.scope, { ...model, sourceIds: [a.sourceId] })).toBe(false);
    // Explicit historical pages remain readable while the replacement is parsing; dense recall uses current versions only.
    expect((await a.repository.authorizeChunks(f.scope, a.snapshot.chunks)).chunks).toEqual(a.snapshot.chunks);
    await expect(a.repository.store(f.scope, a.snapshot, model, [])).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rechecks exclusion/epoch at send and write boundaries and removes excluded lexical chunks", async () => {
    const s = await seed("private mathematics");
    await f.sql`INSERT INTO opening_privacy_exclusions(workspace_id,source_id,deleted_at) VALUES(${f.scope.workspaceId},${s.sourceId},now())`;
    await f.sql`UPDATE workspaces SET privacy_epoch=privacy_epoch+1 WHERE id=${f.scope.workspaceId}`;
    await expect(s.repository.assertCurrent(f.scope, s.snapshot)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(s.repository.store(f.scope, s.snapshot, model, [])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await s.repository.search(f.scope, { ...model, sourceIds: [s.sourceId], vector: [1, 0, 0] })).toEqual([]);
    expect((await s.repository.authorizeChunks(f.scope, s.snapshot.chunks)).chunks).toEqual([]);
    await expect(s.repository.reindex(f.scope, s.sourceId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("keeps long-page tail vectors and cascades them when physical chunks or sources are deleted", async () => {
    const s = await seed("汉".repeat(5000) + "last theorem");
    const found = await s.repository.search(f.scope, { ...model, sourceIds: [s.sourceId], vector: [1, 0, 0] });
    expect(found).toHaveLength(3);
    expect(found.sort((a, b) => a.segmentIndex - b.segmentIndex).map(row => row.chunk.text).join("")).toBe(s.snapshot.chunks[0]!.text);
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(f.scope, { sourceId: s.sourceId, sourceVersion: 1,
      chunks: [{ text: "replacement", page: 1, slideLabel: null, startMs: null, endMs: null, imageObjectKey: null }] });
    expect(await f.sql`SELECT 1 FROM opening_source_embeddings WHERE source_id=${s.sourceId}`).toHaveLength(0);
    const second = await seed("delete cascade");
    await f.sql`DELETE FROM opening_sources WHERE id=${second.sourceId}`;
    expect(await f.sql`SELECT 1 FROM opening_source_embeddings WHERE source_id=${second.sourceId}`).toHaveLength(0);
  });

  it("stores and retrieves adjacent numeric-leading formulas without splitting their math", async () => {
    const prefix = "a".repeat(5998);
    const formulas = "$2x$$y$";
    const pdf = await seed(prefix + formulas);
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    const results = await pdf.repository.search(f.scope, query);
    expect(results.sort((a, b) => a.segmentIndex - b.segmentIndex).map(({ chunk }) => chunk.text))
      .toEqual([prefix, formulas]);
  });

});
