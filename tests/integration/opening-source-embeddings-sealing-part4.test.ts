import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpeningSourceChunksRepository, createOpeningSourceEmbeddingsRepository, readOpeningSourceContent } from "@aistudy/database";
import { preserveOpeningKnowledgeDefinitions, publicPdfSealBoundaries, readCitedChunk } from "../../packages/database/src/repositories/opening-knowledge-definitions";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { createEmbeddingsTestHelpers } from "./fixtures/opening-source-embeddings-helpers";

let f: OpeningFixture;
beforeAll(async () => { f = await createOpeningFixture(); });
afterAll(async () => { await f?.close(); });
const { model, seed, backfilledPages, expectArchivedPdfPages } = createEmbeddingsTestHelpers(() => f);
describe("pgvector material repository (part 4)", { timeout: 30_000 }, () => {
  it("produces byte-for-byte identical Archive SQL answer_lines for adjacent emphasis and interior operators", async () => {
    const cases = [
      ["**Model** **Answer**: No.", "Model Answer: No."],
      ["**Answer:** **No.**", "Answer: No."],
      ["__Answer:__ __No.__", "Answer: No."],
      ["**Answer:** **2**3.**", "Answer: 2**3."],
      ["**Answer: 2**3.**", "Answer: 2**3."],
      ["**Answer: 2 ** 3.**", "Answer: 2 ** 3."],
      ["Answer: 2**3 + 4**5.", "Answer: 2**3 + 4**5."],
      ["Answer: x__1 + y__2.", "Answer: x__1 + y__2."],
    ] as const;
    for (const [rawLine, expectedNormalized] of cases) {
      const pdf = await seed([`1. Find x.\n${rawLine}`, "Public prose after the answer."]);
      await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
      const [row] = await f.sql<{ answer_lines: string }[]>`
        ${publicPdfSealBoundaries(f.sql, f.scope.workspaceId, { sourceIds: [pdf.sourceId], sourceVersion: 1 })}
        SELECT answer_lines FROM pdf_archive_inline_starts WHERE inline_opener`;
      expect(row?.answer_lines).toBe(expectedNormalized);
    }
  });

  it("stores a long display formula intact after a punctuated currency amount", async () => {
    const prefix = "a".repeat(5998) + "$2.50.";
    const formula = "$$" + "x".repeat(6400) + "$$";
    const pdf = await seed(prefix + formula);
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    const results = await pdf.repository.search(f.scope, query);
    const texts = results.sort((a, b) => a.segmentIndex - b.segmentIndex).map(({ chunk }) => chunk.text);
    expect(texts.slice(0, -1).join("")).toBe(prefix);
    expect(texts.at(-1)).toBe(formula);
  });

  it.each([
    "[原生提取]\nAnswer: x = 1\nProof. Done. Q.E.D.\n\n[视觉转写与描述]\n[图片描述]\nAnswer:",
    "[原生提取]\nAnswer: x = 1\nProof. Step 1.\nDone. Q.E.D.\n\n[视觉转写与描述]\n[图片描述]\nAnswer:",
    "[原生提取]\nAnswer: x = 1\nProof. First. Q.E.D.\nProof. Public theorem proof\n\n[视觉转写与描述]\n[图片描述]\nAnswer:",
    "[原生提取]\nAnswer: x = 1. Q.E.D.\nProof. Public theorem proof\n\n[视觉转写与描述]\n[图片描述]\nAnswer:",
    "[原生提取]\nTheorem 1.\n\n[视觉转写与描述]\n[转写]\nAnswer: x = 1\nProof. Done. Q.E.D.\n\n[图片描述]\nAnswer:",
  ])("starts a fresh archived inline seal from an empty auxiliary Answer: after a closed proof (%j)", async pageOne => {
    await expectArchivedPdfPages([
      pageOne,
      "Unlabeled answer continuation on page 2",
      "Chapter 2: Geometry\nPublic prose.",
    ], [3], 2);
  });

  it.each([
    "[原生提取]\nAnswer: x = 1\nProof. Unfinished\n\n[视觉转写与描述]\n[图片描述]\nAnswer:",
    "[原生提取]\nTheorem 1.\nAnswer:\n\n[视觉转写与描述]\n[转写]\nAnswer: x = 1\nProof. Unfinished\n\n[图片描述]\nAnswer:",
    "[视觉转写与描述]\n[图片描述]\nAnswer: x = 1\nProof. First. Q.E.D.\nProof. Unfinished\n\n[不确定处]\nAnswer:",
  ])("keeps unclosed_answer_body true and seals proof continuations when an unclosed proof remains active (%j)", async pageOne => {
    const pages = [
      pageOne,
      "Intermediate step ends with a period.",
      "Final step. Q.E.D.",
      "Chapter 2: Geometry\nPublic prose.",
    ];
    await expectArchivedPdfPages(pages, [4], 2);
    await expectArchivedPdfPages(pages, [4], 3);
    const pdf = await seed(pages);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const rows = await f.sql<{ auxiliary: boolean; last_answer_body: string; unclosed_answer_body: boolean; starts_inline: boolean }[]>`
      ${publicPdfSealBoundaries(f.sql, f.scope.workspaceId, { sourceIds: [pdf.sourceId], sourceVersion: 1 })}
      SELECT auxiliary, last_answer_body, unclosed_answer_body, starts_inline
      FROM pdf_archive_inline_starts WHERE page=1 AND inline_opener ORDER BY position`;
    expect(rows.some(r => r.last_answer_body !== "" && r.unclosed_answer_body)).toBe(true);
    expect(rows.at(-1)).toMatchObject({ auxiliary: true, last_answer_body: "", starts_inline: false });
  });

  it.each([
    "[原生提取]\nAnswer: x = 1\n\n[视觉转写与描述]\n[转写]\nChapter 2: Geometry\n\n[图片描述]\nAnswer:",
    "[原生提取]\nAnswer: x = 1\n\n[视觉转写与描述]\n[转写]\nExercises\n\n[图片描述]\nAnswer:",
    "[原生提取]\nAnswer: x = 1\n\n[视觉转写与描述]\n[转写]\n1. Solve y.\nAnswer: y = 2.\n\n[图片描述]\nAnswer:",
  ])("starts a new archived inline group from auxiliary Answer: after a same-page group boundary (%j)", async pageOne => {
    await expectArchivedPdfPages([
      pageOne,
      "Unlabeled answer continuation on page 2",
      "Chapter 3: Rings\nPublic prose.",
    ], [3], 2);
  });

  it("upgrades auxiliary Answer: + Proof. after a repeated public heading to inline_proof_sealed across periods", async () => {
    const pages = [
      "[原生提取]\nTheorem 1.\nAnswer: x = 1\n\n[视觉转写与描述]\n[转写]\nTheorem 1.\n\n[图片描述]\nAnswer:\n\n[不确定处]\nProof. Step 1.",
      "Intermediate step ends with a period.",
      "Final step. Q.E.D.",
      "Chapter 2: Geometry\nPublic prose.",
    ];
    await expectArchivedPdfPages(pages, [4], 2);
    await expectArchivedPdfPages(pages, [4], 3);
  });

  it("normalizes archived closing ATX hashes in O(N) without regex backtracking and preserves sealing parity", async () => {
    const longSpaces = "## " + " ".repeat(25_000) + "prose";
    const longHashSpaces = "## " + "# ".repeat(25_000) + "prose";
    const pages = [
      "Public introduction.",
      longSpaces,
      longHashSpaces,
      "## Answers ##",
      "Private continuation under Answers.",
      " ## Chapter 2: Rings ## ",
      "## Answer#\n## Title#\n####### Answers ##\n ## ## \n ## \n## ",
    ];
    const expectedPages = [1, 2, 3, 6, 7];
    const pdf = await seed(pages);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const publicChunks = pdf.snapshot.chunks.filter(chunk => expectedPages.includes(chunk.page!));
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0], limit: 32 };

    const t0 = performance.now();
    expect(await chunks.listChunks(f.scope, pdf.sourceId)).toEqual(publicChunks);
    expect(await chunks.listForSources(f.scope, [pdf.sourceId])).toEqual(publicChunks);
    expect(await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [4, 5, ...expectedPages])).toEqual(publicChunks);
    expect(performance.now() - t0).toBeLessThan(1000);

    for (const blockedPage of [4, 5]) {
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: blockedPage }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 7 }))
      .resolves.toMatchObject({ pages: expectedPages, text: pages[6] });
    expect(await backfilledPages(pdf)).toEqual(expectedPages);
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks).toEqual(publicChunks);
    expect([...new Set((await pdf.repository.search(f.scope, query)).map(({ chunk }) => chunk.page))]
      .sort((a, b) => a! - b!)).toEqual(expectedPages);
    expect((await pdf.repository.authorizeChunks(f.scope, pdf.snapshot.chunks)).chunks).toEqual(publicChunks);

    const normalized = await f.sql<{ page: number; raw_line: string }[]>`
      ${publicPdfSealBoundaries(f.sql, f.scope.workspaceId, { sourceIds: [pdf.sourceId], sourceVersion: 1 })}
      SELECT page, raw_line FROM pdf_archive_lines WHERE page IN (2, 3, 4, 6, 7) ORDER BY position`;
    expect(normalized).toEqual([
      { page: 2, raw_line: "## prose" },
      { page: 3, raw_line: longHashSpaces },
      { page: 4, raw_line: "## Answers" },
      { page: 6, raw_line: " ## Chapter 2: Rings" },
      { page: 7, raw_line: "## Answer#" },
      { page: 7, raw_line: "## Title#" },
      { page: 7, raw_line: "####### Answers ##" },
      { page: 7, raw_line: " ##" },
      { page: 7, raw_line: " ## " },
      { page: 7, raw_line: "## " },
    ]);
  });

  it("seals archived answers across empty ATX headings and 张/張 page counters without treating ## ## as a blank break, in O(N) time", async () => {
    const longStarPage = "** ".repeat(25_000) + "Page 42";
    const longUnderSheet = "__ ".repeat(25_000) + "第2张";
    const pages = [
      "Public introduction.",
      "Solutions\n## ##\n1. The result is 42.",
      "## ##\nChapter 2: Vector Spaces\nPublic theorem.",
      "1. Find x.\n## ##\nSolution:\nx = 42",
      "Chapter 3: Linear Maps\nSolutions\n#######\n1. Propositions.",
      "Answer: x = 1\n## ##\nx = 2",
      "Continuation after non-blank empty ATX heading",
      "Chapter 4: Determinants\nPublic definition.",
      "Solutions\nAlgebra | 第2张\n1. The result is 42.",
      "Chapter 5: Eigenvalues\n" + longStarPage,
      "Chapter 6: Quadratic Forms\n" + longUnderSheet,
    ];
    const expectedPages = [1, 3, 5, 8, 10, 11];
    const pdf = await seed(pages);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const publicChunks = pdf.snapshot.chunks.filter(chunk => expectedPages.includes(chunk.page!));
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0], limit: 32 };

    const t0 = performance.now();
    expect(await chunks.listChunks(f.scope, pdf.sourceId)).toEqual(publicChunks);
    expect(await chunks.listForSources(f.scope, [pdf.sourceId])).toEqual(publicChunks);
    expect(await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [2, 4, 6, 7, 9, ...expectedPages])).toEqual(publicChunks);
    expect(performance.now() - t0).toBeLessThan(1000);

    for (const blockedPage of [2, 4, 6, 7, 9]) {
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: blockedPage }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    for (const publicPage of [1, 3, 5, 8]) {
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: publicPage }))
        .resolves.toMatchObject({ pages: expectedPages, text: pages[publicPage - 1] });
    }
    for (const longPublicPage of [10, 11]) {
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: longPublicPage }))
        .resolves.toMatchObject({ pages: expectedPages, page: longPublicPage });
    }
    expect(await backfilledPages(pdf)).toEqual(expectedPages);
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks).toEqual(publicChunks);
    expect([...new Set((await pdf.repository.search(f.scope, query)).map(({ chunk }) => chunk.page))]
      .sort((a, b) => a! - b!)).toEqual(expectedPages);
    expect((await pdf.repository.authorizeChunks(f.scope, pdf.snapshot.chunks)).chunks).toEqual(publicChunks);
  });

  it("enforces Round-63 CommonMark ATX, 4-unit Chinese counters, container paren counters, paired emphasis, inline Solution: 2张, same-page split Solutions, and 2/4/5 JOIN invariants", async () => {
    const nearMatchStarEnd = "Page 42" + "** ".repeat(5_000) + "x";
    const nearMatchSpaceEnd = "Algebra : Page 42" + " ".repeat(5_000) + "x";
    const pages = [
      "Solutions\n######\n1. The result is 42.",
      "Chapter 2: Groups (Lagrange)\nPublic theorem.",
      "Solutions\n###   \n1. The result is 42.",
      "Chapter 2: Linear Maps (Part 1)\nPublic definition.",
      "Solutions\n## **** ##\n1. The result is 42.",
      "Chapter 3: Rings\nSolutions\n## # ##\n1. Propositions.",
      "Chapter 4: Fields\nSolutions\n## ## ##\n1. Propositions.",
      "Solutions\n第2张（共10张）\n1. The result is 42.",
      "Chapter 5: Modules\nPublic module notes.",
      "Solutions\n第2張, 共5張\n1. The result is 42.",
      "Chapter 6: Algebras\nSolutions\n共10张\n1. Propositions.",
      "Solutions\n共5頁第2張\n1. The result is 42.",
      "Chapter 7: Tensors\nPublic tensor notes.",
      "Solutions\n共5张 2张\n1. The result is 42.",
      "Chapter 8: Categories\nPublic category notes.",
      "Answer Key\n1. x = 2",
      "Chapter 2: Algebra (第2张)\n2. y = 3",
      "Chapter 2 (Page 5)\n3. z = 4",
      "第二章 代数（第2张）\n4. w = 5",
      "Chapter 2: 第2张\n5. u = 6",
      "Chapter 9: Homology\nSolutions\n** Page 42\n1. Propositions.",
      "Solutions\n**Page 42**\n1. The result is 42.",
      "Chapter 10: Cohomology\nPublic cohomology notes.",
      "1. Find x.\nSolution: 2张.",
      "1. Find y.\n解答： 2张。",
      "Chapter 11: Sheaves\n" + nearMatchStarEnd + "\n" + nearMatchSpaceEnd,
    ];
    // Pages 1, 3, 5, 8, 10, 12, 14, 16..20, 22, 24, 25 are sealed;
    // Note page 5 ("Solutions\n## **** ##\n1. The result is 42.") seals page 5, and page 6 ("Chapter 3: Rings...") reopens!
    const expectedSingleChunkPages = [2, 4, 6, 7, 9, 11, 13, 15, 21, 23, 26];
    const pdf = await seed(pages);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;

    // Verify defense-in-depth when multiple chunks share the same physical page (split chunks on pages 27..30):
    // page 27: same-page split Solutions across two chunks (both sealed),
    // page 28: Chapter 12 reopening page (public, closes page 27's section seal),
    // page 29: same-page split "1. Find x." + "Solution:\nx = 2." (chunk 1 public, chunk 2 sealed),
    // page 30: auxiliary "[图片描述]\nSolutions" + primary "1. Find z." (both public).
    await f.sql`ALTER TABLE opening_source_chunks DROP CONSTRAINT opening_source_chunks_source_id_source_version_page_key`;
    try {
      const inserted = await f.sql<{ id: string; page: number; text: string }[]>`
        INSERT INTO opening_source_chunks(id,source_id,source_version,page,text,created_at)
        VALUES
          ('00000000-0000-4000-8000-000000000631'::uuid,${pdf.sourceId},1,27,'Solutions',now() + interval '1 millisecond'),
          ('00000000-0000-4000-8000-000000000632'::uuid,${pdf.sourceId},1,27,'1. The result is 42.',now() + interval '2 milliseconds'),
          ('00000000-0000-4000-8000-000000000633'::uuid,${pdf.sourceId},1,28,'Chapter 12: Schemes' || chr(10) || 'Public scheme notes.',now() + interval '3 milliseconds'),
          ('00000000-0000-4000-8000-000000000634'::uuid,${pdf.sourceId},1,29,'1. Find x.',now() + interval '4 milliseconds'),
          ('00000000-0000-4000-8000-000000000635'::uuid,${pdf.sourceId},1,29,'Solution:' || chr(10) || 'x = 2.',now() + interval '5 milliseconds'),
          ('00000000-0000-4000-8000-000000000636'::uuid,${pdf.sourceId},1,30,'Chapter 13: Stacks' || chr(10) || '[图片描述]' || chr(10) || 'Solutions',now() + interval '6 milliseconds'),
          ('00000000-0000-4000-8000-000000000637'::uuid,${pdf.sourceId},1,30,'1. Find z.',now() + interval '7 milliseconds')
        RETURNING id,page,text`;
      expect(inserted).toHaveLength(7);

      const expectedPages = [...expectedSingleChunkPages, 28, 29, 30];
      const chunks = createOpeningSourceChunksRepository(f.sql);

      const t0 = performance.now();
      const listed = await chunks.listChunks(f.scope, pdf.sourceId);
      const forSources = await chunks.listForSources(f.scope, [pdf.sourceId]);
      const atVersion = await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1);
      expect(performance.now() - t0).toBeLessThan(1000);

      expect([...new Set(listed.map(c => c.page))]).toEqual(expectedPages);
      expect(forSources).toEqual(listed);
      expect(atVersion).toEqual(listed);
      expect(listed.filter(c => c.page === 29).map(c => c.text)).toEqual(["1. Find x."]);
      expect(listed.filter(c => c.page === 30)).toHaveLength(2);

      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 27 }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 28 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "Chapter 12: Schemes\nPublic scheme notes." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 29 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 30 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "Chapter 13: Stacks\n[图片描述]\nSolutions\n\n1. Find z." });
    } finally {
      await f.sql`DELETE FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page>=27`;
      await f.sql`ALTER TABLE opening_source_chunks ADD CONSTRAINT opening_source_chunks_source_id_source_version_page_key UNIQUE (source_id, source_version, page)`;
    }

    // Verify raw_line preservation on ######, ###   , ## **** ##, ## # ##, and ## ## ##.
    const rawLines = await f.sql<{ page: number; raw_line: string; atx: boolean; empty_atx: boolean }[]>`
      ${publicPdfSealBoundaries(f.sql, f.scope.workspaceId, { sourceIds: [pdf.sourceId], sourceVersion: 1 })}
      SELECT page, raw_line, atx, empty_atx FROM pdf_archive_lines
      WHERE page IN (1, 3, 5, 6, 7) AND raw_line LIKE '#%' ORDER BY position`;
    expect(rawLines).toEqual([
      { page: 1, raw_line: "######", atx: true, empty_atx: true },
      { page: 3, raw_line: "### ", atx: true, empty_atx: true },
      { page: 5, raw_line: "## ****", atx: true, empty_atx: true },
      { page: 6, raw_line: "## #", atx: true, empty_atx: false },
      { page: 7, raw_line: "## ##", atx: true, empty_atx: false },
    ]);

    // Verify explicit 2 / 4 / 5 JOIN counts across listChunksAtVersion (2), search (4), and readCitedChunk (5).
    const capturedQueries: string[] = [];
    const debugSql = postgres(process.env.OPENING_TEST_DATABASE_URL!, {
      max: 1,
      debug: (_, query) => {
        if (query.trimStart().startsWith("WITH pdf_read_sources")) capturedQueries.push(query);
      },
    });
    try {
      await createOpeningSourceChunksRepository(debugSql).listChunksAtVersion(f.scope, pdf.sourceId, 1);
      await createOpeningSourceEmbeddingsRepository(debugSql).search(f.scope, { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] });
      const courseId = randomUUID();
      const citedChunkId = pdf.snapshot.chunks[1]!.id;
      await debugSql.begin(async tx => {
        await tx`INSERT INTO opening_source_versions(source_id,version,workspace_id,bytes,sha256,availability)
          SELECT id,version,workspace_id,bytes,sha256,'available' FROM opening_sources WHERE id=${pdf.sourceId} ON CONFLICT DO NOTHING`;
        await tx`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${courseId},${f.scope.workspaceId},'JOIN check',${courseId})`;
        await tx`INSERT INTO course_asset_memberships(id,workspace_id,course_id,asset_type,asset_id,role,sort_order,visibility)
          VALUES(${randomUUID()},${f.scope.workspaceId},${courseId},'source',${pdf.sourceId},'core',0,'course')`;
        await tx`INSERT INTO opening_course_knowledge(workspace_id,owner_user_id,course_id,version,snapshot,source_versions)
          VALUES(${f.scope.workspaceId},${f.scope.ownerUserId},${courseId},1,${tx.json({
            courseId, version: 1, nodes: [{ id: randomUUID(), courseId, label: "Page 2", kind: "concept", evidenceChunkIds: [citedChunkId], status: "supported" }], edges: [],
          })},${tx.json({ [pdf.sourceId]: 1 })})`;
        await preserveOpeningKnowledgeDefinitions(tx, f.scope, pdf.sourceId, 1);
        await tx`DELETE FROM opening_course_knowledge WHERE course_id=${courseId}`;
        await tx`DELETE FROM course_asset_memberships WHERE course_id=${courseId}`;
        await tx`DELETE FROM courses WHERE id=${courseId}`;
      });
      expect(capturedQueries[0]?.match(/\bJOIN\b/giu)).toHaveLength(2);
      expect(capturedQueries[1]?.match(/\bJOIN\b/giu)).toHaveLength(4);
      expect(capturedQueries[2]?.match(/\bJOIN\b/giu)).toHaveLength(5);
    } finally {
      await debugSql.end({ timeout: 5 });
    }
    expect(await backfilledPages(pdf)).toEqual(expectedSingleChunkPages);
  });

  it("seals 3-chunk same-page answer continuations, preserves worked examples across running container headings, and honors same-page reopenings across reader and retrieval", async () => {
    const workedExample = "Worked Example 1: Solve x = 2.";
    const singleChunkPages = [
      `${workedExample}\nChapter 2: Algebra (第2张)\nSolution: 2张`,
      `${workedExample}\n第二章 代数（第2张）\nSolution: 2张`,
      `${workedExample}\nChapter 2: 第2张\nSolution: 2张`,
      `${workedExample}\nChapter 2: Groups (Lagrange)\nSolution: 2张`,
      "Chapter 3: Public Summary\nEvery field is an integral domain.",
    ];
    const pdf = await seed(singleChunkPages);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;

    // Pages 6..13 carry multi-chunk same-page topologies:
    // page 6: ["1. Find x.", "Solution:", "x = 2"] -> only "1. Find x." stays public;
    // page 7: ["Chapter 4", "Answer:", "x = 2"] -> only "Chapter 4" stays public;
    // page 8: ["Problem 1.", "Official Solution:", "x = 2"] -> only "Problem 1." stays public;
    // page 9: ["Answer:", "1. The result is 42.", "2. Next answer."] -> entire page sealed;
    // page 10: ["1. Find x.", "Solution: x = 2.", "## Theorem 2.1\nEvery cyclic group is abelian."] -> chunks 0 & 2 public;
    // page 11: ["1. Find x.", "Solution:\nx = 2.", "2. Find y."] -> chunks 0 & 2 public;
    // page 12: ["1. Find x.", "Solution:\nx = 2.", "Therefore x = 2."] -> only "1. Find x." public;
    // page 13: ["Worked Example 1: Factor x^2 - 1.", "Solution:", "(x - 1)(x + 1)."] -> all 3 chunks public.
    await f.sql`ALTER TABLE opening_source_chunks DROP CONSTRAINT opening_source_chunks_source_id_source_version_page_key`;
    try {
      const extraSpecs: Array<[string, number, string, number]> = [
        ["00000000-0000-4000-8000-000000006401", 6, "1. Find x.", 1],
        ["00000000-0000-4000-8000-000000006402", 6, "Solution:", 2],
        ["00000000-0000-4000-8000-000000006403", 6, "x = 2", 3],
        ["00000000-0000-4000-8000-000000006404", 7, "Chapter 4", 4],
        ["00000000-0000-4000-8000-000000006405", 7, "Answer:", 5],
        ["00000000-0000-4000-8000-000000006406", 7, "x = 2", 6],
        ["00000000-0000-4000-8000-000000006407", 8, "Problem 1.", 7],
        ["00000000-0000-4000-8000-000000006408", 8, "Official Solution:", 8],
        ["00000000-0000-4000-8000-000000006409", 8, "x = 2", 9],
        ["00000000-0000-4000-8000-000000006410", 9, "Answer:", 10],
        ["00000000-0000-4000-8000-000000006411", 9, "1. The result is 42.", 11],
        ["00000000-0000-4000-8000-000000006412", 9, "2. Next answer.", 12],
        ["00000000-0000-4000-8000-000000006416", 10, "1. Find x.", 13],
        ["00000000-0000-4000-8000-000000006417", 10, "Solution: x = 2.", 14],
        ["00000000-0000-4000-8000-000000006418", 10, "## Theorem 2.1\nEvery cyclic group is abelian.", 15],
        ["00000000-0000-4000-8000-000000006419", 11, "1. Find x.", 16],
        ["00000000-0000-4000-8000-000000006420", 11, "Solution:\nx = 2.", 17],
        ["00000000-0000-4000-8000-000000006421", 11, "2. Find y.", 18],
        ["00000000-0000-4000-8000-000000006422", 12, "1. Find x.", 19],
        ["00000000-0000-4000-8000-000000006423", 12, "Solution:\nx = 2.", 20],
        ["00000000-0000-4000-8000-000000006424", 12, "Therefore x = 2.", 21],
        ["00000000-0000-4000-8000-000000006413", 13, "Worked Example 1: Factor x^2 - 1.", 22],
        ["00000000-0000-4000-8000-000000006414", 13, "Solution:", 23],
        ["00000000-0000-4000-8000-000000006415", 13, "(x - 1)(x + 1).", 24],
      ];
      for (const [id, page, text, ms] of extraSpecs) {
        await f.sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text,created_at)
          VALUES(${id}::uuid,${pdf.sourceId},1,${page},${text},now() + (${ms} * interval '1 millisecond'))`;
        await f.sql`INSERT INTO opening_source_embeddings(chunk_id,source_id,source_version,model_key,dimensions,segment_index,text,embedding)
          VALUES(${id}::uuid,${pdf.sourceId},1,${model.modelKey},${model.dimensions},0,${text},'[1,0,0]'::vector)`;
      }

      const expectedPages = [1, 2, 3, 5, 6, 7, 8, 10, 11, 12, 13];
      const chunks = createOpeningSourceChunksRepository(f.sql);
      const t0 = performance.now();
      const listed = await chunks.listChunks(f.scope, pdf.sourceId);
      const forSources = await chunks.listForSources(f.scope, [pdf.sourceId]);
      const atVersion = await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1);
      const searched = await pdf.repository.search(f.scope, { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] });
      expect(performance.now() - t0).toBeLessThan(1000);

      expect(forSources).toEqual(listed);
      expect(atVersion).toEqual(listed);
      expect([...new Set(listed.map(c => c.page))]).toEqual(expectedPages);
      expect(listed.filter(c => c.page === 6).map(c => c.text)).toEqual(["1. Find x."]);
      expect(listed.filter(c => c.page === 7).map(c => c.text)).toEqual(["Chapter 4"]);
      expect(listed.filter(c => c.page === 8).map(c => c.text)).toEqual(["Problem 1."]);
      expect(listed.filter(c => c.page === 9)).toEqual([]);
      expect(listed.filter(c => c.page === 10).map(c => c.text)).toEqual([
        "1. Find x.", "## Theorem 2.1\nEvery cyclic group is abelian.",
      ]);
      expect(listed.filter(c => c.page === 11).map(c => c.text)).toEqual(["1. Find x.", "2. Find y."]);
      expect(listed.filter(c => c.page === 12).map(c => c.text)).toEqual(["1. Find x."]);
      expect(listed.filter(c => c.page === 13).map(c => c.text)).toEqual([
        "Worked Example 1: Factor x^2 - 1.", "Solution:", "(x - 1)(x + 1).",
      ]);

      const searchedIds = new Set(searched.map(s => s.chunk.id));
      expect(searchedIds).toEqual(new Set(listed.map(c => c.id)));
      expect(searchedIds.has("00000000-0000-4000-8000-000000006402")).toBe(false);
      expect(searchedIds.has("00000000-0000-4000-8000-000000006403")).toBe(false);

      for (const blockedPage of [4, 9]) {
        await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: blockedPage }))
          .rejects.toMatchObject({ code: "NOT_FOUND" });
      }
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 6 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 10 }))
        .resolves.toMatchObject({
          pages: expectedPages,
          text: "1. Find x.\n\n## Theorem 2.1\nEvery cyclic group is abelian.",
        });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 11 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x.\n\n2. Find y." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 12 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 13 }))
        .resolves.toMatchObject({
          pages: expectedPages,
          text: "Worked Example 1: Factor x^2 - 1.\n\nSolution:\n\n(x - 1)(x + 1).",
        });

      // Verify owner/privacy/version isolation on the multi-chunk PDF (< 1s).
      const isoStart = performance.now();
      await expect(readOpeningSourceContent(f.sql, { ...f.scope, ownerUserId: randomUUID() }, pdf.sourceId, { page: 6 }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { version: 2, page: 6 }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await f.sql`INSERT INTO opening_privacy_exclusions(workspace_id,source_id) VALUES(${f.scope.workspaceId},${pdf.sourceId})`;
      try {
        expect(await pdf.repository.search(f.scope, { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] })).toEqual([]);
      } finally {
        await f.sql`DELETE FROM opening_privacy_exclusions WHERE workspace_id=${f.scope.workspaceId} AND source_id=${pdf.sourceId}`;
      }
      expect(performance.now() - isoStart).toBeLessThan(1000);
    } finally {
      await f.sql`DELETE FROM opening_source_embeddings WHERE source_id=${pdf.sourceId} AND chunk_id IN (
        SELECT id FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page>=6)`;
      await f.sql`DELETE FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page>=6`;
      await f.sql`ALTER TABLE opening_source_chunks ADD CONSTRAINT opening_source_chunks_source_id_source_version_page_key UNIQUE (source_id, source_version, page)`;
    }
  });

  it("enforces Round-65 standalone numbered openers, sibling image suppression, cross-page reader state, multi-chunk proof windows, auxiliary isolation, and post-Q.E.D. Proof visibility", async () => {
    // 1. Cross-page standalone numbered/explanation openers seal Page 2 and reopen on Page 3.
    for (const label of [
      "答案 1：", "答案 1、", "答案 1。", "参考答案 1：", "Answer to Exercise 1:", "Key 1:",
      "Answers 1:", "Solution to Exercise 1:", "解 1：", "解答 1：", "解析 1：", "解析：",
      "详解：", "【解析】", "Official Answer 1", "Official Solution 1.",
    ]) {
      await expectArchivedPdfPages([`1. Find x.\n${label}`, "x = 2.", "Chapter 2: Groups"], [3], 2);
    }
    await expectArchivedPdfPages(["1. Find x.\n答案 1。x = 2。", "Public prose after answer."], [2], 1);

    // 2. Multi-chunk archive topologies for Findings #1..#6 + sibling imageObjectKey suppression.
    const pdf = await seed(["Worked Example 1: Factor x^2 - 1."]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    await f.sql`ALTER TABLE opening_source_chunks DROP CONSTRAINT opening_source_chunks_source_id_source_version_page_key`;
    try {
      const specs: Array<[string, number, string, string | null, number]> = [
        // Page 2 (Finding #3): multi-chunk worked example continuation from 1-chunk Page 1 + clean image retained.
        ["00000000-0000-4000-8000-000000006501", 2, "Solution:", "scan/p2-sol.png", 1],
        ["00000000-0000-4000-8000-000000006502", 2, "(x - 1)(x + 1).", "scan/p2-body.png", 2],
        // Page 3 (Finding #1 + #2): standalone numbered label "答案 1：" seals chunk 3, suppresses sibling image, drops blank image-only row in listForSources.
        ["00000000-0000-4000-8000-000000006503", 3, "1. Find x.", "scan/p3-q.png", 3],
        ["00000000-0000-4000-8000-000000006504", 3, "   ", "scan/p3-blank.png", 4],
        ["00000000-0000-4000-8000-000000006505", 3, "答案 1：", "scan/p3-lbl.png", 5],
        ["00000000-0000-4000-8000-000000006506", 3, "x = 2.", "scan/p3-ans.png", 6],
        // Page 4 (Finding #4 single-page multi-chunk proof): chunks before proof_start and after ∎ stay public, image suppressed.
        ["00000000-0000-4000-8000-000000006507", 4, "1. Find x.", "scan/p4-q.png", 7],
        ["00000000-0000-4000-8000-000000006508", 4, "Solution: Proof. Substitution gives x = 2. ∎", "scan/p4-pf.png", 8],
        ["00000000-0000-4000-8000-000000006509", 4, "Chapter 2: Groups", null, 9],
        // Pages 5..7 (Finding #4 multi-page proof): starts mid-page on Page 5, covers full Page 6, closes mid-page at ∎ before Chapter 3 on Page 7.
        ["00000000-0000-4000-8000-000000006510", 5, "1. Prove associativity.", "scan/p5-q.png", 10],
        ["00000000-0000-4000-8000-000000006511", 5, "Solution: Proof. Begin private derivation.", null, 11],
        ["00000000-0000-4000-8000-000000006512", 6, "Intermediate private derivation on page 6.", null, 12],
        ["00000000-0000-4000-8000-000000006513", 7, "Conclude private derivation. ∎", null, 13],
        ["00000000-0000-4000-8000-000000006514", 7, "Chapter 3: Rings", "scan/p7-ch.png", 14],
        // Pages 8..9 (Finding #5): auxiliary Vision inline answer in Chunk 0 on Page 8 isolated from same-page primary Chunk 1 and Page 9.
        ["00000000-0000-4000-8000-000000006515", 8, "1. Find x.\n[图片描述]\nAnswer: x = 2", "scan/p8-aux.png", 15],
        ["00000000-0000-4000-8000-000000006516", 8, "2. Find y.", "scan/p8-q2.png", 16],
        ["00000000-0000-4000-8000-000000006517", 9, "Public prose after isolated auxiliary block.", null, 17],
        // Pages 10..11 (Finding #6): post-Q.E.D. "Proof: Another theorem." does not upgrade to first_proof on Page 10 or Page 11.
        ["00000000-0000-4000-8000-000000006518", 10, "1. Find x.", null, 18],
        ["00000000-0000-4000-8000-000000006519", 10, "Solution: Q.E.D.", null, 19],
        ["00000000-0000-4000-8000-000000006520", 10, "Proof: Another theorem.", null, 20],
        ["00000000-0000-4000-8000-000000006521", 11, "Public continuation of that theorem proof.", null, 21],
        // Pages 12..13 (Round 66 P1): standalone singular assessment heading seals same-page continuation, while same-line terminal body closes cleanly.
        ["00000000-0000-4000-8000-000000006522", 12, "1. Review prompt.", null, 22],
        ["00000000-0000-4000-8000-000000006523", 12, "Answer to Review Question 1:", null, 23],
        ["00000000-0000-4000-8000-000000006524", 12, "Yes.", null, 24],
        ["00000000-0000-4000-8000-000000006525", 13, "1. Self-check prompt.", null, 25],
        ["00000000-0000-4000-8000-000000006526", 13, "Key to the Self-Check Exercise #1: True.", null, 26],
        ["00000000-0000-4000-8000-000000006527", 13, "2. Solve y + 1 = 3.", null, 27],
      ];
      for (const [id, page, text, imageKey, ms] of specs) {
        await f.sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text,image_object_key,created_at)
          VALUES(${id}::uuid,${pdf.sourceId},1,${page},${text},${imageKey},now() + (${ms} * interval '1 millisecond'))`;
        if (text.trim()) {
          await f.sql`INSERT INTO opening_source_embeddings(chunk_id,source_id,source_version,model_key,dimensions,segment_index,text,embedding)
            VALUES(${id}::uuid,${pdf.sourceId},1,${model.modelKey},${model.dimensions},0,${text},'[1,0,0]'::vector)`;
        }
      }

      const chunksRepo = createOpeningSourceChunksRepository(f.sql);
      const listed = await chunksRepo.listChunks(f.scope, pdf.sourceId);
      const atVersion = await chunksRepo.listChunksAtVersion(f.scope, pdf.sourceId, 1);
      const forSources = await chunksRepo.listForSources(f.scope, [pdf.sourceId]);
      const snap = await pdf.repository.snapshot(f.scope, pdf.sourceId, 1);
      const searched = await pdf.repository.search(f.scope, { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] });

      expect(atVersion).toEqual(listed);
      expect(snap?.chunks).toEqual(listed);
      // Page 3's whitespace-only chunk ("00000000-0000-4000-8000-000000006504") has its image suppressed, so listForSources omits it!
      expect(forSources.map(c => c.id)).toEqual(listed.filter(c => c.id !== "00000000-0000-4000-8000-000000006504").map(c => c.id));
      expect(forSources.some(c => !c.text.trim() && c.imageObjectKey === null)).toBe(false);

      // Page 2 has no sealed siblings -> retains imageObjectKey; Pages 3, 4, 5, 7, 8 have sealed siblings -> imageObjectKey suppressed to null!
      expect(listed.filter(c => c.page === 2).map(c => [c.text, c.imageObjectKey])).toEqual([
        ["Solution:", "scan/p2-sol.png"],
        ["(x - 1)(x + 1).", "scan/p2-body.png"],
      ]);
      expect(listed.filter(c => c.page === 3).map(c => [c.text, c.imageObjectKey])).toEqual([
        ["1. Find x.", null],
        ["   ", null],
      ]);
      expect(listed.filter(c => c.page === 4).map(c => [c.text, c.imageObjectKey])).toEqual([
        ["1. Find x.", null],
        ["Chapter 2: Groups", null],
      ]);
      expect(listed.filter(c => c.page === 5).map(c => [c.text, c.imageObjectKey])).toEqual([
        ["1. Prove associativity.", null],
      ]);
      expect(listed.filter(c => c.page === 6)).toEqual([]);
      expect(listed.filter(c => c.page === 7).map(c => [c.text, c.imageObjectKey])).toEqual([
        ["Chapter 3: Rings", null],
      ]);
      expect(listed.filter(c => c.page === 8).map(c => [c.text, c.imageObjectKey])).toEqual([
        ["2. Find y.", null],
      ]);
      expect(listed.filter(c => c.page === 9).map(c => c.text)).toEqual([
        "Public prose after isolated auxiliary block.",
      ]);
      expect(listed.filter(c => c.page === 10).map(c => c.text)).toEqual([
        "1. Find x.", "Proof: Another theorem.",
      ]);
      expect(listed.filter(c => c.page === 11).map(c => c.text)).toEqual([
        "Public continuation of that theorem proof.",
      ]);
      expect(listed.filter(c => c.page === 12).map(c => c.text)).toEqual([
        "1. Review prompt.",
      ]);
      expect(listed.filter(c => c.page === 13).map(c => c.text)).toEqual([
        "1. Self-check prompt.", "2. Solve y + 1 = 3.",
      ]);

      // Recovery mode still preserves raw imageObjectKey on Page 3.
      const recoveryPage3 = await chunksRepo.listChunksAtVersion(f.scope, pdf.sourceId, 1, [3], { unpublishedPdfForRecovery: true });
      expect(recoveryPage3.map(c => [c.text, c.imageObjectKey])).toEqual([
        ["1. Find x.", "scan/p3-q.png"],
        ["   ", "scan/p3-blank.png"],
        ["答案 1：", "scan/p3-lbl.png"],
        ["x = 2.", "scan/p3-ans.png"],
      ]);

      // search and authorizeChunks also suppress imageObjectKey on pages with sealed siblings while keeping clean pages intact.
      const searchedById = new Map(searched.map(s => [s.chunk.id, s.chunk]));
      expect(searchedById.get("00000000-0000-4000-8000-000000006501")?.imageObjectKey).toBe("scan/p2-sol.png");
      expect(searchedById.get("00000000-0000-4000-8000-000000006503")?.imageObjectKey).toBeNull();
      expect(searchedById.get("00000000-0000-4000-8000-000000006514")?.imageObjectKey).toBeNull();
      expect(searchedById.get("00000000-0000-4000-8000-000000006516")?.imageObjectKey).toBeNull();
      expect(searchedById.has("00000000-0000-4000-8000-000000006506")).toBe(false);
      expect(searchedById.has("00000000-0000-4000-8000-000000006519")).toBe(false);
      expect(searchedById.has("00000000-0000-4000-8000-000000006520")).toBe(true);

      const staleCallerChunk = { ...listed.find(c => c.id === "00000000-0000-4000-8000-000000006503")!, imageObjectKey: "scan/p3-q.png" };
      const cleanCallerChunk = listed.find(c => c.id === "00000000-0000-4000-8000-000000006501")!;
      const sealedCallerChunk = { ...staleCallerChunk, id: "00000000-0000-4000-8000-000000006506", text: "x = 2" };
      const authorized = await pdf.repository.authorizeChunks(f.scope, [staleCallerChunk, cleanCallerChunk, sealedCallerChunk]);
      expect(authorized.chunks).toEqual([
        { ...staleCallerChunk, imageObjectKey: null },
        cleanCallerChunk,
      ]);

      // readOpeningSourceContent matches SQL across cross-page worked examples, proof windows, auxiliary isolation, and post-Q.E.D. Proof.
      const expectedPages = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13];
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "Solution:\n\n(x - 1)(x + 1)." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x.\n\n   " });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 4 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x.\n\nChapter 2: Groups" });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 6 }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 7 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "Chapter 3: Rings" });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 8 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "2. Find y." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 10 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Find x.\n\nProof: Another theorem." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 12 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Review prompt." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 13 }))
        .resolves.toMatchObject({ pages: expectedPages, text: "1. Self-check prompt.\n\n2. Solve y + 1 = 3." });

      // readCitedChunk & preserveOpeningKnowledgeDefinitions suppress imageObjectKey on Page 3 while retaining "1. Find x." definition, and drop sealed sibling "x = 2".
      const courseId = randomUUID();
      const publicNodeId = randomUUID();
      const sealedNodeId = randomUUID();
      await f.sql.begin(async tx => {
        await tx`INSERT INTO opening_source_versions(source_id,version,workspace_id,bytes,sha256,availability)
          SELECT id,version,workspace_id,bytes,sha256,'available' FROM opening_sources WHERE id=${pdf.sourceId} ON CONFLICT DO NOTHING`;
        await tx`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${courseId},${f.scope.workspaceId},'R65 cited',${courseId})`;
        await tx`INSERT INTO course_asset_memberships(id,workspace_id,course_id,asset_type,asset_id,role,sort_order,visibility)
          VALUES(${randomUUID()},${f.scope.workspaceId},${courseId},'source',${pdf.sourceId},'core',0,'course')`;
        await tx`INSERT INTO opening_course_knowledge(workspace_id,owner_user_id,course_id,version,snapshot,source_versions)
          VALUES(${f.scope.workspaceId},${f.scope.ownerUserId},${courseId},1,${tx.json({
            courseId, version: 1,
            nodes: [
              { id: publicNodeId, courseId, label: "Question 1", kind: "concept", evidenceChunkIds: ["00000000-0000-4000-8000-000000006503"], status: "supported" },
              { id: sealedNodeId, courseId, label: "Answer 1", kind: "concept", evidenceChunkIds: ["00000000-0000-4000-8000-000000006506"], status: "supported" },
            ],
            edges: [],
          })},${tx.json({ [pdf.sourceId]: 1 })})`;
        const spans = new Map();
        const citedPublic = await readCitedChunk(tx, f.scope, courseId, "00000000-0000-4000-8000-000000006503", spans);
        const citedClean = await readCitedChunk(tx, f.scope, courseId, "00000000-0000-4000-8000-000000006501", spans);
        const citedSealed = await readCitedChunk(tx, f.scope, courseId, "00000000-0000-4000-8000-000000006506", spans);
        expect(citedPublic).toMatchObject({ id: "00000000-0000-4000-8000-000000006503", text: "1. Find x.", imageObjectKey: null });
        expect(citedClean).toMatchObject({ id: "00000000-0000-4000-8000-000000006501", text: "Solution:", imageObjectKey: "scan/p2-sol.png" });
        expect(citedSealed).toBeUndefined();
        await preserveOpeningKnowledgeDefinitions(tx, f.scope, pdf.sourceId, 1);
        const [graphRow] = await tx<{ node_definitions: Record<string, string> }[]>`
          SELECT node_definitions FROM opening_course_knowledge WHERE course_id=${courseId}`;
        expect(graphRow?.node_definitions[publicNodeId]).toContain("1. Find x.");
        expect(graphRow?.node_definitions[sealedNodeId]).toBeUndefined();
        await tx`DELETE FROM opening_course_knowledge WHERE course_id=${courseId}`;
        await tx`DELETE FROM course_asset_memberships WHERE course_id=${courseId}`;
        await tx`DELETE FROM courses WHERE id=${courseId}`;
      });
    } finally {
      await f.sql`DELETE FROM opening_source_embeddings WHERE source_id=${pdf.sourceId} AND chunk_id IN (
        SELECT id FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page>=2)`;
      await f.sql`DELETE FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page>=2`;
      await f.sql`ALTER TABLE opening_source_chunks ADD CONSTRAINT opening_source_chunks_source_id_source_version_page_key UNIQUE (source_id, source_version, page)`;
    }
  });

  it("enforces Round-66 singular numbered and #-prefixed assessment answer headings across standalone, same-line, and section-range boundaries", async () => {
    for (const label of [
      "Answer to Exercise #1:", "Answer to Review Question 1:", "Solution to Practice Problem #2:",
      "Key to the Self-Check Exercise #1:", "Answer #1:", "Solution #1:", "Official Solution #1.",
      "Official Solution to Practice Problem #1.", "Answers to Selected Exercise #1:",
    ]) {
      await expectArchivedPdfPages([`1. Find x.\n${label}`, "x = 2.", "Chapter 2: Groups"], [3], 2);
    }
    for (const doneLabel of [
      "Answer to Exercise #1: x = 2.", "Answer to Review Question 1: Yes.",
      "Solution to Practice Problem #2: x = 2.", "Key to the Self-Check Exercise #1: True.",
      "Official Solution #1. x = 2.",
    ]) {
      await expectArchivedPdfPages([`1. Find x.\n${doneLabel}`, "Public prose after answer."], [2], 1);
    }
    for (const sectionHeading of ["Answers to Exercises #1-#5", "Answer to Review Questions 1-3", "Answer to Exercise:"]) {
      await expectArchivedPdfPages([`${sectionHeading}\n1. x = 2.`, "2. y = 3.", "Chapter 2: Groups"], [3], 2);
    }
  });
});
