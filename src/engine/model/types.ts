// The single place where engine data shapes live.
// Adding a new data field starts here (and in the normalizer), then any rule
// can reference it by name in its `fieldsUsed`.

export type TeamId = string;
export type MessagingChannel = "email" | "push";
export type Channel = MessagingChannel | "sales_rep";
export type TriggerId = "stale_cart"; // next: "season_pass_not_renewed" | "shop_only_fan"

/** Human readable names of the input columns. Rules declare which ones they read. */
export type FieldName =
  | "Fan ID"
  | "Team"
  | "Source"
  | "Match"
  | "Seats"
  | "Section"
  | "Section Sold %"
  | "Cart Value"
  | "Abandoned"
  | "Lifetime Tickets"
  | "Last Purchase"
  | "Shop Spend (12 mo)"
  | "Season Pass"
  | "Email Opt-In"
  | "Push Opt-In";

/** A stale cart row exactly as exported by ticketing: every value is a string. */
export interface RawCartRow {
  cartId: string;
  fanId: string;
  team: string;
  source: string;
  match: string;
  seats: string;
  section: string;
  sectionSoldPct: string;
  cartValue: string;
  abandoned: string;
  lifetimeTickets: string;
  lastPurchase: string;
  shopSpend12mo: string;
  seasonPass: string;
  emailOptIn: string;
  pushOptIn: string;
  /** Hashed checkout email, present on guest checkouts so identity can be matched. */
  guestEmailHash?: string;
  /** Test datasets only: what this row tests and the expected outcome. Ignored by the engine. */
  scenario?: string;
}

export interface FanIdentity {
  fanId: string;
  teamId: TeamId;
  emailHash: string;
}

/** Account level facts about a fan. Consent lives here, never on a cart. */
export interface FanProfile {
  fanId: string;
  lifetimeTickets: number | null;
  /** null when never purchased or unknown; see neverPurchased. */
  daysSinceLastPurchase: number | null;
  neverPurchased: boolean;
  shopSpend12moCents: number | null;
  seasonPass: boolean;
  consent: { email: boolean | null; push: boolean | null };
}

/** A cart after cleanup. Unparseable values are null and listed in dataGaps. */
export interface NormalizedCart {
  cartId: string;
  teamId: TeamId | null;
  fanId: string | null;
  isGuest: boolean;
  guestEmailHash: string | null;
  /** Set when a guest cart was matched to an account. */
  matchedFanId: string | null;
  source: "web" | "app";
  matchKey: string;
  matchLabel: string;
  daysUntilMatch: number | null;
  seats: number | null;
  section: string;
  sectionSoldPct: number | null;
  cartValueCents: number | null;
  abandonedHoursAgo: number | null;
  profile: FanProfile | null;
  raw: RawCartRow;
  dataGaps: DataGap[];
}

export interface DataGap {
  field: FieldName;
  raw: string;
  /** critical gaps block a decision (HOLD); others only disable the signal. */
  critical: boolean;
}

/** One fan, one subject (a match, for stale carts). Everything after the trigger works on this. */
export interface Candidate {
  trigger: TriggerId;
  teamId: TeamId;
  fanId: string;
  /** team:trigger:fan:subject. One proposal per key, ever. */
  idempotencyKey: string;
  /** The cart the offer is built on (slowest section, then higher value, then most recent). */
  primary: NormalizedCart;
  /** Why the primary cart was picked over the others (only when carts were merged). */
  primaryWhy?: string;
  /** Every cart merged into this candidate, primary included. */
  carts: NormalizedCart[];
  profile: FanProfile;
  /** Hours since the fan's most recent activity on this subject. */
  hoursSinceLatestActivity: number;
  notes: string[];
  dataGaps: DataGap[];
}

/** A cart (or group of carts) that cannot become a candidate, decided during ingest. */
export interface IngestIssue {
  teamId: TeamId | null;
  fanId: string | null;
  cartIds: string[];
  outcome: "hold" | "skip";
  ruleId: string;
  detail: string;
}

export type FanStage = "first_time_buyer" | "active" | "lapsed" | "vip" | "unknown";
export type Demand = "high" | "medium" | "low" | "unknown";

export type OfferType = "promo_code" | "reminder" | "merch_addon" | "loyalty_perk" | "sales_task";
export const OFFER_TYPES: OfferType[] = ["promo_code", "reminder", "merch_addon", "loyalty_perk", "sales_task"];

export interface OfferDecision {
  offerType: OfferType;
  discountPct: number | null;
  addOn: string | null;
  channel: Channel;
  stage: FanStage;
  demand: Demand;
  /** The rule that produced this offer. */
  ruleId: string;
  /** Why the fan has this stage, in plain words with their numbers. */
  stageWhy?: string;
  /** Fields that drove the offer; powers the card's facts line. */
  drivers: FieldName[];
  reason: string;
}

export type NonOfferOutcome = "hold" | "skip" | "defer";
export type FinalOutcome = "offer" | NonOfferOutcome;

/** One step of the route a candidate took. The UI renders these as the route trail. */
export interface TraceStep {
  stage: "prepare" | "gate" | "offer" | "guard" | "channel" | "copy";
  ruleId: string;
  label: string;
  status: "pass" | "stop" | "not_checkable" | "chosen" | "skipped";
  detail: string;
  fieldsUsed: FieldName[];
}

export interface Decision {
  candidateKey: string;
  teamId: TeamId;
  fanId: string | null;
  cartIds: string[];
  /** The cart the offer is built on. */
  primaryCartId: string;
  /** Why that cart, when several were merged. */
  primaryWhy?: string;
  outcome: FinalOutcome;
  /** Present when outcome is hold, skip, or defer. */
  reason?: { ruleId: string; detail: string };
  offer?: OfferDecision;
  /** For a deferred cart: what the rules would offer once it passes. */
  preview?: OfferDecision;
  trace: TraceStep[];
  /** The ruleset version that produced this decision, for later audits. */
  rulesetVersion: string;
}
