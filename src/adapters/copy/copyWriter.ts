import type { TeamConfig } from "../../engine/config/schema";
import type { FanProfile, FanStage, OfferDecision } from "../../engine/model/types";
import type { MessageCopy } from "../../store/types";

/** What we know about the fan, reduced to what a message may use. Never raw amounts. */
export interface FanFacts {
  stage: FanStage;
  lifetimeTickets: number | null;
  /** Rounded months since the last ticket; null when never bought or unknown. */
  monthsSinceLastTicket: number | null;
  seasonPass: boolean;
  boughtMerchThisYear: boolean;
  startedIn: "web" | "app";
}

export interface CopyInput {
  team: TeamConfig;
  offer: OfferDecision;
  matchLabel: string;
  section: string;
  seats: number | null;
  daysUntilMatch: number | null;
  fan: FanFacts;
}

/** Writes message text only. Never decides money or consent. */
export interface CopyWriter {
  write(input: CopyInput): Promise<MessageCopy>;
}

export function fanFacts(profile: FanProfile | undefined, stage: FanStage, startedIn: "web" | "app"): FanFacts {
  return {
    stage,
    lifetimeTickets: profile?.lifetimeTickets ?? null,
    monthsSinceLastTicket: profile?.daysSinceLastPurchase != null ? Math.max(1, Math.round(profile.daysSinceLastPurchase / 30)) : null,
    seasonPass: profile?.seasonPass ?? false,
    boughtMerchThisYear: (profile?.shopSpend12moCents ?? 0) > 0,
    startedIn,
  };
}

/**
 * Things a message can warmly say about this fan, already phrased for the fan.
 * Built only from data we hold, and never amounts or exact counts, so a message
 * feels personal without sounding like it is reading the fan's records.
 */
export function fanStory(f: FanFacts, team: TeamConfig): string[] {
  const out: string[] = [];
  const club = team.voice.nickname;
  if (f.stage === "first_time_buyer") out.push(`This would be their first ${club} match.`);
  if (f.stage === "lapsed") out.push(`They have not been to a ${club} match in a while.`);
  if (f.stage === "vip" && f.seasonPass) out.push(`They are a season pass holder.`);
  if (f.stage === "vip" && !f.seasonPass) out.push(`They are one of the club's most loyal fans.`);
  if (f.stage === "active" && (f.lifetimeTickets ?? 0) >= 5) out.push(`They come to ${club} matches often.`);
  if (f.boughtMerchThisYear) out.push(`They picked up ${club} gear from the shop this year.`);
  if (f.startedIn === "app") out.push(`They started this order in the team app.`);
  return out;
}
