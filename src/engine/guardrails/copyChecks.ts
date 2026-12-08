// Checks on message text, whoever wrote it (template, AI, or a marketer edit).
// The words must match the decision: no invented discounts, no code on a
// reminder, the code placeholder present on a promo.

import type { OfferDecision } from "../model/types";
import type { MessageCopy } from "../../store/types";

export const CODE_PLACEHOLDER = "{{CODE}}";
const MAX_LEN = { email: 600, push: 240, sales_rep: 600 } as const;

export function copyViolations(copy: MessageCopy, offer: OfferDecision): string[] {
  const v: string[] = [];
  const text = `${copy.subject ?? ""} ${copy.body}`;
  if (!copy.body.trim()) v.push("Message is empty.");
  if (copy.body.length > MAX_LEN[offer.channel]) v.push(`Message is longer than ${MAX_LEN[offer.channel]} characters for ${offer.channel}.`);

  const pcts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
  if (offer.offerType === "promo_code") {
    if (!copy.body.includes(CODE_PLACEHOLDER)) v.push(`Promo message must include ${CODE_PLACEHOLDER} where the code goes.`);
    const wrong = pcts.filter((p) => p !== offer.discountPct);
    if (wrong.length) v.push(`Message mentions ${wrong.map((p) => `${p}%`).join(", ")}, but the offer is ${offer.discountPct}%.`);
  } else {
    if (pcts.length) v.push("Message mentions a percentage, but this offer has no discount.");
    // A loyalty perk may say the perk is free ("on us"); it still may not promise a price cut.
    const dealWords = offer.offerType === "loyalty_perk" ? /\b(discount|promo|coupon|code|% off)\b/i : /\b(discount|promo|coupon|code|% off|free)\b/i;
    if (dealWords.test(text.replace(CODE_PLACEHOLDER, ""))) v.push("Message promises a deal, but this offer has no discount.");
    if (text.includes(CODE_PLACEHOLDER)) v.push("Message has a code placeholder, but this offer has no code.");
  }
  if (offer.channel === "push" && copy.subject) v.push("Push messages have no subject line.");
  if (/\b(saved|held|reserved|holding)\b[^.]{0,30}\b(for you|your seats?)\b|\b(we|we've|we have)\s+(saved|held|reserved)\b/i.test(text)) {
    v.push("Message claims seats are saved or held. They are not.");
  }
  return v;
}

/** Rewrites every mention of one discount percentage to another ("10%" to "12%"). */
export function rewriteDiscount(text: string, from: number, to: number): string {
  return text.replace(new RegExp(`(?<![\\d.])${from}\\s*%`, "g"), `${to}%`);
}
