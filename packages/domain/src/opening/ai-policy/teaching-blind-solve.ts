import { isDeepStrictEqual } from "node:util";
import { teachingBlindSolveReceiptSchema, type TeachingBlindSolveReceipt, type TeachingBlindSolveIdentity, type TeachingQuestionInteraction } from "@aistudy/contracts";

export function renderTeachingQuestionText(question: string, interaction?: TeachingQuestionInteraction): string {
  if (interaction?.kind === "choice") {
    return `${question}\n${interaction.options.map(option => `${option.id}. ${option.label}`).join("\n")}`;
  }
  if (interaction?.kind === "numeric" && interaction.unit) {
    return `${question}\n单位：${interaction.unit}`;
  }
  return question;
}

/** Eligibility metadata only. This is NOT a learner verdict or an independence upgrade. */
export function teachingBlindSolveMatchesCurrent(receipt: TeachingBlindSolveReceipt | null | undefined, identity: TeachingBlindSolveIdentity): boolean {
  return teachingBlindSolveReceiptSchema.safeParse(receipt).success && receipt?.decision === "match"
    && !!receipt.costLedgerRef && !!receipt.modelSnapshot && !!receipt.family
    && isDeepStrictEqual(receipt.identity, identity);
}
