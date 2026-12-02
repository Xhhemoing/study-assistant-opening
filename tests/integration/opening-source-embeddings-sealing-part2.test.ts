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
describe("pgvector material repository (part 2a)", { timeout: 30_000 }, () => {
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

});
