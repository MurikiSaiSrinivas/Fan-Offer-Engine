// Marketer actions. Approve re-validates every edit against the hard limits
// and copy checks, rechecks consent, purchase, team status and the frequency
// cap at send time, then mints the single use code and sends. Reject records
// a reason, which is a day one signal for tuning the rules.

import { randomBytes } from "node:crypto";
import type { Delivery } from "../adapters/delivery";
import type { MessageCopy, PromoCode, Proposal, Store, StoreData } from "../store/types";
import { getTeamConfig } from "./config";
import { CODE_PLACEHOLDER, copyViolations } from "./guardrails/copyChecks";
import { offerViolations } from "./guardrails/enforce";
import type { FanProfile, MessagingChannel, OfferDecision } from "./model/types";

export const REJECT_REASONS = [
  "Wrong offer for this fan",
  "Discount too generous",
  "Discount not needed",
  "Message tone is off",
  "Fan already handled another way",
  "Data looks wrong",
  "Other",
] as const;

export interface ApproveEdits {
  offerType?: OfferDecision["offerType"];
  discountPct?: number;
  channel?: MessagingChannel;
  subject?: string | null;
  body?: string;
}

export type ReviewResult = { ok: true; proposal: Proposal } | { ok: false; errors: string[]; proposal?: Proposal };

const DAY_MS = 86_400_000;

