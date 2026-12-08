import type { TeamConfig } from "../config/schema";

/** The discount for a slot from the team's band table, or 0 when no band covers it. */
export function bandDiscount(daysOut: number, soldPct: number, team: TeamConfig): number {
  const band = team.discounts.bands.find(
    (b) =>
      daysOut >= b.minDaysOut &&
      (b.maxDaysOut === null || daysOut <= b.maxDaysOut) &&
      soldPct >= b.soldFromPct &&
      soldPct < b.soldBelowPct,
  );
  return band?.discountPct ?? 0;
}

/**
 * Why the band table gives no code, read from the config itself so the reason
 * stays true whatever bands a team sets.
 */
export function noBandReason(daysOut: number, soldPct: number, team: TeamConfig): string {
  const min = team.thresholds.minDaysOutForDiscount;
  if (daysOut < min) return `only ${daysOut} days out: no codes in the last ${min} days, so fans do not learn to wait for one`;
  const forSold = team.discounts.bands.filter((b) => b.discountPct > 0 && soldPct >= b.soldFromPct && soldPct < b.soldBelowPct);
  const latest = Math.max(...forSold.map((b) => b.maxDaysOut ?? Infinity));
  if (forSold.length && daysOut > latest) return `${daysOut} days out: still plenty of time to sell at full price (codes start ${latest} days before the match)`;
  return `no discount band covers ${daysOut} days out at ${soldPct}% sold`;
}
