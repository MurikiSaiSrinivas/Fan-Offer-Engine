// Offer rules. Money decisions are rules, never a model: auditable, testable,
// identical on every run. Discounts only go where a seat would otherwise stay
// empty; loyalty earns perks, not discounts.

import { bandDiscount, noBandReason } from "./bands";
import type { Candidate } from "../model/types";
import type { OfferDraft, OfferRule, Segment } from "./offerRule";

/** Who the fan is, in one plain sentence a marketer reads first. */
function whoIs(c: Candidate, seg: Segment): string {
  const n = c.profile.lifetimeTickets;
  const tickets = n === null ? "" : `, ${n} ticket${n === 1 ? "" : "s"} bought`;
  switch (seg.stage) {
    case "first_time_buyer":
      return "New fan, never bought a ticket.";
    case "lapsed": {
      const d = c.profile.daysSinceLastPurchase;
      return `Lapsed fan, last ticket ${d === null ? "a long time" : `about ${Math.max(1, Math.round(d / 30))} months`} ago.`;
    }
    case "vip":
      return `${c.profile.seasonPass ? "Season pass holder" : "VIP"}${tickets}.`;
    case "active":
      return `Regular${tickets}${c.profile.seasonPass ? "" : ", no season pass"}.`;
    default:
      return "No purchase history on file.";
  }
}

/** How the section is selling, in words first and the number after. */
function sectionState(section: string, seg: Segment): string {
  if (seg.soldPct === null) return `${section}, sold % unknown`;
  const pace = seg.demand === "high" ? "is nearly sold out" : seg.demand === "low" ? "is selling slowly" : "is selling steadily";
  return `${section} ${pace} (${seg.soldPct}% sold)`;
}

const daysToGo = (n: number) => `${n} day${n === 1 ? "" : "s"} to go`;

const DAY_MS = 86_400_000;
const dollars = (cents: number) => `$${Math.round(cents / 100)}`;

export const vipCall: OfferRule = {
  id: "vip_call",
  label: "VIP with a big cart",
  description: "VIP fans with a high value cart get a personal call from the salesperson, never a discount.",
  fieldsUsed: ["Season Pass", "Lifetime Tickets", "Cart Value"],
  applies: (c, seg, { team }) =>
    seg.stage === "vip" && c.primary.cartValueCents !== null && c.primary.cartValueCents >= team.thresholds.vipCartValueCents,
  build: (c, seg) => {
    const seats = c.primary.seats ? `${c.primary.seats} ${c.primary.section} seats` : `${c.primary.section} seats`;
    const why =
      seg.demand === "high"
        ? `${sectionState(c.primary.section, seg)}, so this is not about filling a seat. It is about not losing a loyal fan's order: a call is the fastest way to help them finish.`
        : `An order this size from a fan this loyal deserves a personal call, not an automated message.`;
    return {
      offerType: "sales_task",
      discountPct: null,
      addOn: null,
      drivers: [c.profile.seasonPass ? "Season Pass" : "Lifetime Tickets", "Cart Value", "Section Sold %"],
      reason: `${whoIs(c, seg)} Left a ${dollars(c.primary.cartValueCents!)} order for ${seats}, ${daysToGo(seg.daysOut)}. ${why} No discount.`,
    };
  },
};

export const planUpsell: OfferRule = {
  id: "plan_upsell",
  label: "Regular without a ticket plan",
  description: "Active fans who buy often but hold no season pass get a salesperson call, at least a week out: finish this cart, then pitch a ticket plan. Full price, never a discount.",
  fieldsUsed: ["Lifetime Tickets", "Season Pass", "Match"],
  applies: (c, seg, { team }) =>
    seg.stage === "active" &&
    !c.profile.seasonPass &&
    (c.profile.lifetimeTickets ?? 0) >= team.thresholds.planUpsellMinTickets &&
    seg.daysOut >= team.thresholds.planUpsellMinDaysOut,
  build: (c, seg) => ({
    offerType: "sales_task",
    discountPct: null,
    addOn: null,
    drivers: ["Lifetime Tickets", "Season Pass"],
    reason: `${whoIs(c, seg)} They buy match by match, so a ticket plan likely saves them money and keeps them coming back. A salesperson call can help finish this order, then pitch the plan. No discount.`,
  }),
};

