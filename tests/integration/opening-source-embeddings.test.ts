import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpeningJobRepository, createOpeningPdfSegmentsRepository, createOpeningSourceChunksRepository, openingJobScope, readOpeningSourceContent } from "@aistudy/database";
import { publicPdfSealBoundaries } from "../../packages/database/src/repositories/opening-knowledge-definitions";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { createEmbeddingsTestHelpers } from "./fixtures/opening-source-embeddings-helpers";

let f: OpeningFixture;
beforeAll(async () => { f = await createOpeningFixture(); });
afterAll(async () => { await f?.close(); });
const { model, seed, startPdfRetry, backfilledPages, expectArchivedPdfPages } = createEmbeddingsTestHelpers(() => f);
describe("pgvector material repository (part 1)", { timeout: 30_000 }, () => {
  it("stores a failed boundary on the conversion row and hides the archived continuation from direct reads", async () => {
    const pdf = await seed(["", "Public introduction.", "5 units.", "Answers to Review Questions\nx = 3."]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf',parse_state='running' WHERE id=${pdf.sourceId}`;
    const jobs = createOpeningJobRepository(f.sql);
    const job = await jobs.createOnce(f.scope, { kind: "parse", key: randomUUID(),
      payload: { sourceId: pdf.sourceId, sourceVersion: 1 }, privacyEpoch: await jobs.workspacePrivacyEpoch(f.scope.workspaceId) });
    const claimed = await jobs.claim(job.id);
    expect(claimed?.claimToken).toBeTruthy();
    const scope = openingJobScope(claimed!);
    const segments = createOpeningPdfSegmentsRepository(f.sql);
    const range = { sourceId: pdf.sourceId, sourceVersion: 1, parserProfile: "pdf-test-native", pageStart: 3, pageEnd: 3 };
    const failure = { state: "failed", errorCode: "conversion_failed" } as const;
    const boundary = { page: 3, text: "", imagePath: null, publicationSealUnknown: true };
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 1 })).resolves.toMatchObject({
      pages: [1, 2, 3], text: "",
    });
    await expect(segments.save(scope, range, failure, undefined, [{ ...boundary, page: 4 }]))
      .rejects.toThrow("invalid failed PDF segment publication markers");
    expect(await segments.read(scope, range)).toBeNull();
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 })).resolves.toMatchObject({ text: "5 units." });

    await segments.save(scope, range, failure, undefined, [boundary]);
    expect(await segments.read(scope, range)).toEqual(failure);
    expect(await f.sql`SELECT parser_profile,state FROM opening_pdf_parse_segments WHERE source_id=${pdf.sourceId}`).toEqual([
      { parser_profile: "pdf-test-native/publication-failure-pending-3", state: "failed" },
    ]);
    for (const state of ["running", "failed"]) {
      await f.sql`UPDATE opening_sources SET parse_state=${state},updated_at=now() WHERE id=${pdf.sourceId}`;
      expect(await readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 1 })).toMatchObject({
        pages: [1, 2], readablePages: 1, text: "",
      });
      expect(await readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 })).toMatchObject({ text: "Public introduction." });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }

    const recovered = { page: 3, text: "Recovered third page", imagePath: null };
    const interrupted = { ...recovered, text: "Extraction cached before interruption" };
    await segments.save(scope, range, { state: "ready", pages: [interrupted] });
    expect(await segments.read(scope, range)).toEqual({ state: "ready", pages: [interrupted], requiresRevalidation: true });
    await segments.save(scope, range, { state: "ready", pages: [recovered] }, undefined, [], true);
    expect(await segments.read(scope, range)).toEqual({ state: "ready", pages: [recovered], requiresRevalidation: true });
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const chunks = createOpeningSourceChunksRepository(f.sql);
    await chunks.replacePdfChunks(scope, { sourceId: pdf.sourceId, sourceVersion: 1, preservePages: [1, 2],
      chunks: (async function* () {
        yield { page: 3, text: recovered.text, slideLabel: null, startMs: null, endMs: null, imageObjectKey: null };
      })(),
      publicationSeals: [recovered],
    });
    expect(await f.sql`SELECT parser_profile,state FROM opening_pdf_parse_segments WHERE source_id=${pdf.sourceId}`).toEqual([
      { parser_profile: range.parserProfile, state: "ready" },
    ]);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 })).resolves.toMatchObject({
      pages: [1, 2, 3], text: recovered.text,
    });
  });

  it("filters PDF answer labels and unsettled seals from all embedding entry points", async () => {
    const texts = ["Public notes.", "Answers to Review Questions\nx = 3.", "5 units."];
    const pdf = await seed(texts);
    const markdown = await seed(texts[1]!);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    await f.sql`UPDATE opening_sources SET mime='text/markdown' WHERE id=${markdown.sourceId}`;
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    const [notes, answer, continuation] = pdf.snapshot.chunks;
    const repo = pdf.repository;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const before = await repo.snapshot(f.scope, pdf.sourceId);
    expect(before?.chunks).toEqual([notes]);
    await expect(repo.assertCurrent(f.scope, pdf.snapshot)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await repo.hasIndex(f.scope, { ...query, chunkIds: [answer!.id] })).toBe(false);
    expect((await repo.search(f.scope, { ...query, sourceIds: [markdown.sourceId] })).map(row => row.chunk.text)).toEqual([texts[1]]);

    await f.sql`INSERT INTO opening_pdf_parse_segments(workspace_id,source_id,source_version,parser_profile,page_start,page_end,state,pages)
      VALUES(${f.scope.workspaceId},${pdf.sourceId},1,'pdf-publication-page-seal-v1',2,2,'ready',
        ${f.sql.json([{ page: 2, text: "", imagePath: null, publicationSealUnknown: true, publicationSealCommitted: false }])})`;
    // A later status write cannot settle an uncommitted withdrawal.
    await f.sql`UPDATE opening_sources SET updated_at=clock_timestamp() WHERE id=${pdf.sourceId}`;
    expect((await repo.snapshot(f.scope, pdf.sourceId))?.chunks).toEqual([notes]);
    expect((await repo.authorizeChunks(f.scope, pdf.snapshot.chunks)).chunks).toEqual([notes]);
    expect((await repo.search(f.scope, query)).map(row => row.chunk.id)).toEqual([notes!.id]);
    expect(await repo.hasIndex(f.scope, { ...query, chunkIds: [continuation!.id] })).toBe(false);
    expect(await chunks.listForSources(f.scope, [pdf.sourceId])).toEqual([notes]);
    expect((await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, undefined, { unpublishedPdfForRecovery: true })))
      .toEqual(pdf.snapshot.chunks);

    const recovered = "Chapter 2: Vectors";
    await chunks.replacePdfChunks(f.scope, { sourceId: pdf.sourceId, sourceVersion: 1, preservePages: [1],
      chunks: (async function* () {
        yield { page: 2, slideLabel: null, startMs: null, endMs: null, imageObjectKey: null, text: recovered };
      })(),
      publicationSeals: [{ page: 2, text: "", imagePath: null, hadSealedContent: false, reopenedSection: true }],
    });
    expect((await repo.snapshot(f.scope, pdf.sourceId))?.chunks.map(chunk => chunk.text)).toEqual([notes!.text, recovered]);
    const [marker] = await f.sql`SELECT pages FROM opening_pdf_parse_segments
      WHERE source_id=${pdf.sourceId} AND parser_profile='pdf-publication-page-seal-v1'`;
    expect(marker).toBeUndefined();
  });

  it("withdraws the same labelled PDF text across direct reads, retrieval, and embedding snapshots", async () => {
    const publicText = [
      "Answers to common questions are discussed in Chapter 2.",
      "Solutions to linear equations exist when the matrix is invertible.",
    ];
    const answers = [
      "Answers to Exercises 1–5", "Solutions to Problems 1-10", "Answers to Exercises #1—5",
      "Answers to Questions 1.1–1.8", "Solutions to Practice Problems 1 to 10",
      "Answers to Selected Exercises 1 through 10", "Answers\u00a0to\u202fReview\u3000Questions",
      "**Ans**wers to Review Questions", "__Solu__tions to Problems 1-10",
    ].map(heading => heading + "\n5 units.");
    const pdf = await seed([...publicText, ...answers]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks.map(chunk => chunk.text)).toEqual(publicText);
    await expect(pdf.repository.assertCurrent(f.scope, pdf.snapshot)).rejects.toMatchObject({ code: "CONFLICT" });

    const chunks = createOpeningSourceChunksRepository(f.sql);
    for (const state of ["ready", "running", "failed"]) {
      await f.sql`UPDATE opening_sources SET parse_state=${state} WHERE id=${pdf.sourceId}`;
      expect((await chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.text)).toEqual(publicText);
      const content = await readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 1 });
      expect(content).toMatchObject({ pages: [1, 2], text: publicText[0] });
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 10 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it.each([
    "Answers to exercises 1–5", "Solutions to problems 1–10", "Answers to selected review questions",
    "Key to the exercises", "Chapter 3: answers to exercises", "Selected answers", "Model answers",
    "Official solutions", "Answer key", "Solutions to problems (CoNt.)", "**Ans**wers to Review Questions",
    "Answers\u00a0to\u202fReview\u3000Questions", "复习题答案", "【课后习题答案】",
  ])("blocks archived continuations after %s until a public chapter", async heading => {
    const reopening = "Chapter 2: Geometry\nThis section introduces triangles.";
    const pdf = await seed([heading, "5 units.", reopening]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const [answer, continuation, chapter] = pdf.snapshot.chunks;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    expect(await chunks.listForSources(f.scope, [pdf.sourceId])).toEqual([chapter]);
    expect(await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [2])).toEqual([]);
    expect(await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).toEqual([chapter]);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 2 }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 }))
      .resolves.toMatchObject({ pages: [3], text: reopening });
    expect(await backfilledPages(pdf)).toEqual([3]);
    expect((await pdf.repository.snapshot(f.scope, pdf.sourceId))?.chunks).toEqual([chapter]);
    expect((await pdf.repository.search(f.scope, query)).map(({ chunk }) => chunk.id)).toEqual([chapter!.id]);
    expect(await pdf.repository.search(f.scope, { ...query, chunkIds: [continuation!.id] })).toEqual([]);
    expect((await pdf.repository.authorizeChunks(f.scope, [answer!, continuation!])).chunks).toEqual([]);
    expect(await pdf.repository.hasIndex(f.scope, { ...query, chunkIds: [continuation!.id] })).toBe(false);
  });

  it("ignores inline labels as cross-page boundaries and requires a clean heading to reopen", async () => {
    const pdf = await seed([
      "Answers to exercises are omitted in this edition.", "Public notes.", "Solution 1: x = 3.",
      "Public continuation.", "Answer Key", "# Page 6 of 10", "# Cached transcription for page 7",
      "# Chapter 1 (continued)", "# Chapter 1 (page 9 of 10)", "5 units.",
      "# Geometry\nThe next topic is triangles.", "The chapter continues.",
    ]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    expect((await chunks.listForSources(f.scope, [pdf.sourceId])).map(chunk => chunk.page)).toEqual([1, 2, 4, 11, 12]);
    expect(await backfilledPages(pdf)).toEqual([1, 2, 4, 11, 12]);
  });

  it.each(["Solutions\nChapter 1 Exercises", "## Solutions (cont.):\n\n[原生提取]\nPage 304\nChapter 1",
    "Solutions\nSection 1.1 Sets", "Solutions:\n1. The first hidden answer.",
    "Solutions\n(1) The first hidden answer.", "Solutions\n(a) The first hidden answer.",
    "Solutions\n1) The first hidden answer.", "Solutions\n1.\nThe first hidden answer.", "Solutions\na. The first hidden answer."])(
    "withholds a textbook solutions appendix from every archived reader after %j",
    async heading => {
      const texts = ["## Solutions\nA homogeneous mixture.", "## Solutions\nProblems arise when dissolved ions precipitate.",
        heading + "\n3. A hidden derivation.",
        "Chapter 2 Exercises\n1. Another hidden derivation.", "Works Cited\nPublic references."];
      await expectArchivedPdfPages(texts, [1, 2, 5], 3);
    },
  );

  it("withholds period-delimited assessment answers and retains examples and lowercase prose", async () => {
    const labels = ["Solution.", "SOLUTION.", "Answer.", "ANSWER.", "Worked solution.", "Model answer."];
    const texts = [
      ...labels.map((label, index) => `Problem ${index + 1}. Find x.\n${label} The answer is private.`),
      "Theorem 2.1: Ax = b has a unique\nsolution. Moreover, x = A^{-1}b.",
      "Example 1: Factor x.\nSolution. The worked example is public.",
      "Solution. The example continues on the next physical page.",
      "Chapter 3: Fields",
    ];
    await expectArchivedPdfPages(texts, [7, 8, 9, 10], 1);
  });

  it.each([false, true].flatMap(blank => ["", "∎", "Q.E.D.", "\\Box", "证毕"].map(end => ({ blank, end }))))(
    "withholds nested assessment proofs from archive readers (paragraph breaks: $blank, terminator: $end)",
    async ({ blank, end }) => {
      const join = blank ? "\n\n" : "\n";
      const label = blank ? "Solution." : "Answer:";
      const next = end ? "Public prose after the proof." : "Problem 2. Find the roots.";
      await expectArchivedPdfPages([
        ["Problem 1. Prove the formula.", `${label} We use strong induction.`, "Proof. Base Cases: private."].join(join),
        ["Inductive Step: private computation.", "The equality follows."].join(join),
        ...(end ? [`The private conclusion. ${end}`] : []),
        next, "Theorem 2.1: The identity.\n\nProof. The public justification.",
        "Example 1: Factor x.\nSolution. The derivation.\n\nProof. The worked proof.",
        "Solution. Continuing the worked example on the next physical page.",
      ], end ? [4, 5, 6, 7] : [3, 4, 5, 6], 2);
    },
  );

  it.each(["Solution.", "Answer:", "Solution:", "【答案】"])(
    "withholds an archived proof starting on the same line as %s", async label => {
      await expectArchivedPdfPages([
        label + " Proof. Private derivation.",
        "A private intermediate step.\n\nThe equality now follows.",
        "The proof concludes. ∎",
        "Public prose after the proof.",
      ], [4], 2);
    },
  );

  it.each(["Solution. The answer is 3.", "Answer: Yes. □"])(
    "extends an archived answer ending in %j into an adjacent proof behind furniture", async answer => {
      await expectArchivedPdfPages([
        answer,
        "[原生提取]\n\n# Cached transcription for page 2\nChapter 1 | Page 2\nProof. Private continuation.",
        "Another private paragraph.\n\nThe proof concludes. ∎",
        "Public prose after the proof.",
      ], [4], 2);
    },
  );

  it("keeps archived prose public when a later proof does not open the next page", async () => {
    await expectArchivedPdfPages([
      "Problem 1. Find x.\nSolution. The answer is 3.",
      "[原生提取]\nChapter 1 | Page 2\nThis page explains an unrelated lemma.\nProof. Public proof.",
      "The public argument continues.",
    ], [2, 3], 1);
  });

  it.each(["Chapter 1 (continued)", "第 1 章（续）", "Chapter 1: Rings (cont’d)"])(
    "finds an adjacent archived proof below the running heading %j", async heading => {
      await expectArchivedPdfPages([
        "Answer: Yes.",
        heading + "\nProof. Private continuation.",
        "The conclusion is private. ∎",
        "The next argument is public.",
      ], [4], 2);
    },
  );

  it.each(["Answer:", "Solution:"])(
    "carries a standalone %s label on a numbered question into an adjacent archived proof",
    async label => {
      await expectArchivedPdfPages([
        `1. Decide whether every cyclic group is abelian.\n${label}\nYes.`,
        "Proof. Private continuation.",
        "The conclusion is private. ∎",
        "This separate paragraph is public.",
      ], [4], 2);
    },
  );

  it("carries a standalone 解答 label in a numbered exercise into an adjacent archived proof", async () => {
    await expectArchivedPdfPages([
      "Exercises\n1. Decide whether every cyclic group is abelian.\n解答：\nYes.",
      "Proof. Private continuation.",
      "The conclusion is private. ∎",
      "This separate paragraph is public.",
    ], [4], 2);
  });

  it("keeps numbered worked-example solutions public and withholds numbered exercise solutions", async () => {
    await expectArchivedPdfPages([
      "Example 1: Quadratic Equations\nSolution 1: Factor the polynomial.\nSolution 2: Complete the square.",
      "Solution 3: Use the quadratic formula.",
      "Exercises\n1. Find x.\nSolution 1: A private derivation.",
      "Proof. Private continuation. ∎",
      "## Solutions\nA homogeneous mixture.",
      "Solutions\nSolutes dissolve in solvents.",
    ], [1, 2, 5, 6], 3);
  });

  it.each(["Official Solution 1. Yes.", "Reference Solution 1:", "Model Solution: Yes.",
    "Selected Solutions.", "Correct Solution. Yes.", "Odd-Numbered Solutions 1:", "EVEN-NUMBERED SOLUTION: Yes."])(
    "withholds %s and its adjacent archived proof after a worked example", async label => {
      await expectArchivedPdfPages([
        "Example 1: Quadratic Equations\nSolution 1: Factor the polynomial.\n" + label,
        "Proof. Private continuation. ∎",
        "Public prose after the proof.",
      ], [3], 2);
    },
  );

  it.each(["Official Solutions", "Reference Solutions:", "Model Solutions"])(
    "withholds numbered pages after the archived %s section that follows a worked example", async label => {
      await expectArchivedPdfPages([
        "Example 1: Quadratic Equations\nSolution: Factor the polynomial.\n" + label + "\n1. x = 3.",
        "2. y = 4.",
        "Proof. Private continuation. ∎",
        "Chapter 2: Geometry",
      ], [4], 2);
    },
  );

  it("still withholds a numbered official solution with a chapter prefix", async () => {
    await expectArchivedPdfPages(["Chapter 1: Official Solution 1: Yes.", "Public prose."], [2], 1);
  });

  it.each(["Official Solution 1.", "Reference Solution:"])(
    "allows prose after an archived %s whose inline answer has ended", async label => {
      await expectArchivedPdfPages([
        "Example 1: Quadratic Equations\n" + label + "\nx = 3.", "Public prose after the answer.",
      ], [2], 1);
    },
  );

  it.each([
    ["[图片描述]", "\n"], ["[图片描述]", "："],
    ["【图表观察描述，非原文或解答】", "\n"], ["【识别不确定，不能据此判定正确】", "\n"],
  ])(
    "withholds an answer section introduced inside archived Vision block %s with separator %j", async (header, separator) => {
      await expectArchivedPdfPages([
        header + separator + "Answer Key\n1. x = 3.",
        "2. y = 4.",
        "Chapter 2: Geometry",
      ], [3], 2);
    },
  );

  it("keeps a proof sealed when the final transcription answer has no body", async () => {
    const pdf = await seed([
      "[原生提取]\nAnswer: No.\n[视觉转写与描述]\n[转写]\nAnswer: No.\n2. Find y.\nAnswer:\nChapter 2: Geometry\nSome public prose."
        + "\n[图片描述]\nProof. Private derivation begins.",
      "The private derivation continues.",
      "The private derivation ends. ∎",
      "Public prose after the proof.",
    ]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const [answer] = await f.sql`
      ${publicPdfSealBoundaries(f.sql, f.scope.workspaceId, { sourceIds: [pdf.sourceId], sourceVersion: 1 })}
      SELECT last_answer_body, transcription_reopens_answer FROM pdf_archive_inline_starts WHERE position=last_transcription_answer`;
    expect(answer).toEqual({ last_answer_body: "", transcription_reopens_answer: false });
    const chunks = createOpeningSourceChunksRepository(f.sql);
    expect((await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).map(({ page }) => page)).toEqual([4]);
  });

  it.each([
    "[原生提取]\nAnswer: x =\n\nAn ordinary observation.\n[图片描述]\nProof. An independent derivation.",
    "[原生提取]\nAnswer:\n\n[图片描述]\nProof. An independent derivation.",
    "[原生提取]\nAnswer:\n\n[视觉转写与描述]\n[图片描述]\nProof. An independent derivation.",
    "[原生提取]\nAnswer:\n\n[视觉转写与描述]\n[转写]\nAnswer:\n\n[图片描述]\nProof. An independent derivation.",
    "[视觉转写与描述]\n[转写]\nAnswer:\n\n[图片描述]\nProof. An independent derivation.",
  ])(
    "does not start an archived auxiliary proof from %j",
    async pageOne => {
      const pdf = await seed([
        pageOne,
        "Public prose after the answer.",
      ]);
      await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
      const [proof] = await f.sql`
        ${publicPdfSealBoundaries(f.sql, f.scope.workspaceId, { sourceIds: [pdf.sourceId], sourceVersion: 1 })}
        SELECT native_answer_boundary, follows_completed_answer, upgrades_inline
        FROM pdf_archive_inline_groups WHERE first_auxiliary_proof`;
      expect(proof).toEqual({ native_answer_boundary: false, follows_completed_answer: false, upgrades_inline: false });
      const chunks = createOpeningSourceChunksRepository(f.sql);
      expect((await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [2])).map(({ page }) => page)).toEqual([2]);
    },
  );

  it.each([
    "[原生提取]\nAnswer: x = 1\n\n[视觉转写与描述]\n[转写]\nAnswer:\n\n[图片描述]\nProof. An independent derivation.",
    "[原生提取]\nAnswer:\n\n[视觉转写与描述]\n[转写]\nAnswer: x = 1\n\n[图片描述]\nProof. An independent derivation.",
    "[原生提取]\nTheorem 1.\nAnswer: No.\n\n[视觉转写与描述]\n[转写]\nAnswer:\n\n[图片描述]\nProof. An unfinished derivation.",
    "[原生提取]\nTheorem 1.\nAnswer:\n\n[视觉转写与描述]\n[转写]\nAnswer: x = 1\n\n[图片描述]\nAnswer:\n\n[不确定处]\nProof. An unfinished derivation.",
    "[视觉转写与描述]\n[图片描述]\nAnswer: x = 1\n\n[不确定处]\nAnswer:\n\n[图片描述]\nProof. An unfinished derivation.",
  ])(
    "seals the next archived page when native, transcription, or earlier auxiliary has an inline answer body (%j)",
    async pageOne => {
      await expectArchivedPdfPages([
        pageOne,
        "Therefore the claim holds.",
        "Final step. Q.E.D.",
        "Chapter 2: Geometry\nPublic prose.",
      ], [4], 3);
    },
  );

  it.each([
    "Proof. Starts.\nQ.E.D.",
    "**Proof. Done. ∎**",
    "Proof. Starts.\n**Q.E.D.**",
    "Proof. Starts.\n## Q.E.D. ###",
    "Proof. Starts.\n__Q.E.D.__",
    "*Proof. Done. ∎*",
    "_Proof. Done. ∎_",
    "Proof. Starts.\n*Q.E.D.*",
    "Proof. Starts.\n_Q.E.D._",
    "Proof. Done. *∎*",
    "Proof. Done. *Q.E.D.*",
    "Proof. Done. _Q.E.D._",
    "*Proof. Since 2 * 3 = 6, done. ∎*",
    "*Proof. Since 2 * 3 = 6. Q.E.D.*",
    "_Proof. Since a_1 + a_2 = 3. Q.E.D._",
    "*Proof. Since 2 * 3 = 6, continue. Q.E.D.*",
    "_Proof. Since a_1 + a_2 = 3, continue. Q.E.D._",
    "*Proof.* Calculation continues. *Q.E.D.*",
    "Proof. Starts.\n\\(\\Box \\)",
    "Proof. Starts.\n\\[\\blacksquare \\]",
    "Proof. Starts.\n$\\Box $",
    "Proof. Starts.\n(\\Box )",
    "*Proof. Done. \\(\\Box \\)*",
  ])(
    "publishes the next archived page after the Markdown proof %j",
    async proof => {
      await expectArchivedPdfPages(["Answer: No.\n" + proof, "Public prose after the proof."], [2], 1);
    },
  );

  it("withholds multi-page italic proofs with interior * or _ and rejects unmatched proof terminators in Archive SQL", async () => {
    for (const heading of [
      "*Proof. Since 2 * 3 = 6, continue.*",
      "_Proof. Since a_1 + a_2 = 3, continue._",
      "*Proof. Since 2 * 3 = 6.* Calculation continues.",
    ]) {
      await expectArchivedPdfPages([
        "Answer: No.",
        heading,
        "Still private continuation.",
        "The proof finishes. ∎",
        "Public prose.",
      ], [5], 3);
    }
    for (const unmatched of [
      "*Q.E.D.", "Q.E.D.*", "_Q.E.D.", "Q.E.D._", "*∎", "∎*",
      "Proof. Done. *Q.E.D.", "Proof. Done. Q.E.D.*", "**Q.E.D.*", "*Q.E.D.**",
      "*Proof.* Calculation continues. Q.E.D.*",
      "_Proof._ Calculation continues. Q.E.D._",
      "*Proof.* Calculation continues. *Q.E.D.",
      "*Note.* Calculation continues. Q.E.D.*",
      "This is not the end of answers.",
    ]) {
      await expectArchivedPdfPages([
        "Answer: No.\nProof. Starts.\n" + unmatched,
        "Still private continuation.",
        "Chapter 2: Geometry\nPublic prose.",
      ], [3], 2);
    }
    for (const inlineUnmatched of [
      "*∎", "_∎", "**∎*", "*□", "*Q.E.D.", "_Q.E.D.", "**Q.E.D.", "**Q.E.D.*",
      "*Q.E.D.**", "Q.E.D.*.", "*证毕。", "*End of Answers.", "*Note.* Calculation continues. Q.E.D.*.",
    ]) {
      await expectArchivedPdfPages([
        "Answer: x =\n" + inlineUnmatched,
        "Still private continuation.",
        "Chapter 2: Geometry\nPublic prose.",
      ], [3], 2);
    }
  }, 60_000);

  it.each([
    "End of Answers.",
    "*End of Answers.*",
    "_End of Solutions._",
    "答案完。",
    "[End of Answers]",
    "（答案完）",
    "Calculation complete. End of Answers.",
    "Calculation complete. *End of Answers.*",
    "Calculation complete. _End of Answers._",
    "Calculation complete. **End of Answers.**",
    "*Calculation complete. End of Answers.*",
  ])(
    "closes an archived answer section at terminator %j while rejecting unmatched wrappers and arithmetic *",
    async terminator => {
      await expectArchivedPdfPages(["Answer Key\nPrivate calculation\n" + terminator, "Public prose."], [2], 1);
    },
  );

  it("keeps archived sections and inline answers sealed on unmatched section terminators and arithmetic *", async () => {
    await expectArchivedPdfPages(["Answer: 2 * 3 * 4", "Still sealed calculation.", "Public prose."], [3], 2);
    for (const unmatched of [
      "Calculation complete. *End of Answers.",
      "Calculation complete. End of Answers.*",
      "*Note.* Calculation continues. End of Answers.*",
      "This is not the end of answers.",
      "We have not reached the end of solutions.",
      "See the end of solutions.",
      "*This is not the end of answers.*",
      "这里不是答案完。",
    ]) {
      await expectArchivedPdfPages([
        "Answer Key\n" + unmatched,
        "Still private calculation.",
        "Chapter 2: Geometry\nPublic prose.",
      ], [3], 2);
    }
  });

  it("withholds a continuing inline answer introduced inside archived auxiliary Vision", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nSolution: x =",
      "3 units.",
      "Public prose after the answer.",
    ], [3], 2);
  });

  it("allows later prose after an inline answer completes inside the same archived Vision block", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nSolution:\nYes.",
      "Public prose after the answer.",
    ], [2], 1);
  });

  it("seals a proof immediately after a complete auxiliary Vision answer", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nSolution:\nYes.",
      "[不确定处]\nAuxiliary note.\n[转写]\nProof. Private continuation. ∎",
      "Public prose after the proof.",
    ], [3], 2);
  });

  it.each(["Answer: Yes.", "[图片描述]\nSolution:\nYes.", "Answer: x ="])(
    "seals an auxiliary Vision proof after %j through its terminator", async answer => {
      await expectArchivedPdfPages([
        answer,
        "[图片描述]\nProof.\nThe private proof begins.",
        "The private derivation continues.",
        "The private proof ends. ∎",
        "Public prose after the proof.",
      ], [5], 3);
    },
  );

  it("seals an auxiliary Vision proof after a cross-page inline answer", async () => {
    await expectArchivedPdfPages([
      "Answer: x =",
      "3 units.",
      "[图片描述]\nProof.\nThe private derivation follows.",
      "The private derivation continues.",
      "The private proof ends. Q.E.D.",
      "Public prose after the proof.",
    ], [6], 4);
  });

  it("closes an auxiliary Vision proof at a terminator in its opening block", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nSolution:\nYes.",
      "[图片描述]\nProof.\nThe private derivation concludes. Q.E.D.",
      "Public prose after the proof.",
    ], [3], 2);
  });

  it("keeps a same-chunk auxiliary note from closing a primary inline answer", async () => {
    await expectArchivedPdfPages([
      "Answer: x =\n[图片描述]\nAuxiliary observation.",
      "3 units.",
      "Public prose after the answer.",
    ], [3], 2);
  });

  it.each(["Answer: Yes.", "[图片描述]\nAnswer: Yes."])(
    "archives a mixed native and auxiliary proof after %j through its terminator", async (answer) => {
      await expectArchivedPdfPages([
        answer,
        "[原生提取]\nThe private derivation begins.\n[视觉转写与描述]\n[图片描述]\nProof.",
        "The private derivation continues.",
        "The private proof ends. ∎",
        "Chapter 2: Geometry",
      ], [5], 3);
    },
  );

  it("keeps a mixed page public when a chapter heading precedes an auxiliary proof", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nAnswer: Yes.",
      "[原生提取]\nChapter 2: Geometry\n[视觉转写与描述]\n[图片描述]\nProof. The public derivation begins.",
      "The public derivation continues.",
    ], [2, 3], 1);
  });

  it("archives a proof below the first auxiliary line of an active inline answer", async () => {
    await expectArchivedPdfPages([
      "Answer: x =",
      "[图片描述]\nAn ordinary observation.\nProof. The private derivation begins.",
      "The equality follows.",
      "The private proof ends. ∎",
      "Public prose after the proof.",
    ], [5], 4);
  });

  it.each([
    "1. Find x.\n[图片描述]\nAnswer: Yes.",
    "[图片描述]\nAnswer: Yes.\n[不确定处]\nProof. The first derivation ends. ∎\n[图片描述]\nAnswer: No.",
  ])("archives an open proof following a completed answer in an earlier block on the same page (%j)", async prefix => {
    await expectArchivedPdfPages([
      prefix + "\n[不确定处]\nProof. The private derivation begins.",
      "The private derivation continues.",
      "The private derivation ends. ∎",
      "Public prose after the proof.",
    ], [4], 3);
  });

  it.each([
    "[不确定处]\nFigure 1.",
    "[不确定处]\nFigure 1.\n[图片描述]\nProof. An independent public derivation.",
    " ∎\nAn ordinary observation after the answer.",
  ])("consumes a completed auxiliary answer boundary before any later block or page (%j)", async intervening => {
    await expectArchivedPdfPages([
      "[图片描述]\nAnswer: Yes." + (intervening.startsWith("[") ? "\n" : "") + intervening,
      "Proof. An independent public derivation.",
      "The public derivation continues.",
    ], [2, 3], 1);
  });

  it("keeps a nested auxiliary proof sealed across pages after its sibling closes in the same block", async () => {
    const auxiliary = "[图片描述]\nProof. First calculation ends. ∎\nProof. Second calculation begins.";
    const texts = ["Answer: x =", auxiliary, "3 units.", "The private derivation continues.",
      "The private derivation ends. ∎", "The next topic is public."];
    const pdf = await expectArchivedPdfPages(texts, [6], 4);
    const retry = await startPdfRetry(pdf.sourceId, texts.map((text, index) => ({
      page: index + 1, text: index === 1 ? "" : text, imagePath: null, visualKinds: index === 1 ? ["scan"] : [],
    })), { recognizePage: async () => ({ text: auxiliary, imageObjectKey: "vision/two-proofs" }) });
    const result = await retry.run();
    await retry.finish(result.pages);
    expect((await retry.chunks.listChunks(f.scope, pdf.sourceId)).map(chunk => chunk.page)).toEqual([6]);
  });

  it("keeps the auxiliary answer's open proof sealed after an earlier proof terminator in its own block", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nAnswer: x =\nProof. First calculation ends. ∎\nProof. Second calculation begins.",
      "The private derivation continues.",
      "The private derivation ends. ∎",
      "Public prose after the proof.",
    ], [4], 2);
  });

  it.each([
    { answer: "Answer: x =\nProof. First. ∎", pages: [2, 3, 4] },
    { answer: "Answer: x =\nProof. First. ∎\nTherefore x = 2.", pages: [2, 3, 4] },
    { answer: "Answer: x =\nProof. First. ∎\nStill computing y =", pages: [4] },
    { answer: "Answer: Proof. Unclosed", pages: [4] },
  ])("archives the auxiliary answer $answer according to its final line", async ({ answer, pages }) => {
    await expectArchivedPdfPages([
      "[图片描述]\n" + answer,
      "The derivation continues",
      "The derivation ends. ∎",
      "Public prose after the derivation.",
    ], pages, pages.includes(2) ? 1 : 2);
  });

});
