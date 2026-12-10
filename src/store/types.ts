import type { Decision, FanProfile, MessagingChannel, OfferDecision } from "../engine/model/types";

/** "sending" is a short claim held while delivery runs, so two approvals can never both send. */
export type ProposalStatus = "pending_review" | "sending" | "holdout" | "rejected" | "sent" | "send_blocked" | "expired" | "closed";

export interface MessageCopy {
  subject: string | null;
  body: string;
  /** Who wrote it: the template, or the AI writer (phase 7). The card shows this. */
  source: "template" | "ai";
  /** Set when the AI draft was thrown out and the template used instead: why, for the reviewer. */
  fallbackNote?: string;
}

export interface PromoCode {
  code: string;
  discountPct: number;
  fanId: string;
  matchKey: string;
  singleUse: true;
  expiresAt: string;
  redeemedAt: string | null;
}

export interface Proposal {
  id: string;
  idempotencyKey: string;
  runId: string;
  teamId: string;
  fanId: string;
  matchKey: string;
  matchLabel: string;
  /** Where the fan started (App = push first, Web = email first). */
  fanSource: "web" | "app";
  /** Value of the cart the offer is built on, for the per order discount cap. */
  cartValueCents: number | null;
  cartIds: string[];
  createdAt: string;
  /** After this the offer no longer makes sense: match too close, or cart intent faded. */
  expiresAt: string;
  status: ProposalStatus;
  /** What the engine proposed. Never changed after creation. */
  proposed: OfferDecision;
  /** What will actually go out, after marketer edits. */
  final: OfferDecision;
  copy: MessageCopy;
  experimentGroup: "treatment" | "holdout";
  decision: Decision;
  review: null | {
    action: "approved" | "rejected";
    at: string;
    rejectReason?: string;
    note?: string;
    edited: boolean;
  };
  code: PromoCode | null;
  sentAt: string | null;
  blockedReason: string | null;
  /** Marketer is keeping an eye on it: stays on top, rechecked every run. */
  watch?: { at: string; until: string; note?: string } | null;
  /** What the rules would decide today, compared with what was proposed. Refreshed each run while pending. */
  recheck?: { at: string; changes: string[]; suggested?: OfferDecision | null } | null;
  /** Did the fan buy after the message? Measured within the code expiry window. */
  outcome?: { converted: true; at: string; via: "code" | "purchase"; hoursAfterSend: number } | null;
  /** The marketer moved the offer onto another merged cart. fromCartId and before are the rules' original pick. */
  rebase?: { at: string; fromCartId: string; toCartId: string; before: OfferDecision } | null;
  /** Salesperson follow ups after sending. Never a second automated message. */
  followUps?: { at: string; note: string }[];
}

export interface RunRecord {
  id: string;
  at: string;
  status: "completed" | "halted";
  haltReason?: string;
  warnings: string[];
  inputRows: number;
  counts: Record<string, number>;
  decisions: Decision[];
}

export interface ContactRecord {
  teamId: string;
  fanId: string;
  proposalId: string;
  channel: MessagingChannel | "sales_rep";
  at: string;
  discountPct: number | null;
}

export interface OutboxMessage {
  proposalId: string;
  channel: MessagingChannel | "sales_rep";
  to: string;
  subject: string | null;
  body: string;
  code: string | null;
  at: string;
}

export interface StoreData {
  runs: RunRecord[];
  proposals: Proposal[];
  contacts: ContactRecord[];
  outbox: OutboxMessage[];
  /** Latest known profile per team|fan, refreshed every run; read again at send time. */
  profiles: Record<string, FanProfile>;
  /** Purchases reported by ticketing after abandon, key team|fan|match. Empty until an orders feed exists. */
  purchases: Record<string, string>;
  /** Code redemptions, for the repeat converter guard. */
  redemptions: { teamId: string; fanId: string; code: string; at: string }[];
  /** Demo clock: hours added on top of real time, so a static export can age. */
  simulatedHours: number;
  /** Which input dataset the demo is using. */
  dataset: string;
  /** Demo clock origin: day 0, 9 am. Demo time = clockStart + simulatedHours. */
  clockStart: string;
  /** Timeline datasets: what happened each day. */
  dayLog: { day: number; at: string; lines: string[] }[];
}

export const emptyStore = (): StoreData => ({ runs: [], proposals: [], contacts: [], outbox: [], profiles: {}, purchases: {}, redemptions: [], simulatedHours: 0, dataset: "sample", clockStart: new Date().toISOString(), dayLog: [] });

/** Storage boundary. JSON file for the demo; Postgres in production, same shape. */
export interface Store {
  read(): StoreData;
  /** Apply a change atomically. */
  update<T>(fn: (data: StoreData) => T): T;
}
