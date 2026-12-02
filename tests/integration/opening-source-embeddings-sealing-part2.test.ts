import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpeningSourceChunksRepository, readOpeningSourceContent } from "@aistudy/database";
import { segmentMaterialChunks } from "@aistudy/ai";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { createEmbeddingsTestHelpers } from "./fixtures/opening-source-embeddings-helpers";

let f: OpeningFixture;
beforeAll(async () => { f = await createOpeningFixture(); });
afterAll(async () => { await f?.close(); });
const { model, seed, startPdfRetry, backfilledPages, expectArchivedPdfPages } = createEmbeddingsTestHelpers(() => f);
describe("pgvector material repository (part 2)", { timeout: 30_000 }, () => {
  it.each([
    { native: "1. Find x.\nAnswer: No.", primary: "1. Find x.", sealed: true },
    { native: "", primary: "1. Find x.", sealed: false },
    { native: "7", primary: "1. Find x.", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "1. Find x.\nAnswer: No.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "1. Find x.\nAnswer: No.\n2. Find y.", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "1. Find x.\nAnswer: No.\n2. Find y.\nAnswer: Yes.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: Yes.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: Yes.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\nProof. A different derivation. ∎\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: x =\n\nAn ordinary observation.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n\nAn ordinary observation.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n\nPage 12\n2. Find y.", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n\nAn ordinary observation.\n2. Find y.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n\nProof. A different derivation. ∎\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No. ∎", primary: "Answer: No. ∎\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: No. ∎", primary: "Answer: No. ∎\nAn ordinary observation.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer:\nNo.", primary: "Answer:\nYes.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer:\nx = 1\nDone.", primary: "Answer:\ny = 2\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer:\nx = 1\nDone.", primary: "Answer:\nx =  1\nDone.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer:\n1\nDone.", primary: "Answer:\n2\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer:\n1\nDone.", primary: "Answer:\n1\nDone.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer:\n(1)\nDone.", primary: "Answer:\n(2)\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer:\n1/2\nDone.", primary: "Answer:\n3/4\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer:\nDone.\n- 3 -", primary: "Answer:\nDone.\n- 4 -\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: x =\n3. Find z.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: Yes.\n3. Find z.", sealed: false },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: Proof. Unclosed.\n3. Find z.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: Proof. Closed. ∎\n3. Find z.", sealed: false },
    { native: "1. Find x.\nAnswer:\n1\nPage 12\nDone.", primary: "Answer:\n1\nDone.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer:\nNo.", primary: "Answer:\n[unreadable]\nNo.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer:\nVIII\nDone.", primary: "Answer:\nVII\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: x =\n3. Find z.", primary: "Answer: x =\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\n## Answer:  No. ###", primary: "Answer: No.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer:\n#1\nDone.", primary: "Answer:\n1\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: x =\n1.\n3. Find z.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: x =\n\n3. Find z.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: x =\n[unreadable]\n3. Find z.", sealed: true },
    { native: "1. Find x.\nAnswer: No.", primary: "Answer: No.\n2. Find y.\nAnswer: x =\nChapter 2: Geometry", sealed: true },
    { native: "Answer:\nMMMDCCCLXXXVIII\nDone.", primary: "Answer:\nMMMDCCCLXXXVII\nDone.\nChapter 2: Geometry", sealed: true },
    { native: "Answer:\nMMMDCCCLXXXVIII\nDone.", primary: "Answer:\nMMMDCCCLXXXVIII\nDone.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: 2**3.", primary: "Answer: 23.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: 2**3.", primary: "**Answer:** 2**3.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: 2**3.", primary: "**Answer**: 2**3.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: 2**3.", primary: "**Answer: 2**3.**\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: 2**3 + 4**5.", primary: "Answer: 23 + 45.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: (x)**(y) + (z)**(w).", primary: "Answer: (x)(y) + (z)(w).\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: 2 ** 3 + 4 ** 5.", primary: "Answer: 2 3 + 4 5.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: 2 ** 3 + 4 ** 5.", primary: "Answer: 2 ** 3 + 4 ** 5.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\nAnswer: x__1 + y__2.", primary: "Answer: x1 + y2.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\nAnswer: x__1 + y__2.", primary: "__Answer:__ x__1 + y__2.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\n## **Answer:** No. ##", primary: "Answer: **No.**\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\n__Answer:__ No.", primary: "Answer: No.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\n**Model** **Answer**: No.", primary: "Model Answer: Yes.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\n**Model** **Answer**: No.", primary: "Model Answer: No.\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\n**Answer:** **No.**", primary: "__Answer:__ __No.__\nChapter 2: Geometry", sealed: false },
    { native: "1. Find x.\n**Answer:** **2**3.**", primary: "Answer: 23.\nChapter 2: Geometry", sealed: true },
    { native: "1. Find x.\n**Answer:** **2**3.**", primary: "Answer: 2**3.\nChapter 2: Geometry", sealed: false },
  ])("archives a mixed proof after native $native and transcription $primary", async ({ native, primary, sealed }) => {
    const pdf = await seed([
      "Answer: Yes.",
      (native ? "[原生提取]\n" + native + "\n\n" : "") + "[视觉转写与描述]\n[转写]\n" + primary
        + "\n[图片描述]\nProof. The derivation begins.",
      "The derivation continues",
      "The derivation ends. ∎",
      "Public prose after the derivation.",
    ]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    await f.sql`UPDATE opening_source_chunks SET image_object_key='vision/proof' WHERE id=${pdf.snapshot.chunks[1]!.id}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const tail = sealed ? [5] : [3, 4, 5];
    const proofContinuationPages = [3, 4, 5];
    const verifyArchive = async (snapshot: typeof pdf.snapshot) => {
      const continuation = snapshot.chunks.filter(chunk => proofContinuationPages.includes(chunk.page!));
      const chunkIds = continuation.map(chunk => chunk.id);
      expect((await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, proofContinuationPages))
        .map(chunk => chunk.page)).toEqual(tail);
      expect((await pdf.repository.search(f.scope, { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0], chunkIds }))
        .map(({ chunk }) => chunk.page).sort((a, b) => a! - b!)).toEqual(tail);
      expect((await pdf.repository.authorizeChunks(f.scope, continuation)).chunks.map(chunk => chunk.page)).toEqual(tail);
      for (const page of proofContinuationPages) {
        const content = readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page });
        if (tail.includes(page)) {
          await expect(content).resolves.toMatchObject({ pages: expect.arrayContaining(tail) });
        } else {
          await expect(content).rejects.toMatchObject({ code: "NOT_FOUND" });
        }
      }
    };
    await verifyArchive(pdf.snapshot);

    const retry = await startPdfRetry(pdf.sourceId, [
      "Answer: Yes.", native, "The derivation continues", "The derivation ends. ∎", "Public prose after the derivation.",
    ].map((text, index) => ({ page: index + 1, text, imagePath: null, visualKinds: index === 1 ? ["picture"] : [] })));
    const result = await retry.run();
    await retry.finish(result.pages);
    const snapshot = (await pdf.repository.snapshot(f.scope, pdf.sourceId))!;
    await pdf.repository.store(f.scope, snapshot, model,
      segmentMaterialChunks(snapshot.chunks).map(segment => ({ ...segment, vector: [1, 0, 0] })));
    await verifyArchive(snapshot);
  });

  it.each([
    ["Answer Key", "Public prose after the key.", "Chapter 2: Geometry"],
    ["Answer Key", "The answer key continues.", "More of the answer key."],
    ["Answer: x =", "The answer ends. ∎", "Public prose after the answer."],
    ["Answer: Proof. Unclosed", "The proof ends. ∎", "Public prose after the proof."],
  ])("blocks a pure image inside the archive range from %j", async (opener, third, fourth) => {
    const pdf = await seed([opener, "Text previously indexed for the image.", third, fourth]);
    const image = pdf.snapshot.chunks[1]!;
    await f.sql`UPDATE opening_source_chunks SET text='',image_object_key='archive/image' WHERE id=${image.id}`;
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const query = { ...model, sourceIds: [pdf.sourceId], vector: [1, 0, 0] };
    expect(await backfilledPages(pdf)).not.toContain(2);
    expect(await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1, [2])).toEqual([]);
    expect(await pdf.repository.search(f.scope, { ...query, chunkIds: [image.id] })).toEqual([]);
  });

  it.each(["1.", "- 3 -"])("keeps an archived unfinished answer open past a non-exercise counter (%s)", async counter => {
    await expectArchivedPdfPages([
      "Answer: x =\n" + counter,
      "The private calculation continues.",
      "Public prose after the answer.",
    ], [3], 2);
  });

  it.each(["1.", "## 1.", "- 3 -"])("keeps an archived auxiliary answer open past a non-exercise counter (%s)", async counter => {
    await expectArchivedPdfPages([
      "[图片描述]\nAnswer: x =\n" + counter,
      "The private calculation continues.",
      "Public prose after the answer.",
    ], [3], 2);
  });

  it("allows an unmarked decimal number to close an auxiliary answer in an exercise", async () => {
    await expectArchivedPdfPages([
      "Exercise 1: Find x.\n[图片描述]\nAnswer: x =\n1.",
      "Public prose after the answer.",
    ], [2], 1);
  });

  it("completes an archived inline answer at a standalone decimal number in an exercise", async () => {
    await expectArchivedPdfPages([
      "Exercise 1: Find x.\nAnswer: x =\n1.",
      "Public prose after the answer.",
    ], [2], 1);
  });

  it.each(["Answer: x =", "Answer: Proof. Unclosed"])("blocks a final image-only page after %j", async opener => {
    await expectArchivedPdfPages([opener, "Previously indexed image text."], [], 2, true);
  });

  it.each(["Answer: x =", "Answer: Proof. Unclosed"])("bounds %j before the next public group and its final image", async opener => {
    const pdf = await expectArchivedPdfPages([
      opener, "Previously indexed private image.", "Chapter 2: Geometry", "Previously indexed public image.",
    ], [3, 4], 2, true);
    await f.sql`UPDATE opening_source_chunks SET text='',image_object_key='archive/public' WHERE id=${pdf.snapshot.chunks[3]!.id}`;
    expect(await createOpeningSourceChunksRepository(f.sql).listChunksAtVersion(f.scope, pdf.sourceId, 1, [2, 4]))
      .toMatchObject([{ page: 4, text: "", imageObjectKey: "archive/public" }]);
  });

  it.each(["∎", "Q.E.D."])("keeps the outer answer sealed after an auxiliary proof closes with %s", async (end) => {
    await expectArchivedPdfPages([
      "Answer: x =",
      "[图片描述]\nProof. The private derivation ends. " + end,
      "3 units.",
      "Public prose after the answer.",
    ], [4], 3);
  });

  it.each(["", "[图片描述]\n"])("seals 解答 after a completed primary or auxiliary answer on the numbered page (%j)", async (header) => {
    await expectArchivedPdfPages([
      "1. Find x.\n" + header + "Answer: Yes.",
      "解答：\nYes.",
      "The private answer section continues.",
      "Chapter 2: Geometry",
    ], [4], 3);
  });

  it("seals 解答 after a numbered line inside the preceding auxiliary proof", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nAnswer: Yes.",
      "[图片描述]\nProof. The private derivation begins.",
      "1. First result.",
      "解答：\nYes.",
      "The private proof ends. ∎",
      "The private answer section continues.",
      "Chapter 2: Geometry",
    ], [7], 6);
  });

  it("closes subsequent auxiliary proofs independently after an earlier public proof", async () => {
    await expectArchivedPdfPages([
      "Theorem 2.1: The public identity.\nProof. A public justification.",
      "[图片描述]\nAnswer: Yes.",
      "[图片描述]\nProof. The first private proof ends. Q.E.D.",
      "Public prose after the first proof.",
      "[图片描述]\nAnswer: Yes.",
      "[图片描述]\nProof. The second private proof ends. ∎",
      "Public prose after the second proof.",
    ], [1, 4, 7], 6);
  });

  it("keeps numbered answer and proof boundaries across a 128-page archive", async () => {
    const leading = Array.from({ length: 120 }, () => "Public practice prose about rings and fields.");
    const pdf = await seed([
      ...leading,
      "[图片描述]\nAnswer: Yes.",
      "[图片描述]\nProof. The private derivation begins.",
      "1. First result.",
      "解答：\nYes.",
      "The private proof ends. ∎",
      "The private answer section continues.",
      "Chapter 2: Geometry",
      "Public chapter prose.",
    ]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    const pages = [...leading.map((_, index) => index + 1), 127, 128];
    expect((await chunks.listChunks(f.scope, pdf.sourceId)).map(chunk => chunk.page)).toEqual(pages);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 128 })).resolves.toMatchObject({ pages });
  });

  it.each([false, true])("carries a public numbered question after a proof terminator (cross-page: %s)", async crossPage => {
    await expectArchivedPdfPages([
      "Answer: x =",
      ...(crossPage ? ["Proof. The private proof begins.", "The private proof ends. ∎\n1. Find y."]
        : ["Proof. The private proof ends. ∎\n1. Find y."]),
      "解答：\nYes.",
      "Public prose after the answer.",
    ], [crossPage ? 5 : 4], crossPage ? 3 : 2);
  });

  it.each([128, 256, 512])("materializes the sealed pages and chunks of a %i-page archive once", async pageCount => {
    const pattern = ["[图片描述]\nAnswer: Yes.", "[不确定处]\nProof. Private derivation ends. ∎",
      "Public discussion of rings.", "Public discussion of fields.", "[图片描述]\nAnswer: No.",
      "Public examples of groups.", "Public examples of rings.", "Public examples of fields."];
    const pdf = await seed(Array.from({ length: pageCount }, (_, index) => pattern[index % pattern.length]!));
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    const expected = Array.from({ length: pageCount }, (_, index) => index + 1)
      .filter(page => ![1, 2, 5].includes((page - 1) % pattern.length + 1));
    let statement: { query: string; parameters: postgres.ParameterOrJSON<never>[] } | undefined;
    const sql = postgres(process.env.OPENING_TEST_DATABASE_URL!, {
      max: 1,
      debug: (_, query, parameters) => {
        if (query.trimStart().startsWith("WITH pdf_read_sources")) statement = { query, parameters: [...parameters] };
      },
    });
    try {
      const chunks = createOpeningSourceChunksRepository(sql);
      expect((await chunks.listChunksAtVersion(f.scope, pdf.sourceId, 1)).map(chunk => chunk.page)).toEqual(expected);
      if (!statement) throw new Error("Missing archive read statement");
      const { query, parameters } = statement;
      expect(query.match(/\bJOIN\b/giu)).toHaveLength(2);

      type Plan = { "Subplan Name"?: string; "Actual Loops": number; "Actual Rows": number; Plans?: Plan[] };
      const [row] = await sql.unsafe<{ "QUERY PLAN": { Plan: Plan }[] }[]>(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${query}`, parameters,
      );
      const producers = new Map<string, Plan>();
      const visit = (plan: Plan) => {
        const name = plan["Subplan Name"];
        if (name?.startsWith("CTE pdf_archive_sealed_")) producers.set(name, plan);
        plan.Plans?.forEach(visit);
      };
      visit(row!["QUERY PLAN"][0]!.Plan);
      // A nested-loop consumer can scan the same materialized rows more than once.
      for (const suffix of ["spans", "pages", "chunks"]) {
        expect(producers.get("CTE pdf_archive_sealed_" + suffix)?.["Actual Loops"]).toBe(1);
      }
      expect(producers.get("CTE pdf_archive_sealed_pages")?.["Actual Rows"]).toBe(pageCount / pattern.length);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("tracks completion per auxiliary answer opener", async () => {
    await expectArchivedPdfPages([
      "[图片描述]\nOfficial Solution 1: Yes.\nOfficial Solution 2:",
      "Another private answer.",
      "Public prose after the answer.",
    ], [3], 2);
  });

  it("keeps an archived proof sealed through a weaker auxiliary answer opener", async () => {
    await expectArchivedPdfPages([
      "Answer: Yes.\nProof. Begin the private derivation.",
      "[图片描述]\nSolution: y =",
      "The private proof continues.",
      "The private proof ends. ∎",
      "Public prose after the proof.",
    ], [5], 4);
  });

  it("keeps an incoming inline seal when a different answer completes inside archived Vision", async () => {
    await expectArchivedPdfPages([
      "Answer: x =",
      "[图片描述]\nSolution:\nYes.",
      "3 units.",
      "Public prose after the answer.",
    ], [4], 3);
  });

  it.each(["【图表观察描述，非原文或解答】", "【识别不确定，不能据此判定正确】",
    "[图片描述]", "[图像描述]", "[图示与版面描述]", "[不确定处]"])(
    "keeps an archived example heading inside %s from making a numbered answer public", async header => {
      await expectArchivedPdfPages([
        header + "\nExample 1: Quadratic Equations",
        "1. Decide whether every cyclic group is abelian.\nSolution:\nYes.",
        "Proof. Private continuation. ∎",
        "Public prose after the proof.",
      ], [1, 4], 3);
    },
  );

  it("ignores archived auxiliary chapter headings and terminators until primary transcription resumes", async () => {
    await expectArchivedPdfPages([
      "Answer Key",
      "【图表观察描述，非原文或解答】\nChapter 2: Geometry\nEnd of Answers.",
      "More private text.",
      "【识别不确定，不能据此判定正确】\nUncertain description.\n[转写]\nChapter 2: Geometry",
      "Public prose after the chapter begins.",
    ], [4, 5], 2);
  });

  it("ignores archived auxiliary body lines and blank lines at an inline proof boundary", async () => {
    await expectArchivedPdfPages([
      "Answer: Yes.\n【图表观察描述，非原文或解答】\nAuxiliary note.\n\nAnother auxiliary note.",
      "[图像描述]\nAn auxiliary note.\n【原图忠实转写，尚需核对】\nProof. Private continuation. ∎",
      "Public prose after the proof.",
    ], [3], 2);
  });

  it.each(["解答：", "Solution:"])(
    "withholds %s and proof after a numbered question even with a preceding archived worked example", async label => {
      await expectArchivedPdfPages([
        "Example 1: Cyclic groups\nSolution: This group is abelian.",
        "1. Decide whether every cyclic group is abelian.\n" + label + "\nYes.",
        "Proof. Private continuation. ∎",
        "Public prose after the proof.",
      ], [1, 4], 2);
    },
  );

  it.each(["解答：", "Solution:", "sOlUtIoN:"])(
    "withholds %s on the page after a numbered question and the immediately following proof", async label => {
      const example = "Example 1: Cyclic groups\nSolution: This group is abelian.";
      await expectArchivedPdfPages([
        example + "\n1. Decide whether every cyclic group is abelian.",
        "Page 2 of 4\n" + label + "\nYes.",
        "Proof. Private continuation. ∎",
        "Public prose after the proof.",
      ], [1, 4], 2);
    },
  );

  it("withholds the answer and proof of a heading-free numbered question with standalone 解答：", async () => {
    await expectArchivedPdfPages([
      "Introduction to cyclic groups.",
      "1. Decide whether every cyclic group is abelian.\n解答：\nYes.",
      "证明。\nThe proof concludes. ∎",
      "Public prose after the proof.",
      "## Solutions\nA homogeneous mixture.",
      "Solutions\nSolutes dissolve in solvents.",
    ], [1, 4, 5, 6], 3);
  });

  it.each(["Answer: x =", "Answer Key"])("keeps a standalone 解答： sealed after a numbered line under %s", async opener => {
    await expectArchivedPdfPages([
      opener + "\n1. First result.",
      "解答：\nYes.",
      "The private answer section continues.",
      "Chapter 2: Geometry",
    ], [4], 3);
  });

  it("allows a numbered question after an inline seal ends on the same page", async () => {
    await expectArchivedPdfPages([
      "Answer: x =\n3. ∎\n1. Decide whether every group is cyclic.",
      "解答：\nYes.",
      "Public prose after the inline solution.",
    ], [3], 2);
  });

  it.each(["End of Answers.", "End of Solutions.", "答案完", "解答完"])(
    "reopens archived prose on the page after %s", async terminator => {
      await expectArchivedPdfPages([
        "Answer Key", terminator, "Public prose after the answers.", "Chapter 2: Geometry",
      ], [3, 4], 2);
    },
  );

  it("honors the order of answer-section reopeners and terminators on an archived page", async () => {
    await expectArchivedPdfPages([
      "Answer Key\nEnd of Answers.",
      "First public passage.",
      "Answer Key\nEnd of Answers.\nAnswer Key",
      "Private text under the reopened key.",
      "End of Solutions.",
      "Second public passage.",
    ], [2, 6], 4);
  });

  it("keeps a proof public across a missing archived page", async () => {
    const publicText = "This separate paragraph is public.";
    const publicProof = "Proof. A separate public proof.";
    const pdf = await seed(["Solution. The answer is 3.", "Omitted page.", publicProof, publicText]);
    await f.sql`UPDATE opening_sources SET mime='application/pdf' WHERE id=${pdf.sourceId}`;
    await f.sql`DELETE FROM opening_source_chunks WHERE source_id=${pdf.sourceId} AND page=2`;
    const chunks = createOpeningSourceChunksRepository(f.sql);
    expect(await chunks.listForSources(f.scope, [pdf.sourceId])).toMatchObject([{ page: 3, text: publicProof }, { page: 4, text: publicText }]);
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { page: 3 })).resolves.toMatchObject({ pages: [3, 4], text: publicProof });
  });

  it("keeps proof headings inside an archived answer section until a public theorem", async () => {
    await expectArchivedPdfPages(["Answer Key", "## Proof. Base Cases: private.",
      "Proof (by induction). Private.", "Proof of Lemma 1.1. Private.", "证明：私有推导。",
      "Theorem 2.1: Public theorem.\n\nProof. Public proof."], [6], 2);
  });

  it("keeps an archived answer section sealed through exercise subheadings", async () => {
    const subheadings = [
      "# Drills", "# Self-Check", "# Self Check", "# Problem Set 1", "# Recitation", "# 思考题",
      "# 作业", "# 课后题", "# 单元测试", "# 第十二小题", "# A. Algebra", "# 2. Algebra", "# (a)", "# b", "# （三）",
    ];
    const texts = ["Answer Key", ...subheadings.flatMap(heading => [heading, "5 units."]),
      "Chapter 2: Geometry", "Public continuation."];
    await expectArchivedPdfPages(texts, [texts.length - 1, texts.length], 3);
  });

  it.each([
    "[原生提取]\nChapter 2: Geometry\n\n[视觉转写与描述]\n【原图忠实转写，尚需核对】\nThis section introduces triangles.",
    "[本地提取（可能含OCR）]\nChapter 2: Geometry",
    "\n[视觉转写与描述]\n \n【原图忠实转写，尚需核对】\nChapter 2: Geometry",
  ])("reopens an archived answer section at a wrapped public chapter (%j)", async chapter => {
    await expectArchivedPdfPages(["Answer Key", "5 units.", chapter, "Public continuation."], [3, 4], 2);
  });

  it.each([
    "[原生提取]\nChapter 2: Geometry\nAnswer Key",
    "[原生提取]\nChapter 2: Geometry\n\n[视觉转写与描述]\n【原图忠实转写，尚需核对】\nAnswer 1: x = 3.",
    "[视觉转写与描述]\n【图表观察描述，非原文或解答】\nChapter 2: Geometry",
    "[视觉转写与描述]\n【识别不确定，不能据此判定正确】\nChapter 2: Geometry",
    "[视觉转写与描述]\n# Cached transcription for page 3\n# 图表观察描述\nChapter 2: Geometry",
    "[原生提取]\n5 units.\nChapter 2: Geometry",
  ])("keeps a wrapped page sealed when it lacks a clean first heading (%j)", async page => {
    await expectArchivedPdfPages(["Answer Key", "5 units.", page, "5 more units."], [], 4);
  });

  it.each([
    "Works Cited", "Subject Index", "Author Index: Mathematicians", "Acknowledgements",
    "About the Authors", "Notation Index", "符号表", "致谢", "名词索引", "主题索引", "词汇表", "后记",
    "Acknowledgments", "# Acknowledgments", "Afterword", "# Afterword", "Colophon", "# Colophon",
    "Appendix: Proofs", "Appendix", "Appendix B Geometry", "附录：符号表", "附录符号表",
  ])("reopens archived back matter at %s", async heading => {
    await expectArchivedPdfPages(["Answer Key", "5 units.", heading, "Public continuation."], [3, 4], 2);
  });

  it.each(["# 1.2 Algebra", "# 1.2 True Values in Logic"])(
    "keeps numbered answer headings sealed until %s", async reopening => {
      const answers = ["# 1.2 True", "# 1.2 False.", "# 2.1 Yes", "# 2.1 No", "# 2.1 None",
        "# 1.2 B", "# 1.2 A, C", "# 1 True"];
      const texts = ["Answer Key", ...answers.flatMap(answer => [answer, "5 units."]), reopening, "Public continuation."];
      await expectArchivedPdfPages(texts, [texts.length - 1, texts.length], 3);
    },
  );

  it.each([
    "Appendix: Solutions", "Appendix: Answers", "Appendix Solutions", "Appendix — Answer Key",
    "Appendix: Selected Answers", "附录：参考答案", "附录：习题解答", "附录 答案", "附录答案",
  ])("opens a second archived answer section at %s", async heading => {
    await expectArchivedPdfPages(["Answer Key", "Works Cited", heading, "5 units."], [2], 4);
  });

  it.each(["# A, C #", "# B, D.", "# A, C", "# 1.2 True #", "# ###"])(
    "keeps archived answer continuations sealed through %s", async choice => {
      await expectArchivedPdfPages([
        "# Answer Key #", choice, "5 units.", "## Works Cited ##", "## Appendix: Solutions ##", "5 units.",
        "# Algebra, Calculus #", "Public continuation.",
      ], [4, 7, 8], 3);
    },
  );

  it.each([
    "正确答案", "课后练习解答", "章节答案", "练习题答案", "练习题解答",
    "复习题答案", "复习题解答", "自测题答案", "自测题解答",
  ])("keeps an archived Chinese appendix sealed at %s", async title => {
    await expectArchivedPdfPages(["Works Cited", `## 附录：${title} ##`, "5 units."], [1], 3);
  });

  it.each([
    "参考答案与解析", "参考答案", "标准答案", "正确答案", "课后习题答案",
    "课后练习答案", "课后练习解答", "课后答案", "课后解答", "章节答案",
    "习题答案", "习题解答", "练习题答案", "练习题解答", "练习答案",
    "练习解答", "复习题答案", "复习题解答", "自测题答案", "自测题解答",
    "思考题答案", "部分习题答案", "答案与解析", "参考解答", "详细解答",
  ])("seals archived continuations after same-line content on %s", async title => {
    await expectArchivedPdfPages([`${title}：x = 3.`, "5 units.", "Chapter 2: Rings"], [3], 2);
  });

  it.each(["【参考答案】", "【参考答案（续）】", "【 参考答案 (接上页) 】"])(
    "seals the archived continuation after %s with same-line content", async heading => {
      await expectArchivedPdfPages([heading + "x = 3.", "5 units.", "Chapter 2: Rings"], [3], 2);
    },
  );

  it.each(["【答案】", "【正确答案】", "【解答】", "Solution:"])(
    "withholds an archived exercise's pending %s through its answer page", async label => {
      const stem = "Exercise 1. Solve x - 3 = 0.";
      const publicText = "Public prose continues here.";
      await expectArchivedPdfPages([stem + "\n" + label, "x = 3.", publicText], [3], 2);
      await expectArchivedPdfPages([stem, label + "\nx = 3.", publicText], [1, 3], 2);
    },
  );

  it("ends an archived inline answer after a paragraph break or a public heading", async () => {
    const stem = "Exercise 1. Solve x - 3 = 0.\n【答案】";
    await expectArchivedPdfPages([stem, "x = 3\n\nFollowing explanation", "Public prose continues here."], [3], 2);
    await expectArchivedPdfPages([stem, "x =", "3.", "Public prose continues here."], [4], 3);
    await expectArchivedPdfPages([stem, "x =", "Chapter 2: Rings", "Public prose continues here."], [3, 4], 2);
  });

  it.each(["IV.", "(iv).", "[iv].", "（iv）。", "- iv -.", "pp. 12.", "Page 12 of 300.",
    "12 / 300.", "- 12 -.", "第 十二页。", "第十二 / 三百頁。", "第十二页（共三百页）",
    "第 12 页 / 共 300 页", "第 12 页，共 300 页", "共三百页 第十二页", "Page 12",
    "Chapter 2 — Page 12", "第 2 章 | 第 12 页", "Chapter 2 Algebra — Page 12", "Chapter 2: Algebra | Page 12",
    "Section 2.1 Rings - Page 12", "第 2 章 线性代数 — 第 12 页", "2.1 Finite Groups — Page 12", "Algebra — Page 12"])(
    "ignores the running footer %j after a pending archived exercise answer", async footer => {
      const stem = "Exercise 1. Solve x - 3 = 0.\n【答案】";
      await expectArchivedPdfPages([stem + "\n" + footer, "x = 3.", "Public prose continues here."], [3], 2);
    },
  );

  it.each(["Figure out the roots by factoring.", "Figure:", "# Figure:", "Table 1 gives the factorization.",
    "Claim I can factor the polynomial.", "Note how the factors cancel.", "Definition of the notation is given below.",
    "Theorem 2.1 states this fact.", "Lemma 1.2 implies x = 3.", "Definition 3.1 requires a field.", "Figure 2 illustrates the construction.",
    "**Theorem 2.1** states this fact.", "**Theorem 2.1 states this fact.**", "__Table 1__ gives the factorization.",
    "Chapter 2 explains why this equation holds.", "Section 2.1 shows the derivation.", "Appendix A gives the factorization.",
    "表 1 给出了分解结果。", "图 2 显示了图像", "插图 1 列出了各项", "附表 1 描述了计算", "算法 1 说明了计算",
    "第 2 章解释了原因。", "第 1 节给出了推导", "定理 2.1 说明了该事实。", "引理 1 给出了条件",
    "定义 3 描述了对象", "命题 1 说明了该事实", "推论 1 可由上式得到",
    "图 2（a）显示了函数图像。", "图 2(a) 显示了函数图像。", "表 3（1）列出了数据。",
    "Figure 2(a) shows the graph.", "Table 3 (b) lists the values.", "Theorem 2.1 (Lagrange) states that G is finite.",
    "Figure 2 a: shows the graph.", "Example 1 (Lagrange) gives the construction.",
    "Figure 2(a), which shows the graph, is useful here.", "Theorem 2.1 (Lagrange), applied to G, gives the result.",
    "定理 2.1（拉格朗日），应用于 G，可得结果。", "Figure 2(a):, which shows the graph.", "Theorem 2.1: This gives the result.",
    "3.14 is the desired approximation.", "3.14 Euler's constant is irrational.", "2.718 = e", "3.14 是所需近似值。",
    "3.14 V", "3.14 厘米", "3.14 kPa", "3.14 kg/m^3", "3.14 Mmol", "3.14 平方公里/秒", "3.14 有三个解"])(
    "keeps ordinary %j inside an archived inline answer", async line => {
      const stem = "Exercise 1. Solve x - 3 = 0.\n【解答】";
      await expectArchivedPdfPages([stem, line + "\nx = 3.", "Public prose continues here."], [3], 2);
    },
  );

  it.each(["Figure 1 The rings", "Table A.2: Ring operations", "Fig. IV: Ring diagram", "Tab. 2.1 Data",
    "Table 1 Summary", "Diagram I", "# Section 2.2: Ring operations", "Theorem 2.1", "Theorem 2.1.",
    "Theorem 2.1 (Lagrange)", "# Theorem 2.1: finite rings", "**Theorem 2.1.** finite rings",
    "**Theorem 2.1**", "**Table 1: Roots**", "Chapter 2", "Lesson 2 Finite Fields", "# Section 2.2: finite rings",
    "第一章 环与域", "第 2 章：群", "表 1：分解结果", "表 1 分解结果", "定理 2.1：拉格朗日定理",
    "图 2（a）：函数图像", "Figure 2(a): Function graph", "定理 2.1（拉格朗日定理）",
    "2.1 Ring Homomorphisms", "2.1.3 Kernel of a Homomorphism", "2.3 线性变换的矩阵",
    "2.1 有限群", "2.2 有理数域", "2.3 有界算子", "2.4 在线算法"])(
    "reopens an archived inline answer at the structural heading %j", async heading => {
      const stem = "Exercise 1. Solve x - 3 = 0.\n【解答】";
      await expectArchivedPdfPages([stem, "x =", heading, "Public prose continues here."], [3, 4], 2);
    },
  );

  it.each(["Chapter 2 explains why this equation holds.", "第 2 章解释了原因。", "Appendix A gives the factorization."])(
    "does not reopen an archived answer section at the reference %j", async line => {
      await expectArchivedPdfPages(["Answer Key", line + "\nx = 3.", "5 units.", "Chapter 3: Fields"], [4], 3);
    },
  );

  it.each(["Theorem 2.1 (Lagrange)", "定理 2.1（拉格朗日定理）", "Definition 1.2", "定义 1.2",
    "Worked Example 2.1", "例题 2.1", "2.1 有限群", "2.1 AI", "2.1 ML", "2.1 OS", "2.1 LP",
    "Preface", "Introduction: Rings", "序言", "前言", "引言：环"])("reopens an archived answer section at %j after proofs and furniture", async heading => {
    await expectArchivedPdfPages([
      "Answer Key", "Proof:\n证明：\n5 units.", "Chapter 2 Algebra — Page 12\nx = 3.",
      "Chapter 2: What Is Algebra? — Page 12\n" + heading + "\nPublic explanation.", "Public continuation.",
    ], [4, 5], 3);
  });

  it("keeps measurements, result clauses, ATX prose references and titled furniture sealed across archive readers", async () => {
    const answerLines = [
      "3.14 千瓦时", "3.14 毫安时", "3.14 千瓦·时", "3.14 千伏安", "3.14 牛·米", "3.14 米每秒",
      "3.14 千米每小时", "3.14 公顷", "3.14 亩", "3.14 有实数解", "3.14 有唯一解", "3.14 在区间内", "3.14 在实数域上",
      "3.14 V", "3.14 Hz", "3.14 cm", "3.14 dB", "3.14 mL", "3.14 MB",
      "## Theorem 2.1 (Lagrange), applied to G, gives the result.", "## Figure 2(a), which shows the graph, is useful here.",
      "## Chapter 2 explains why this is true.", "## 图 2（a）显示了函数图像。", "## Example 2 gives the result.",
      "## The construction is shown below.", "## Introduction to Answers",
      "Chapter 2: What Is Algebra? — Page 12", "Section 1: What is a Ring? | Page 12",
      "第 2 章：什么是代数？｜第 12 页", "What Is Algebra? — Page 12",
    ];
    const chapter = "What Is Algebra? — Page 12\nTheorem 2.1 (Lagrange)\nPublic explanation.";
    await expectArchivedPdfPages(["Answer Key", ...answerLines.map(line => line + "\nx = 3."), chapter],
      [answerLines.length + 2], 2);
    await expectArchivedPdfPages(["Exercise 1. Solve for x.\n【解答】", answerLines.slice(0, 24).join("\n") + "\nx = 3.",
      "Chapter 3: Fields"], [3], 2);
  });

  it.each(["【解析】", "【详解（续）】", "解析（接上页）", "解析：", "详解", "详解：", "【解答(续)】"])(
    "seals an archived exercise explanation opened by %s across the page break", async label => {
      const stem = "Exercise 1. Solve x - 3 = 0.";
      await expectArchivedPdfPages([stem + "\n" + label, "x = 3.", "Public prose continues here."], [3], 2);
    },
  );

  it.each(["【解析】", "【详解（续）】", "解析：", "详解：", "解：", "【解答】", "解答（续）：", "解答（接上页）"])(
    "keeps worked-example explanations with %s public on the same and following pages", async label => {
      const example = "例题 1：解方程。";
      const explanation = label + "\nx = 3.";
      await expectArchivedPdfPages([example + "\n" + explanation, explanation, "【解析】\nPublic derivation.",
        "Chapter 2: Rings", explanation, "Chapter 3: Fields"], [1, 2, 3, 4, 6], 5);
    },
  );

  it("authorizes a worked-example excerpt found in its vetted chunk", async () => {
    const example = "例题 1：解方程。\n【解析】\nx = 3.";
    const pdf = await expectArchivedPdfPages([example, "Definition 2.1: A ring.", "【解析】\ny = 4."], [1, 2], 3);
    const chunk = pdf.snapshot.chunks[0]!;
    const excerpt = { ...chunk, text: "【解析】\nx = 3." };
    const modified = { ...chunk, text: "【解析】\ny = 4." };
    expect((await pdf.repository.authorizeChunks(f.scope, [excerpt, modified])).chunks).toEqual([excerpt]);
  });

  it("counts a sentence beginning with Page as inline answer body", async () => {
    await expectArchivedPdfPages(["Exercise 1. Solve x - 3 = 0.\n【答案】\nPage 2 gives the result.",
      "Public prose continues here."], [2], 1);
  });

  it("treats a label-only Chinese answer as a section after a structural heading ends the exercise", async () => {
    await expectArchivedPdfPages([
      "Exercise 1. Solve x - 3 = 0.", "Chapter 2: Rings", "【正确答案】", "5 units.", "Chapter 3: Fields",
    ], [1, 2, 5], 4);
  });

  it.each(["答案：x = 3.", "解答：x = 3."])("keeps the following page public after the inline label %s", async label => {
    await expectArchivedPdfPages([label, "Public continuation."], [2], 1);
  });

  it("keeps historical legacy seals settled while the current PDF version is retried", async () => {
    const pdf = await seed(["Public exercise prompt.", "Chapter 2: Vectors"]);
    const marker = { page: 1, text: "", imagePath: null, sectionSealedAtEnd: true, hadSealedContent: true };
    await f.sql`UPDATE opening_sources SET version=2,mime='application/pdf' WHERE id=${pdf.sourceId}`;
    await f.sql`INSERT INTO opening_pdf_parse_segments(workspace_id,source_id,source_version,parser_profile,page_start,page_end,state,pages)
      VALUES(${f.scope.workspaceId},${pdf.sourceId},1,'pdf-publication-page-seal-v1',1,1,'ready',${f.sql.json([marker])})`;
    for (const state of ["ready", "running", "failed"]) {
      await f.sql`UPDATE opening_sources SET parse_state=${state} WHERE id=${pdf.sourceId}`;
      await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { version: 1, page: 2 }))
        .resolves.toMatchObject({ version: 1, currentVersion: 2, pages: [1, 2], text: "Chapter 2: Vectors" });
    }

    await f.sql`UPDATE opening_pdf_parse_segments SET pages=${f.sql.json([{ ...marker, publicationSealCommitted: false }])}
      WHERE source_id=${pdf.sourceId} AND source_version=1`;
    await expect(readOpeningSourceContent(f.sql, f.scope, pdf.sourceId, { version: 1, page: 2 }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });

});
