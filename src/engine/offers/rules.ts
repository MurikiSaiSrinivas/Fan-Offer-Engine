// Offer rules. Money decisions are rules, never a model: auditable, testable,
// identical on every run. Discounts only go where a seat would otherwise stay
// empty; loyalty earns perks, not discounts.

import { bandDiscount } from "./bands";
import type { OfferRule } from "./offerRule";
import { STAGE_LABEL } from "./segment";

const DAY_MS = 86_400_000;
const dollars = (cents: number) => `$${Math.round(cents / 100)}`;

export const vipCall: OfferRule = {
  id: "vip_call",
  label: "VIP with a big cart",
  description: "VIP fans with a high value cart get a personal call from the salesperson, never a discount.",
  fieldsUsed: ["Season Pass", "Lifetime Tickets", "Cart Value"],
  applies: (c, seg, { team }) =>
    seg.stage === "vip" && c.primary.cartValueCents !== null && c.primary.cartValueCents >= team.thresholds.vipCartValueCents,
  build: (c) => ({
    offerType: "sales_task",
    discountPct: null,
    addOn: null,
    drivers: [c.profile.seasonPass ? "Season Pass" : "Lifetime Tickets", "Cart Value", "Section Sold %"],
    reason: `VIP fan with a ${dollars(c.primary.cartValueCents!)} cart. A personal call fits better than an automated message. No discount.`,
  }),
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
  build: (c) => ({
    offerType: "sales_task",
    discountPct: null,
    addOn: null,
    drivers: ["Lifetime Tickets", "Season Pass"],
    reason: `${c.profile.lifetimeTickets} tickets bought and no season pass. Buying game by game, a plan likely saves them money and locks in their seats for the team. A salesperson call can help finish this cart and pitch a ticket plan. No discount.`,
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
    const base = `${c.primary.section} is ${seg.soldPct}% sold, so these seats will sell at full price. No discount.`;
    return merch
      ? {
          offerType: "merch_addon",
          discountPct: null,
          addOn: team.offers.merchAddOnItem,
          drivers: ["Section Sold %", "Shop Spend (12 mo)"],
          reason: `${base} The fan spent ${dollars(spend!)} in the shop this year, so suggest a full price add-on.`,
        }
      : { offerType: "reminder", discountPct: null, addOn: null, drivers: ["Section Sold %"], reason: `${base} A reminder is enough.` };
  },
};

export const discountBand: OfferRule = {
  id: "discount_band",
  label: "Slow section, first time or lapsed fan",
  description: "A single use code from the band table, only where a seat would otherwise stay empty: bigger as the match gets closer, none in the last week.",
  fieldsUsed: ["Section Sold %", "Match", "Lifetime Tickets", "Last Purchase"],
  applies: (_c, seg, { team }) =>
    seg.demand === "low" &&
    (seg.stage === "first_time_buyer" || seg.stage === "lapsed") &&
    seg.daysOut >= team.thresholds.minDaysOutForDiscount &&
    bandDiscount(seg.daysOut, seg.soldPct!, team) > 0,
  build: (c, seg, { team, now, history }) => {
    const bandPct = bandDiscount(seg.daysOut, seg.soldPct!, team);
    // Per order dollar cap: a big cart gets a smaller percentage, never a bigger saving.
    const value = c.primary.cartValueCents;
    // Unknown means no, as with consent: without the cart value the per order cap cannot be checked.
    if (value === null) {
      return {
        offerType: "reminder",
        discountPct: null,
        addOn: null,
        drivers: ["Cart Value", "Section Sold %"],
        reason: `Would qualify for ${bandPct}%, but the cart value is missing, so the ${dollars(team.discounts.maxDiscountCents)} per order cap cannot be checked. No code; a reminder instead.`,
      };
    }
    const capPct = Math.floor((team.discounts.maxDiscountCents * 100) / value);
    const pct = Math.min(bandPct, capPct);
    if (pct < 1) {
      return {
        offerType: "reminder",
        discountPct: null,
        addOn: null,
        drivers: ["Cart Value", "Section Sold %"],
        reason: `Cart is so large that even 1% would pass the ${dollars(team.discounts.maxDiscountCents)} per order cap. A reminder instead.`,
      };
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
      return {
        offerType: "reminder",
        discountPct: null,
        addOn: null,
        drivers,
        reason: `Would qualify for ${pct}%, but anti gaming applies: ${blockedBy.detail} A reminder instead.`,
        notes: [{ ruleId: blockedBy.ruleId, label: "Anti gaming guard", status: "stop", detail: blockedBy.detail }],
      };
    }
    return {
      offerType: "promo_code",
      discountPct: pct,
      addOn: null,
      drivers,
      reason: `${STAGE_LABEL[seg.stage][0]!.toUpperCase()}${STAGE_LABEL[seg.stage].slice(1)}, ${c.primary.section} only ${seg.soldPct}% sold, ${seg.daysOut} days out. A ${pct}% single use code, expiring ${g.codeExpiryHours} hrs after sending, ${seg.daysOut <= 13 ? "can fill a seat that is likely to stay empty with the match this close" : "can win a sale before the section falls behind"}.${capNote}`,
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
    reason: `${seg.stage === "vip" ? "VIP" : "Active fan"} with ${c.profile.lifetimeTickets ?? "many"} lifetime tickets, ${c.primary.section} only ${seg.soldPct}% sold. Loyalty earns a perk, not a discount: ${team.offers.loyaltyPerk}.`,
  }),
};

export const reminder: OfferRule = {
  id: "reminder",
  label: "Everything else",
  description: "No rule justifies a discount: a plain reminder.",
  fieldsUsed: [],
  applies: () => true,
  build: (c, seg) => {
    const who = `${STAGE_LABEL[seg.stage][0]!.toUpperCase()}${STAGE_LABEL[seg.stage].slice(1)}`;
    if (seg.soldPct === null || seg.stage === "unknown") {
      const missing = [seg.soldPct === null ? "section sold %" : null, seg.stage === "unknown" ? "purchase history" : null].filter(Boolean).join(" and ");
      return {
        offerType: "reminder",
        discountPct: null,
        addOn: null,
        drivers: seg.soldPct === null ? ["Section Sold %"] : ["Lifetime Tickets"],
        reason: `${who}, ${c.primary.section}, ${seg.daysOut} days out. The ${missing} is missing, so no discount or perk can be justified. A reminder is safe without it.`,
      };
    }
    const slowNewFan = seg.demand === "low" && (seg.stage === "first_time_buyer" || seg.stage === "lapsed");
    if (slowNewFan && seg.daysOut >= 7) {
      return {
        offerType: "reminder",
        discountPct: null,
        addOn: null,
        drivers: ["Match", "Section Sold %"],
        reason: `${who}, ${c.primary.section} ${seg.soldPct}% sold, but ${seg.daysOut} days out: still plenty of time to sell at full price, so no discount yet. A reminder.`,
      };
    }
    return {
      offerType: "reminder",
      discountPct: null,
      addOn: null,
      drivers: ["Section Sold %"],
      reason: `${who}, ${c.primary.section} ${seg.soldPct}% sold, ${seg.daysOut} days out. No case for a discount, so a reminder.`,
    };
  },
};
