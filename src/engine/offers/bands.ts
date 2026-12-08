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
