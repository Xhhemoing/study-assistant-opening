import type { PdfTextSpan } from "./pdf-ghost-sanitizer";

export type PdfSealMode = "section_sealed" | "inline_sealed" | "inline_proof_sealed";
export type ParserInput = { path: string; mime: string; maxPages: number; timeoutSeconds?: number; pageStart?: number; pageEnd?: number; initialSealMode?: PdfSealMode; initialInlineProofBoundary?: boolean; initialInWorkedExample?: boolean; initialInExercise?: boolean; initialPreviousNumberedQuestion?: boolean; localImageOcr?: boolean; nativeOnly?: boolean };
export type VisualPageKind = "scan" | "formula" | "table" | "picture";
export type ParsedPage = { page: number; text: string; imagePath: string | null; spans?: ReadonlyArray<PdfTextSpan>; textSpans?: ReadonlyArray<PdfTextSpan>; visualKinds?: VisualPageKind[]; sectionSealedAtEnd?: boolean; inlineSealedAtEnd?: boolean; inlineEmptyAtEnd?: boolean; inlineProofSealedAtEnd?: boolean; inlineProofBoundaryPendingAtEnd?: boolean; completedInlineAnswerDigest?: string; hadSealedContent?: boolean; inWorkedExampleAtEnd?: boolean; previousNumberedQuestionAtEnd?: boolean; inExerciseAtEnd?: boolean };
export type ParserRunner = (argv: string[], signal: AbortSignal) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;
export type ParseDocument = (input: ParserInput, signal: AbortSignal) => Promise<ParsedPage[]>;