function mintCode(prefix: string): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no look-alike characters
  const bytes = randomBytes(8);
  return `${prefix}-${[...bytes].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

/**
 * The offer after marketer edits. A marketer may switch to any offer type;
 * the money and consent laws are enforced afterwards by offerViolations.
 */
export function applyEdits(
  p: Proposal,
  edits: ApproveEdits,
  consent: FanProfile["consent"],
): { final: OfferDecision } | { errors: string[] } {
  const team = getTeamConfig(p.teamId)!;
  const type = edits.offerType ?? p.proposed.offerType;
  const final: OfferDecision = { ...p.proposed, offerType: type };
  if (type !== p.proposed.offerType) final.ruleId = "marketer_edit";

  if (type === "promo_code") {
    final.discountPct = edits.discountPct ?? p.proposed.discountPct ?? team.discounts.autoMaxPct;
  } else {
    if (edits.discountPct !== undefined) return { errors: ["Only a promo code carries a discount."] };
    final.discountPct = null;
  }
  final.addOn =
    type === "merch_addon"
      ? p.proposed.offerType === "merch_addon" ? p.proposed.addOn : team.offers.merchAddOnItem
      : type === "loyalty_perk"
        ? team.offers.loyaltyPerk
        : null;

  if (type === "sales_task") {
    final.channel = "sales_rep";
  } else if (edits.channel) {
    final.channel = edits.channel;
  } else if (final.channel === "sales_rep") {
    // Leaving the sales queue: reach the fan where they started, else any consented channel.
    const preferred = p.fanSource === "app" ? "push" : "email";
    const other = preferred === "push" ? "email" : "push";
    if (consent[preferred] === true) final.channel = preferred;
    else if (consent[other] === true) final.channel = other;
    else return { errors: ["Fan has no consented channel, so this can only stay a salesperson call."] };
  }
  return { final };
}

/** Everything that could have changed since the run: checked right before sending. */
function sendTimeProblems(p: Proposal, offer: OfferDecision, data: StoreData, now: Date): string[] {
  const team = getTeamConfig(p.teamId);
  if (!team) return ["Team config no longer exists."];
  const problems: string[] = [];
  if (p.expiresAt && now.getTime() >= new Date(p.expiresAt).getTime()) {
    problems.push(`Offer expired at ${new Date(p.expiresAt).toLocaleString()}: the match is too close or the cart intent has faded.`);
  }
  if (!team.enabled) problems.push(`Team sends are off: ${team.disabledReason ?? "disabled"}.`);
  const profile = data.profiles[`${p.teamId}|${p.fanId}`];
  if (!profile) problems.push("Fan profile not found.");
  else if (offer.channel !== "sales_rep" && profile.consent[offer.channel] !== true) problems.push(`Fan is no longer opted in to ${offer.channel}.`);
  if (`${p.teamId}|${p.fanId}|${p.matchKey}` in data.purchases) problems.push("Fan already bought tickets for this match.");
  const cap = team.thresholds.frequencyCapDays * DAY_MS;
  const recent = data.contacts.find((c) => c.teamId === p.teamId && c.fanId === p.fanId && c.proposalId !== p.id && now.getTime() - new Date(c.at).getTime() < cap);
  if (recent) problems.push(`Fan was already contacted in the last ${team.thresholds.frequencyCapDays} days (${recent.proposalId}).`);
  return problems;
}

const BUSY = "Someone else is already handling this offer: it is being sent right now.";

export async function approveProposal(
  store: Store,
  delivery: Delivery,
  proposalId: string,
  edits: ApproveEdits,
  now: Date,
  note?: string,
): Promise<ReviewResult> {
  const data = store.read();
  const p = data.proposals.find((x) => x.id === proposalId);
  if (!p) return { ok: false, errors: ["Proposal not found."] };
  if (p.status === "sending") return { ok: false, errors: [BUSY], proposal: p };
  if (p.status !== "pending_review") return { ok: false, errors: [`Proposal is already ${p.status}.`], proposal: p };
  const team = getTeamConfig(p.teamId)!;

  const profile = data.profiles[`${p.teamId}|${p.fanId}`];
  const applied = applyEdits(p, edits, profile?.consent ?? { email: null, push: null });
  if ("errors" in applied) return { ok: false, errors: applied.errors, proposal: p };
  const final = applied.final;
  // Adding a discount the rules did not propose is a money decision: say why.
  if (final.offerType === "promo_code" && p.proposed.offerType !== "promo_code" && !note?.trim()) {
    return { ok: false, errors: ["Add a note explaining why this fan gets a code the rules did not propose."], proposal: p };
  }
  const copy: MessageCopy = {
    subject: edits.subject !== undefined ? edits.subject : final.channel === "push" ? null : p.copy.subject,
    body: edits.body ?? p.copy.body,
    source: p.copy.source,
  };
  if (final.channel === "push") copy.subject = null;
  const edited =
    final.offerType !== p.proposed.offerType ||
    final.discountPct !== p.proposed.discountPct ||
    final.channel !== p.proposed.channel ||
    copy.body !== p.copy.body ||
    copy.subject !== p.copy.subject;

  const errors = [
    ...offerViolations(final, profile?.consent ?? { email: null, push: null }, team, { marketerEdited: edited, cartValueCents: p.cartValueCents }),
    ...copyViolations(copy, final),
  ];
  if (errors.length) return { ok: false, errors, proposal: p };

  const blocked = sendTimeProblems(p, final, data, now);
  const review = { action: "approved" as const, at: now.toISOString(), note, edited };
  if (blocked.length) {
    const updated = store.update((d) => {
      const x = d.proposals.find((y) => y.id === p.id)!;
      if (x.status !== "pending_review") return x; // someone else acted first: never overwrite it
      Object.assign(x, { status: "send_blocked", final, copy, review, blockedReason: blocked.join(" ") });
      return x;
    });
    return updated.status === "send_blocked" && updated.blockedReason === blocked.join(" ")
      ? { ok: false, errors: blocked, proposal: updated }
      : { ok: false, errors: [`Proposal is already ${updated.status}.`], proposal: updated };
  }

  // Claim the proposal before anything slow happens. A second approval arriving
  // while delivery runs finds "sending" and stops, so the fan gets one message.
  const claimed = store.update((d) => {
    const x = d.proposals.find((y) => y.id === p.id)!;
    if (x.status !== "pending_review") return false;
    x.status = "sending";
    return true;
  });
  if (!claimed) return { ok: false, errors: [BUSY], proposal: store.read().proposals.find((y) => y.id === p.id) };

  // The code exists only from this moment: single use, bound to this fan and match.
  let code: PromoCode | null = null;
  if (final.offerType === "promo_code") {
    code = {
      code: mintCode(team.teamId.slice(0, 3).toUpperCase()),
      discountPct: final.discountPct!,
      fanId: p.fanId,
      matchKey: p.matchKey,
      singleUse: true,
      expiresAt: new Date(now.getTime() + team.antiGaming.codeExpiryHours * 3_600_000).toISOString(),
      redeemedAt: null,
    };
  }
  const body = code ? copy.body.replaceAll(CODE_PLACEHOLDER, code.code) : copy.body;
  const msg = {
    proposalId: p.id,
    channel: final.channel,
    to: final.channel === "sales_rep" ? "sales-queue" : `${p.fanId} (${final.channel})`,
    subject: copy.subject,
    body,
    code: code?.code ?? null,
    at: now.toISOString(),
  };

  const result = await delivery.send(msg).catch((e: Error) => ({ ok: false as const, error: e.message }));

  const updated = store.update((d) => {
    const x = d.proposals.find((y) => y.id === p.id)!;
    if (x.status !== "sending") return x; // only the holder of the claim may finish it
    if (!result.ok) {
      Object.assign(x, { status: "send_blocked", final, copy, review, blockedReason: `Delivery failed: ${result.error}` });
      return x;
    }
    Object.assign(x, { status: "sent", final, copy, review, code, sentAt: now.toISOString() });
    d.outbox.push(msg);
    d.contacts.push({ teamId: p.teamId, fanId: p.fanId, proposalId: p.id, channel: final.channel, at: now.toISOString(), discountPct: final.discountPct });
    return x;
  });
  return updated.status === "sent" ? { ok: true, proposal: updated } : { ok: false, errors: [updated.blockedReason ?? `Proposal is ${updated.status}.`], proposal: updated };
}

export function rejectProposal(store: Store, proposalId: string, reason: string, now: Date, note?: string): ReviewResult {
  if (!(REJECT_REASONS as readonly string[]).includes(reason)) return { ok: false, errors: ["Pick a reject reason from the list."] };
  if (reason === "Other" && !note?.trim()) return { ok: false, errors: ["Add a note when the reason is Other."] };
  return store.update((d) => {
    const x = d.proposals.find((y) => y.id === proposalId);
    if (!x) return { ok: false, errors: ["Proposal not found."] };
    if (x.status !== "pending_review") return { ok: false, errors: [`Proposal is already ${x.status}.`], proposal: x };
    x.status = "rejected";
    x.review = { action: "rejected", at: now.toISOString(), rejectReason: reason, note, edited: false };
    return { ok: true, proposal: x };
  });
}

/** Keep an eye on a waiting offer until a follow up date. until null stops watching. */
export function watchProposal(store: Store, proposalId: string, until: string | null, now: Date, note?: string): ReviewResult {
  return store.update((d) => {
    const x = d.proposals.find((y) => y.id === proposalId);
    if (!x) return { ok: false, errors: ["Proposal not found."] };
    if (x.status !== "pending_review") return { ok: false, errors: [`Only offers waiting for review can be watched; this one is ${x.status}.`], proposal: x };
    if (until !== null && Number.isNaN(Date.parse(until))) return { ok: false, errors: ["Pick a follow up date."], proposal: x };
    x.watch = until === null ? null : { at: now.toISOString(), until, note: note?.trim() || undefined };
    return { ok: true, proposal: x };
  });
}

/** After sending: a salesperson follow up, never a second automated message to the fan. */
export function followUpProposal(store: Store, proposalId: string, note: string, now: Date): ReviewResult {
  if (!note.trim()) return { ok: false, errors: ["Say what the salesperson should do."] };
  return store.update((d) => {
    const x = d.proposals.find((y) => y.id === proposalId);
    if (!x) return { ok: false, errors: ["Proposal not found."] };
    if (x.status !== "sent") return { ok: false, errors: ["Only sent offers can get a follow up."], proposal: x };
    x.followUps = [...(x.followUps ?? []), { at: now.toISOString(), note: note.trim() }];
    d.outbox.push({ proposalId: x.id, channel: "sales_rep", to: "sales-queue", subject: null, body: `Follow up with ${x.fanId} (${x.matchLabel}): ${note.trim()}`, code: null, at: now.toISOString() });
    return { ok: true, proposal: x };
  });
}
