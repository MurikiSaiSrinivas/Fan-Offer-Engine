import type { FieldName, RawCartRow } from "./types";

/** Display name of each input column, mapped to its key in the raw row. */
export const FIELD_KEYS: Record<FieldName, keyof RawCartRow> = {
  "Fan ID": "fanId",
  Team: "team",
  Source: "source",
  Match: "match",
  Seats: "seats",
  Section: "section",
  "Section Sold %": "sectionSoldPct",
  "Cart Value": "cartValue",
  Abandoned: "abandoned",
  "Lifetime Tickets": "lifetimeTickets",
  "Last Purchase": "lastPurchase",
  "Shop Spend (12 mo)": "shopSpend12mo",
  "Season Pass": "seasonPass",
  "Email Opt-In": "emailOptIn",
  "Push Opt-In": "pushOptIn",
};

export const FIELD_ORDER = Object.keys(FIELD_KEYS) as FieldName[];
