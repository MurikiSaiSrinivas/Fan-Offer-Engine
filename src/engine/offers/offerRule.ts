import type { RuleContext } from "../gates/gate";
import type { Candidate, Demand, FanStage, FieldName, OfferType } from "../model/types";

export interface Segment {
  stage: FanStage;
  demand: Demand;
  daysOut: number;
  /** null when the export did not have it. */
  soldPct: number | null;
}

/** What a rule decides. Channel is chosen afterwards, in one place. */
export interface OfferDraft {
  offerType: OfferType;
  discountPct: number | null;
  addOn: string | null;
  drivers: FieldName[];
  reason: string;
  /** Extra trace lines, for example an anti gaming guard that fired. */
  notes?: { ruleId: string; label: string; status: "pass" | "stop" | "not_checkable"; detail: string }[];
}

/**
 * One offer rule. Rules are tried in priority order; the first that applies
 * builds the offer. To add a rule: write one, add it to the registry, add tests.
 */
export interface OfferRule {
  id: string;
  label: string;
  description: string;
  fieldsUsed: FieldName[];
  applies(c: Candidate, seg: Segment, ctx: RuleContext): boolean;
  build(c: Candidate, seg: Segment, ctx: RuleContext): OfferDraft;
}
