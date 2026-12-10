// Deterministic copy. Used when no AI writer is configured, and as the
// fallback whenever AI copy fails its checks. Labeled "template" on the card.
// Warm, in the team's voice, and personal only through facts we hold.

import type { CopyInput, CopyWriter, FanFacts } from "./copyWriter";

import { CODE_PLACEHOLDER as CODE } from "../../engine/guardrails/copyChecks";

/** One sentence that makes the message about this fan, in second person. */
function personalLine(f: FanFacts, club: string, offerType: string): string {
  if (f.stage === "first_time_buyer") return `It would be your first ${club} match, and we'd love to have you in the crowd.`;
  if (f.stage === "lapsed") return `It's been a while since we've seen you, and it would be great to have you back.`;
  if (f.stage === "vip" && f.seasonPass) return `As a season pass holder, you're part of the ${club} family.`;
  if (f.stage === "vip") return `You're one of our most loyal fans, and we notice.`;
  if (f.stage === "active" && (f.lifetimeTickets ?? 0) >= 5) return `Always good to have you back at a ${club} match.`;
  if (offerType === "merch_addon" && f.boughtMerchThisYear) return `Looks like you're already repping the ${club}.`;
  return "";
}

function parts({ team, offer, matchLabel, seats, daysUntilMatch, fan }: CopyInput) {
  const label = matchLabel.replace(/\s*\(.*\)\s*$/, "");
  return {
    club: team.voice.nickname,
    match: label.charAt(0).toLowerCase() + label.slice(1),
    when: daysUntilMatch !== null && daysUntilMatch >= 0 ? ` in ${daysUntilMatch} day${daysUntilMatch === 1 ? "" : "s"}` : "",
    seatText: seats === 1 ? "seat" : seats ? `${seats} seats` : "seats",
    are: seats === 1 ? "is" : "are",
    goes: seats === 1 ? "it goes" : "they go",
    personal: personalLine(fan, team.voice.nickname, offer.offerType),
    app: fan.startedIn === "app" ? " You can pick up right where you left off in the app." : "",
  };
}

const join = (...s: string[]) => s.filter(Boolean).join(" ");

export const templateCopyWriter: CopyWriter = {
  async write(input) {
    const { team, offer, section, fan } = input;
    const { club, match, when, seatText, are, goes, personal, app } = parts(input);
    const email = (subject: string, body: string) => ({
      source: "template" as const,
      subject,
      body: `${team.voice.greeting}\n\n${body}\n\n${team.voice.signOff}`,
    });
    const push = (body: string) => ({ source: "template" as const, subject: null, body });
    const isEmail = offer.channel === "email";
    const hrs = team.antiGaming.codeExpiryHours;
    const first = fan.stage === "first_time_buyer";

    switch (offer.offerType) {
      case "promo_code": {
        const subject = first ? `Your first ${club} match is waiting` : fan.stage === "lapsed" ? `We'd love to see you back` : `${offer.discountPct}% off your ${section} seats`;
        return isEmail
          ? email(subject, join(`Your ${seatText} in ${section} for our ${match}${when} ${are} still in your cart.`, personal, `Here's ${offer.discountPct}% off, just for you: ${CODE}. It works once and is good for ${hrs} hours.${app}`))
          : push(join(first ? `Your first ${club} match?` : "", `${offer.discountPct}% off your ${section} seats for our ${match}, just for you: ${CODE}. Good for ${hrs} hours.`));
      }
      case "merch_addon":
        return isEmail
          ? email(`Your ${section} seats are going fast`, join(`Your ${seatText} in ${section} for our ${match}${when} ${are} still in your cart, and ${section} is nearly sold out.`, personal, `Finish your order and add a ${offer.addOn} to wear on matchday.${app}`))
          : push(`${section} is nearly sold out for our ${match}${when}. Your ${seatText} ${are} still in your cart. Finish up and add a ${offer.addOn} to wear to the match.`);
      case "loyalty_perk":
        return isEmail
          ? email(`A thank you from the ${club}`, join(`Thanks for being a regular.`, personal, `Your ${seatText} in ${section} for our ${match}${when} ${are} still in your cart. Finish your order and enjoy ${offer.addOn}.${app}`))
          : push(`Thanks for being a regular. Finish your ${section} order for our ${match} and enjoy ${offer.addOn}.`);
      case "sales_task":
        return { source: "template", subject: null, body: salesBrief(input, { match, when, seatText }) };
      default: {
        const subject = first ? `Your first ${club} match is still in your cart` : `Still thinking about our ${match}?`;
        return isEmail
          ? email(subject, join(`Your ${seatText} in ${section} for our ${match}${when} ${are} still in your cart.`, personal, `Finish your order whenever you're ready, before ${goes}.${app}`))
          : push(join(`Your ${seatText} in ${section} for our ${match}${when} ${are} still in your cart.`, first ? `Come see your first ${club} match.` : fan.stage === "lapsed" ? `We'd love to see you back.` : `Finish your order before ${goes}.`));
      }
    }
  },
};

/** Internal note for the salesperson: who the fan is and what the call is for. */
function salesBrief({ offer, section, fan }: CopyInput, { match, when, seatText }: { match: string; when: string; seatText: string }): string {
  const who = [
    fan.seasonPass ? "season pass holder" : fan.stage === "vip" ? "VIP" : null,
    fan.lifetimeTickets !== null ? `${fan.lifetimeTickets} tickets bought` : null,
    fan.boughtMerchThisYear ? "bought gear this year" : null,
    fan.startedIn === "app" ? "started in the app" : "started on the website",
  ].filter(Boolean).join(", ");
  const goal =
    offer.ruleId === "plan_upsell"
      ? "Help them finish this order, then talk through a ticket plan: they buy match by match and have no pass."
      : "Help them finish this order and ask if anything got in the way.";
  return `Call about ${seatText} in ${section} for the ${match}${when}. Who: ${who}. Goal: ${goal} Full price only.`;
}
