import { studyPackIRSchema, type StudyPackIR } from "@aistudy/contracts";
import rawKaoyanLimitGoldV1 from "./kaoyan-limit-gold-v1.json";

/**
 * Answer-bearing study pack catalog: import only from the server catalog subpath
 * (`@aistudy/domain/study-pack-catalog`), never from the public domain barrel.
 * Clients must receive only `projectClientSafeStudyPack(pack, revealedIds)`.
 */
export const KAOYAN_LIMIT_GOLD_PACK: StudyPackIR = studyPackIRSchema.parse(rawKaoyanLimitGoldV1);

export const OFFICIAL_STUDY_PACKS: readonly StudyPackIR[] = [KAOYAN_LIMIT_GOLD_PACK];

export function getOfficialStudyPackById(id: string): StudyPackIR | null {
  return OFFICIAL_STUDY_PACKS.find((pack) => pack.manifest.id === id) ?? null;
}
