// Turns one candidate into one decision: gates, then offer rule, channel, and
// hard limit checks. Pure: same candidate, context and clock, same decision.

import type { RuleContext } from "./gates/gate";
import { runGates } from "./gates/registry";
import { offerViolations } from "./guardrails/enforce";
import type { Candidate, Decision, OfferDecision, TraceStep } from "./model/types";
import { chooseChannel } from "./offers/channel";
import { pickOffer } from "./offers/registry";
import { explainStage } from "./offers/segment";

function buildOffer(c: Candidate, ctx: RuleContext): { offer: OfferDecision | null; trace: TraceStep[]; problem?: string } {
  const { rule, draft, segment, trace } = pickOffer(c, ctx);
  const { channel, step } = chooseChannel(c, draft.offerType);
  trace.push(step);
  if (!channel) return { offer: null, trace, problem: "No consented channel." };
  const offer: OfferDecision = {
    offerType: draft.offerType,
    discountPct: draft.discountPct,
    addOn: draft.addOn,
    channel,
    stage: segment.stage,
    stageWhy: explainStage(c.profile, ctx.team),
    demand: segment.demand,
    ruleId: rule.id,
    drivers: draft.drivers,
    reason: draft.reason,
  };
  const violations = offerViolations(offer, c.profile.consent, ctx.team, { cartValueCents: c.primary.cartValueCents });
  trace.push({
    stage: "guard",
    ruleId: "hard_limits",
    label: "Hard limits",
    status: violations.length ? "stop" : "pass",
    detail: violations.length ? violations.join(" ") : "Within the discount cap, channel consented, one offer per fan and match.",
    fieldsUsed: [],
  });
  return violations.length ? { offer: null, trace, problem: violations.join(" ") } : { offer, trace };
}

export function decideCandidate(c: Candidate, ctx: RuleContext): Decision {
  const base = {
    candidateKey: c.idempotencyKey,
    teamId: c.teamId,
    fanId: c.fanId,
    cartIds: c.carts.map((x) => x.cartId),
    primaryCartId: c.primary.cartId,
    ...(c.primaryWhy ? { primaryWhy: c.primaryWhy } : {}),
    rulesetVersion: ctx.team.rulesetVersion,
  };
  const prepare: TraceStep[] = c.notes.map((n) => ({ stage: "prepare", ruleId: "merge", label: "Prepare", status: "pass", detail: n, fieldsUsed: [] }));
  const gates = runGates(c, ctx);
  const trace = [...prepare, ...gates.trace];

  if (gates.stoppedBy) {
    const { gate, outcome, detail } = gates.stoppedBy;
    const decision: Decision = { ...base, outcome, reason: { ruleId: gate.id, detail }, trace };
    if (outcome === "defer") {
      // Show the marketer what this cart becomes once it is old enough.
      const preview = buildOffer(c, ctx);
      if (preview.offer) decision.preview = preview.offer;
    }
    return decision;
  }

  const built = buildOffer(c, ctx);
  trace.push(...built.trace);
  if (!built.offer) {
    return { ...base, outcome: "hold", reason: { ruleId: "hard_limits", detail: built.problem ?? "Offer failed the hard limits." }, trace };
  }
  return { ...base, outcome: "offer", offer: built.offer, trace };
}
