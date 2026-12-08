// Hard limit checks on a finished offer. These run after the rules, so even a
// buggy rule or a bad config cannot produce an offer that breaks a law. Any
// violation turns the decision into a HOLD with the reason, never a send.
// The same checks run again at approval and at send time (phase 5).

import type { TeamConfig } from "../config/schema";
import type { FanProfile, OfferDecision } from "../model/types";
import { HARD_LIMITS } from "./limits";

export function offerViolations(
  o: OfferDecision,
  consent: FanProfile["consent"],
  team: TeamConfig | null,
  opts: { marketerEdited?: boolean; cartValueCents?: number | null } = {},
): string[] {
  const v: string[] = [];
  if (o.offerType === "promo_code") {
    if (o.discountPct === null || !Number.isInteger(o.discountPct) || o.discountPct < 1) v.push("Promo code without a valid whole number discount.");
    else if (o.discountPct > HARD_LIMITS.maxDiscountPct) v.push(`Discount ${o.discountPct}% is above the ${HARD_LIMITS.maxDiscountPct}% hard limit.`);
  } else if (o.discountPct !== null) {
    v.push(`A ${o.offerType} must not carry a discount.`);
  }
  if (o.channel === "email" || o.channel === "push") {
    if (consent[o.channel] !== true) v.push(`Fan has not opted in to ${o.channel}.`);
  }
  if ((o.channel === "sales_rep") !== (o.offerType === "sales_task")) v.push("Only a sales task goes to the salesperson.");
  if (team && o.offerType === "promo_code" && o.discountPct !== null && opts.cartValueCents === null) {
    v.push(`Cart value is unknown, so the $${team.discounts.maxDiscountCents / 100} per order cap cannot be checked. No code.`);
  }
  if (team && o.offerType === "promo_code" && o.discountPct !== null && opts.cartValueCents) {
    const saving = Math.round((opts.cartValueCents * o.discountPct) / 100);
    if (saving > team.discounts.maxDiscountCents) {
      v.push(`${o.discountPct}% saves $${Math.round(saving / 100)} on this cart, above the $${team.discounts.maxDiscountCents / 100} per order cap.`);
    }
  }
  if (team && o.offerType === "promo_code" && o.discountPct !== null && o.discountPct > team.discounts.autoMaxPct && !opts.marketerEdited) {
    v.push(`Engine proposed ${o.discountPct}%, above the team's automatic max of ${team.discounts.autoMaxPct}%.`);
  }
  return v;
}