export const fastSection: OfferRule = {
  id: "fast_section",
  label: "Section selling fast",
  description: "Seats that will sell at full price never get a discount. Merch buyers get a full price add-on suggestion.",
  fieldsUsed: ["Section Sold %", "Shop Spend (12 mo)"],
  applies: (_c, seg) => seg.demand === "high",
  build: (c, seg, { team }) => {
    const spend = c.profile.shopSpend12moCents;
    const merch = (seg.stage === "active" || seg.stage === "vip") && spend !== null && spend >= team.thresholds.merchMinShopSpendCents;
    const base = `${whoIs(c, seg)} ${sectionState(c.primary.section, seg)}, so these seats will sell at full price. No discount.`;
    return merch
      ? {
          offerType: "merch_addon",
          discountPct: null,
          addOn: team.offers.merchAddOnItem,
          drivers: ["Section Sold %", "Shop Spend (12 mo)"],
          reason: `${base} They spent ${dollars(spend!)} in the shop this year, so suggest a ${team.offers.merchAddOnItem} at full price.`,
        }
      : { offerType: "reminder", discountPct: null, addOn: null, drivers: ["Section Sold %"], reason: `${base} A friendly reminder is enough.` };
  },
};

export const discountBand: OfferRule = {
  id: "discount_band",
  label: "Slow section, first time or lapsed fan",
  description: "A single use code from the band table, only where a seat would otherwise stay empty: bigger as the match gets closer, none in the last week. When no code is allowed, this rule says why and sends a reminder.",
  fieldsUsed: ["Section Sold %", "Match", "Lifetime Tickets", "Last Purchase"],
  // Owns every slow first time or lapsed fan, so each "no code" reason is written here and nowhere else.
  applies: (_c, seg) => seg.demand === "low" && (seg.stage === "first_time_buyer" || seg.stage === "lapsed"),
  build: (c, seg, { team, now, history }) => {
    const decline = (reason: string, drivers: OfferRule["fieldsUsed"], notes?: OfferDraft["notes"]): OfferDraft => ({
      offerType: "reminder", discountPct: null, addOn: null, drivers, reason, ...(notes ? { notes } : {}),
    });
    const who = `${whoIs(c, seg)} ${sectionState(c.primary.section, seg)}, ${daysToGo(seg.daysOut)}.`;
    const bandPct = bandDiscount(seg.daysOut, seg.soldPct!, team);
    if (bandPct === 0) return decline(`${who} No code: ${noBandReason(seg.daysOut, seg.soldPct!, team)}. A reminder instead.`, ["Match", "Section Sold %"]);
    // Per order dollar cap: a big cart gets a smaller percentage, never a bigger saving.
    const value = c.primary.cartValueCents;
    // Unknown means no, as with consent: without the cart value the per order cap cannot be checked.
    if (value === null) {
      return decline(`${who} Would qualify for ${bandPct}%, but the cart value is missing, so the ${dollars(team.discounts.maxDiscountCents)} per order cap cannot be checked. No code; a reminder instead.`, ["Cart Value", "Section Sold %"]);
    }
    const capPct = Math.floor((team.discounts.maxDiscountCents * 100) / value);
    const pct = Math.min(bandPct, capPct);
    if (pct < 1) {
      return decline(`${who} The order is so large that even 1% would pass the ${dollars(team.discounts.maxDiscountCents)} per order cap. A reminder instead.`, ["Cart Value", "Section Sold %"]);
    }
    const capNote = pct < bandPct ? ` Band gives ${bandPct}%, lowered to ${pct}% to stay within the ${dollars(team.discounts.maxDiscountCents)} per order cap.` : "";
    const g = team.antiGaming;
    const drivers = ["Section Sold %", "Match", seg.stage === "lapsed" ? "Last Purchase" : "Lifetime Tickets"] as OfferRule["fieldsUsed"];
    const lastDiscount = history.lastDiscountAt(c.teamId, c.fanId);
    const lastRedeem = history.lastCodeRedemptionAt(c.teamId, c.fanId);
    const recent = (d: Date | null, days: number) => d !== null && now.getTime() - d.getTime() < days * DAY_MS;

    const blockedBy = recent(lastDiscount, g.discountCooldownDays)
      ? { ruleId: "discount_cooldown", detail: `Fan already got a discount code in the last ${g.discountCooldownDays} days.` }
      : recent(lastRedeem, g.repeatConverterCooldownDays)
        ? { ruleId: "repeat_converter", detail: `Fan converted on a code in the last ${g.repeatConverterCooldownDays} days; no new code.` }
        : null;

    if (blockedBy) {
      return decline(`${who} Would qualify for ${pct}%, but anti gaming applies: ${blockedBy.detail} A reminder instead.`, drivers, [
        { ruleId: blockedBy.ruleId, label: "Anti gaming guard", status: "stop", detail: blockedBy.detail },
      ]);
    }
    return {
      offerType: "promo_code",
      discountPct: pct,
      addOn: null,
      drivers,
      reason: `${who} ${
        seg.daysOut <= 13
          ? `With the match this close, these seats will likely stay empty, so a ${pct}% code`
          : `A small ${pct}% code now`
      } could ${seg.stage === "lapsed" ? "bring them back" : "turn this into their first ticket"}. Single use, lasts ${g.codeExpiryHours} hours.${capNote}`,
      notes: [
        { ruleId: "anti_gaming", label: "Anti gaming guard", status: "pass", detail: `No discount in the last ${g.discountCooldownDays} days and no recent code redemption.` },
      ],
    };
  },
};

