import type { TeamConfig } from "../config/schema";
import type { Candidate, Demand, FanProfile, FanStage } from "../model/types";

/** VIP first, then first time buyer, then lapsed, else active. Unknown history never makes a fan lapsed. */
export function classifyStage(c: Candidate, team: TeamConfig): FanStage {
  const p = c.profile;
  const t = team.thresholds;
  if (p.seasonPass || (p.lifetimeTickets ?? 0) >= t.vipLifetimeTickets) return "vip";
  if (p.lifetimeTickets === 0 || p.neverPurchased) return "first_time_buyer";
  // Purchase history unknown: we cannot say if this fan is new, lapsed or loyal.
  if (p.lifetimeTickets === null) return "unknown";
  if (p.daysSinceLastPurchase !== null && p.daysSinceLastPurchase > t.lapsedAfterDays) return "lapsed";
  return "active";
}

/** Plain words for why this fan got their stage, with their own numbers. */
export function explainStage(p: FanProfile, team: TeamConfig): string {
  const t = team.thresholds;
  const n = p.lifetimeTickets;
  const tickets = n === null ? "" : `${n} ticket${n === 1 ? "" : "s"} bought`;
  const last = p.daysSinceLastPurchase === null ? "last purchase date missing" : `last one ${p.daysSinceLastPurchase} days ago`;
  if (p.seasonPass) return "VIP because they hold a season pass.";
  if ((n ?? 0) >= t.vipLifetimeTickets) return `VIP because they have ${tickets}. VIP starts at ${t.vipLifetimeTickets}.`;
  if (n === 0 || p.neverPurchased) return "First time buyer because they have never bought a ticket.";
  if (n === null) return "History unknown because the export has no ticket count for this fan, so we cannot tell new from loyal.";
  if (p.daysSinceLastPurchase !== null && p.daysSinceLastPurchase > t.lapsedAfterDays)
    return `Lapsed because they have ${tickets}, ${last}. Over ${t.lapsedAfterDays} days without a purchase counts as lapsed.`;
  return p.daysSinceLastPurchase === null
    ? `Active because they have ${tickets}. The ${last}, so we do not call them lapsed.`
    : `Active because they have ${tickets}, ${last}, inside the ${t.lapsedAfterDays} day window.`;
}

/** The sorting order, checked top to bottom. The first match wins. */
export function stageLadder(team: TeamConfig): { stage: FanStage; rule: string }[] {
  const t = team.thresholds;
  return [
    { stage: "vip", rule: `VIP: season pass, or ${t.vipLifetimeTickets}+ tickets bought` },
    { stage: "first_time_buyer", rule: "First time buyer: never bought a ticket" },
    { stage: "unknown", rule: "History unknown: ticket count missing from the export" },
    { stage: "lapsed", rule: `Lapsed: no purchase in over ${t.lapsedAfterDays} days` },
    { stage: "active", rule: `Active: everyone else (bought within ${t.lapsedAfterDays} days)` },
  ];
}

export function classifyDemand(soldPct: number | null, team: TeamConfig): Demand {
  if (soldPct === null) return "unknown";
  if (soldPct >= team.thresholds.highDemandSoldPct) return "high";
  if (soldPct < team.thresholds.lowDemandSoldPct) return "low";
  return "medium";
}

export const STAGE_LABEL: Record<FanStage, string> = {
  first_time_buyer: "first time buyer",
  active: "active fan",
  lapsed: "lapsed fan",
  vip: "VIP",
  unknown: "fan with unknown history",
};
