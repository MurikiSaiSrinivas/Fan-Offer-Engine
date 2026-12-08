import type { TeamConfig } from "../../engine/config/schema";
import type { OfferDecision } from "../../engine/model/types";
import type { MessageCopy } from "../../store/types";

export interface CopyInput {
  team: TeamConfig;
  offer: OfferDecision;
  matchLabel: string;
  section: string;
  seats: number | null;
}

/** Writes message text only. Never decides money or consent. Phase 7 adds an AI writer behind this. */
export interface CopyWriter {
  write(input: CopyInput): Promise<MessageCopy>;
}
