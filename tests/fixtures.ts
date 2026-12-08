import identities from "../data/fan_identities.sample.json";
import rows from "../data/stale_carts.sample.json";
import type { FanIdentity, RawCartRow } from "../src/engine/model/types";

export const SAMPLE_ROWS = rows as RawCartRow[];
export const SAMPLE_IDENTITIES = identities as FanIdentity[];

/** A valid Seawolves cart row; override any field per test. */
export function row(overrides: Partial<RawCartRow> = {}): RawCartRow {
  return {
    cartId: "C-T1",
    fanId: "F-T1",
    team: "Seawolves",
    source: "Web",
    match: "Home match (in 18 days)",
    seats: "2",
    section: "Upper Deck",
    sectionSoldPct: "41%",
    cartValue: "$80",
    abandoned: "10 hrs ago",
    lifetimeTickets: "5",
    lastPurchase: "30 days ago",
    shopSpend12mo: "$20",
    seasonPass: "No",
    emailOptIn: "Yes",
    pushOptIn: "Yes",
    ...overrides,
  };
}
