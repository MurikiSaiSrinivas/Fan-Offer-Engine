import type { TeamConfig } from "../config/schema";
import type { Candidate, FieldName, NonOfferOutcome } from "../model/types";

/** What the engine knows from outside this batch. The store implements it (phase 5). */
export interface History {
  /** An existing proposal with this idempotency key, if any. */
  proposalFor(idempotencyKey: string): { id: string; status: string } | null;
  /** When this fan was last sent an offer, if ever. */
  lastContactAt(teamId: string, fanId: string): Date | null;
  /** Whether the fan bought tickets for this subject after abandoning. null = we have no order data. */
  purchasedSinceAbandon(teamId: string, fanId: string, matchKey: string): boolean | null;
  /** When this fan last received a discount code, if ever. */
  lastDiscountAt(teamId: string, fanId: string): Date | null;
  /** When this fan last redeemed a win back code, if ever. */
  lastCodeRedemptionAt(teamId: string, fanId: string): Date | null;
}

export interface RuleContext {
  team: TeamConfig;
  now: Date;
  history: History;
}

export type GateResult =
  | { status: "pass"; detail: string }
  | { status: "stop"; detail: string }
  | { status: "not_checkable"; detail: string };

/**
 * One eligibility gate. Gates run in registry order; the first one that stops
 * decides the outcome. To add a gate: write one of these, add it to the
 * registry, add tests.
 */
export interface Gate {
  id: string;
  label: string;
  /** What happens to the cart when this gate stops it. */
  outcome: NonOfferOutcome;
  description: string;
  fieldsUsed: FieldName[];
  check(c: Candidate, ctx: RuleContext): GateResult;
}

export const pass = (detail = "Passes."): GateResult => ({ status: "pass", detail });
export const stop = (detail: string): GateResult => ({ status: "stop", detail });
export const notCheckable = (detail: string): GateResult => ({ status: "not_checkable", detail });

/** No outside history: first run, no orders feed. Used in tests and the demo's first run. */
export const emptyHistory: History = {
  proposalFor: () => null,
  lastContactAt: () => null,
  purchasedSinceAbandon: () => null,
  lastDiscountAt: () => null,
  lastCodeRedemptionAt: () => null,
};
