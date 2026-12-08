// Deterministic copy. Used when no AI writer is configured, and as the
// fallback whenever AI copy fails its checks. Labeled "template" on the card.

import type { CopyWriter } from "./copyWriter";

import { CODE_PLACEHOLDER as CODE } from "../../engine/guardrails/copyChecks";

export const templateCopyWriter: CopyWriter = {
  async write({ team, offer, matchLabel, section, seats }) {
    const label = matchLabel.replace(/\s*\(.*\)\s*$/, "");
    const match = label.charAt(0).toLowerCase() + label.slice(1);
    const seatText = seats ? `${seats} seat${seats === 1 ? "" : "s"}` : "your seats";
    const name = team.displayName;
    const are = seats === 1 ? "is" : "are";
    const sub = (s: string) => (offer.channel === "email" ? s : null);
    switch (offer.offerType) {
      case "promo_code":
        return {
          source: "template",
          subject: sub(`${offer.discountPct}% off your ${section} seats`),
          body: `Your ${seatText} in ${section} for the ${match} ${are} still waiting. Use ${CODE} for ${offer.discountPct}% off. The code is just for you and expires in ${team.antiGaming.codeExpiryHours} hours.`,
        };
      case "merch_addon":
        return {
          source: "template",
          subject: sub(`Your ${section} seats are going fast`),
          body: `${section} is nearly sold out for the ${match}. Finish your order for ${seatText} and add a ${offer.addOn} to wear on matchday.`,
        };
      case "loyalty_perk":
        return {
          source: "template",
          subject: sub(`A thank you for your next ${name} match`),
          body: `Thanks for being a regular. Your ${seatText} in ${section} for the ${match} ${are} still in your cart. Finish your order and enjoy ${offer.addOn}.`,
        };
      case "sales_task":
        return {
          source: "template",
          subject: null,
          body:
            offer.ruleId === "plan_upsell"
              ? `Call this ${name} fan about their ${seatText} in ${section} for the ${match}. They buy often but have no season pass: help them finish this cart, then talk through a ticket plan. Full price only.`
              : `Call this ${name} ${offer.stage === "vip" ? "VIP" : "fan"} about their ${seatText} in ${section} for the ${match}. They left the cart; offer help finishing it. Full price only.`,
        };
      default:
        return {
          source: "template",
          subject: sub(`Still thinking about the ${match}?`),
          body: `Your ${seatText} in ${section} for the ${match} ${are} still in your cart. Finish your order before ${seats === 1 ? "it goes" : "they go"}.`,
        };
    }
  },
};