export const loyaltyPerk: OfferRule = {
  id: "loyalty_perk",
  label: "Regular in a slow section",
  description: "Active fans and VIPs in a slow section get a small thank you perk, never a price cut.",
  fieldsUsed: ["Section Sold %", "Lifetime Tickets", "Season Pass"],
  applies: (_c, seg) => seg.demand === "low" && (seg.stage === "active" || seg.stage === "vip"),
  build: (c, seg, { team }) => ({
    offerType: "loyalty_perk",
    discountPct: null,
    addOn: team.offers.loyaltyPerk,
    drivers: ["Section Sold %", seg.stage === "vip" && c.profile.seasonPass ? "Season Pass" : "Lifetime Tickets"],
    reason: `${whoIs(c, seg)} ${sectionState(c.primary.section, seg)}. Loyal fans get a thank you, not a price cut: ${team.offers.loyaltyPerk}.`,
  }),
};

export const reminder: OfferRule = {
  id: "reminder",
  label: "Everything else",
  description: "No rule justifies a discount: a plain reminder.",
  fieldsUsed: [],
  applies: () => true,
  build: (c, seg) => {
    const who = whoIs(c, seg);
    if (seg.soldPct === null || seg.stage === "unknown") {
      const missing = [seg.soldPct === null ? "section sold %" : null, seg.stage === "unknown" ? "purchase history" : null].filter(Boolean).join(" and ");
      return {
        offerType: "reminder",
        discountPct: null,
        addOn: null,
        drivers: seg.soldPct === null ? ["Section Sold %"] : ["Lifetime Tickets"],
        reason: `${who} ${c.primary.section}, ${daysToGo(seg.daysOut)}. The ${missing} is missing, so nothing can justify a discount or perk. A reminder is safe without it.`,
      };
    }
    return {
      offerType: "reminder",
      discountPct: null,
      addOn: null,
      drivers: ["Section Sold %"],
      reason: `${who} ${sectionState(c.primary.section, seg)}, ${daysToGo(seg.daysOut)}. Nothing here calls for a discount or perk, so a friendly reminder.`,
    };
  },
};
