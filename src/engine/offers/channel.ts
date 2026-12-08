import type { Candidate, Channel, MessagingChannel, OfferType, TraceStep } from "../model/types";

/** Reach the fan where they started (App = push, Web = email) if opted in, otherwise the other channel. */
export function chooseChannel(c: Candidate, offerType: OfferType): { channel: Channel | null; step: TraceStep } {
  const base = { stage: "channel" as const, ruleId: "channel", label: "Pick the channel" };
  if (offerType === "sales_task") {
    return { channel: "sales_rep", step: { ...base, status: "pass", detail: "Internal task for the salesperson, not a fan message.", fieldsUsed: [] } };
  }
  const consent = c.profile.consent;
  const preferred: MessagingChannel = c.primary.source === "app" ? "push" : "email";
  const other: MessagingChannel = preferred === "push" ? "email" : "push";
  const fields: TraceStep["fieldsUsed"] = ["Source", "Email Opt-In", "Push Opt-In"];
  if (consent[preferred] === true) {
    return { channel: preferred, step: { ...base, status: "pass", detail: `${preferred}: the fan started on ${c.primary.source} and opted in.`, fieldsUsed: fields } };
  }
  if (consent[other] === true) {
    return { channel: other, step: { ...base, status: "pass", detail: `${other}: the fan started on ${c.primary.source} but has not opted in to ${preferred}.`, fieldsUsed: fields } };
  }
  return { channel: null, step: { ...base, status: "stop", detail: "No consented channel.", fieldsUsed: fields } };
}
