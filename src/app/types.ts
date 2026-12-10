import type { Decision, RawCartRow } from "@/engine/model/types";
import type { OutboxMessage, Proposal, RunRecord } from "@/store/types";

export interface Team {
  teamId: string;
  displayName: string;
  enabled: boolean;
  theme: { primary: string; accent: string };
  autoMaxPct: number;
  codeExpiryHours: number;
  maxDiscountCents: number;
  stageRules: { stage: string; rule: string }[];
}

export interface AppState {
  teams: Team[];
  rejectReasons: string[];
  maxDiscountPct: number;
  latestRun: RunRecord | null;
  proposals: Proposal[];
  outbox: OutboxMessage[];
  rawRows: RawCartRow[];
  simulatedHours: number;
  aiCopy: boolean;
  dataset: string;
  datasets: { id: string; label: string }[];
  day: number;
  totalDays: number;
  story: string[];
  dayLog: { day: number; at: string; lines: string[] }[];
  now: string;
}

export type Tab = "review" | "waiting" | "nooffer" | "reviewed" | "all";

/** One row in the list, whatever tab it is on. Rows are carts: offers show the cart they are built on. */
export type Item =
  | { kind: "offer"; id: string; p: Proposal }
  | { kind: "decision"; id: string; d: Decision }
  | { kind: "reviewed"; id: string; p: Proposal }
  | { kind: "cart"; id: string; row: RawCartRow | undefined; cartId: string; d: Decision; p?: Proposal; where: string; otherTeam: string | null };
