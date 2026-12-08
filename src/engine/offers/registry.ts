// Offer rules in priority order; the first that applies wins. Keep the
// catch-all reminder last.

import type { RuleContext } from "../gates/gate";
import type { Candidate, TraceStep } from "../model/types";
import type { OfferDraft, OfferRule, Segment } from "./offerRule";
import { discountBand, fastSection, loyaltyPerk, planUpsell, reminder, vipCall } from "./rules";
import { classifyDemand, classifyStage } from "./segment";

export const OFFER_RULES: readonly OfferRule[] = [vipCall, planUpsell, fastSection, discountBand, loyaltyPerk, reminder];

/** What each missing signal rules out. The offer falls back to whatever does not need it. */
export function limitsFromGaps(c: Candidate): string[] {
  const out: string[] = [];
  const missing = new Set(c.dataGaps.map((g) => g.field));
  if (missing.has("Section Sold %")) out.push("Section sold % is missing: no discount and no fast section perk.");
  if (missing.has("Lifetime Tickets") && !c.profile.seasonPass && !c.profile.neverPurchased) out.push("Lifetime tickets missing: fan stage unknown, so no discount, no VIP call and no plan pitch.");
  if (missing.has("Last Purchase")) out.push("Last purchase missing: cannot count as lapsed.");
  if (missing.has("Shop Spend (12 mo)")) out.push("Shop spend missing: no merch add-on.");
  if (missing.has("Cart Value")) out.push("Cart value missing: no VIP call and no code, because the per order cap cannot be checked.");
  return out;
}

export function segmentOf(c: Candidate, ctx: RuleContext): Segment {
  const soldPct = c.primary.sectionSoldPct;
  return {
    stage: classifyStage(c, ctx.team),
    demand: classifyDemand(soldPct, ctx.team),
    daysOut: c.primary.daysUntilMatch!,
    soldPct,
  };
}

export function pickOffer(
  c: Candidate,
  ctx: RuleContext,
  rules: readonly OfferRule[] = OFFER_RULES,
): { rule: OfferRule; draft: OfferDraft; segment: Segment; trace: TraceStep[] } {
  const segment = segmentOf(c, ctx);
  const trace: TraceStep[] = [
    {
      stage: "offer",
      ruleId: "segment",
      label: "Classify fan and demand",
      status: "pass",
      detail: `Fan stage: ${segment.stage}. Demand: ${segment.demand} (${segment.soldPct === null ? "sold % unknown" : `${segment.soldPct}% sold`}, ${segment.daysOut} days out).`,
      fieldsUsed: ["Lifetime Tickets", "Last Purchase", "Season Pass", "Section Sold %"],
    },
  ];
  const limits = limitsFromGaps(c);
  if (limits.length) {
    trace.push({ stage: "offer", ruleId: "missing_data", label: "Limited by missing data", status: "not_checkable", detail: limits.join(" "), fieldsUsed: c.dataGaps.map((g) => g.field) });
  }
  let chosen: { rule: OfferRule; draft: OfferDraft } | null = null;
  for (const rule of rules) {
    const base = { stage: "offer" as const, ruleId: rule.id, label: rule.label };
    if (chosen) {
      trace.push({ ...base, status: "skipped", detail: "Not evaluated.", fieldsUsed: [] });
      continue;
    }
    if (!rule.applies(c, segment, ctx)) {
      trace.push({ ...base, status: "pass", detail: "Does not apply.", fieldsUsed: rule.fieldsUsed });
      continue;
    }
    const draft = rule.build(c, segment, ctx);
    chosen = { rule, draft };
    trace.push({ ...base, status: "chosen", detail: draft.reason, fieldsUsed: rule.fieldsUsed });
    for (const n of draft.notes ?? []) trace.push({ stage: "guard", fieldsUsed: [], ...n });
  }
  if (!chosen) throw new Error("No offer rule applied; the registry must end with a catch-all rule.");
  return { ...chosen, segment, trace };
}
