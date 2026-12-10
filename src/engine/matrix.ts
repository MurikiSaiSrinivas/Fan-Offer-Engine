// Every combination of the inputs that drive an offer, run through the real
// engine. Used by the rules matrix page to judge the rules as a whole.

import { getTeamConfig } from "./config";
import { decideCandidate } from "./decide";
import { emptyHistory } from "./gates/gate";
import type { RawCartRow } from "./model/types";
import { classifyStage } from "./offers/segment";
import { staleCartTrigger } from "./triggers/staleCart";

export const MATRIX_DIMENSIONS = {
  stage: [
    { id: "first", label: "First time buyer", values: { lifetimeTickets: "0", lastPurchase: "Never", seasonPass: "No" } },
    { id: "lapsed", label: "Lapsed (250 days)", values: { lifetimeTickets: "3", lastPurchase: "250 days ago", seasonPass: "No" } },
    { id: "active", label: "Active (8 tickets)", values: { lifetimeTickets: "8", lastPurchase: "30 days ago", seasonPass: "No" } },
    { id: "active_regular", label: "Active (15 tickets, no pass)", values: { lifetimeTickets: "15", lastPurchase: "30 days ago", seasonPass: "No" } },
    { id: "vip_tickets", label: "VIP (25 tickets)", values: { lifetimeTickets: "25", lastPurchase: "20 days ago", seasonPass: "No" } },
    { id: "vip_pass", label: "VIP (season pass)", values: { lifetimeTickets: "40", lastPurchase: "10 days ago", seasonPass: "Yes" } },
    { id: "unknown", label: "History unknown", values: { lifetimeTickets: "Unknown", lastPurchase: "Unknown", seasonPass: "No" } },
  ],
  sold: ["30%", "50%", "70%", "90%", "N/A"],
  days: [30, 16, 10, 5],
  cart: ["$90", "$350", "$600"],
  shop: ["$0", "$80", "Not synced"],
} as const;

export interface MatrixCell {
  stage: string;
  sold: string;
  days: number;
  cart: string;
  shop: string;
  outcome: string;
  offerType: string | null;
  discountPct: number | null;
  label: string;
  reason: string;
}

export function buildMatrix(now = new Date("2026-12-07T17:00:00Z")): MatrixCell[] {
  const D = MATRIX_DIMENSIONS;
  const rows: { row: RawCartRow; key: Omit<MatrixCell, "outcome" | "offerType" | "discountPct" | "label" | "reason"> }[] = [];
  let i = 0;
  for (const st of D.stage)
    for (const sold of D.sold)
      for (const days of D.days)
        for (const cart of D.cart)
          for (const shop of D.shop) {
            i++;
            rows.push({
              key: { stage: st.id, sold, days, cart, shop },
              row: {
                cartId: `M-${i}`,
                fanId: `F-M${i}`,
                team: "Seawolves",
                source: "Web",
                match: `Home match (in ${days} days)`,
                seats: "2",
                section: "Upper Deck",
                sectionSoldPct: sold,
                cartValue: cart,
                abandoned: "10 hrs ago",
                shopSpend12mo: shop,
                emailOptIn: "Yes",
                pushOptIn: "No",
                ...st.values,
              },
            });
          }
  const team = getTeamConfig("seawolves")!;
  const { candidates } = staleCartTrigger.detect({ rows: rows.map((r) => r.row), identities: [], exportedAt: now });
  const byCart = new Map(candidates.map((c) => [c.primary.cartId, c]));
  return rows.map(({ row, key }) => {
    const d = decideCandidate(byCart.get(row.cartId)!, { team, now, history: emptyHistory });
    const o = d.offer;
    const label = !o
      ? d.outcome
      : o.offerType === "promo_code"
        ? `${o.discountPct}% code`
        : o.ruleId === "plan_upsell"
          ? "Plan call"
          : ({ reminder: "Reminder", merch_addon: "Merch", loyalty_perk: "Perk", sales_task: "Call" } as Record<string, string>)[o.offerType] ?? o.offerType;
    return { ...key, outcome: d.outcome, offerType: o?.offerType ?? null, discountPct: o?.discountPct ?? null, label, reason: o?.reason ?? d.reason?.detail ?? "" };
  });
}

/* ---------- Cart value and shop spend as ranges ---------- */

/**
 * The matrix runs one sample value per range, but shows the range: the
 * boundaries are where the rules change their answer, read from the config.
 */
export function matrixRanges(teamId = "seawolves") {
  const team = getTeamConfig(teamId)!;
  const usd = (cents: number) => `$${Math.round(cents / 100)}`;
  const vip = team.thresholds.vipCartValueCents;
  const maxBand = Math.max(...team.discounts.bands.map((b) => b.discountPct));
  // Above this cart value, the top band would pass the per order cap, so codes shrink.
  const capFrom = Math.round((team.discounts.maxDiscountCents * 100) / maxBand);
  const merch = team.thresholds.merchMinShopSpendCents;
  return {
    cart: [
      { value: "$90", cents: 9_000, label: `Under ${usd(vip)}`, hint: "No salesperson calls for VIPs at this size." },
      { value: "$350", cents: 35_000, label: `${usd(vip)} to ${usd(capFrom)}`, hint: "Big enough that VIPs get a salesperson call instead." },
      {
        value: "$600",
        cents: 60_000,
        label: `Over ${usd(capFrom)}`,
        hint: `VIPs get a call, and codes shrink so the saving stays under ${usd(team.discounts.maxDiscountCents)} per order.`,
      },
    ],
    shop: [
      { value: "$0", cents: 0, label: `Under ${usd(merch)}`, hint: "No merch suggestions." },
      { value: "$80", cents: 8_000, label: `${usd(merch)} or more`, hint: "Regulars and VIPs in a nearly sold out section get a merch add on." },
      { value: "Not synced", cents: null, label: "Not synced yet", hint: "Shop data missing, so no merch suggestions." },
    ],
    bounds: { vip, capFrom, merch },
  };
}

/* ---------- Where one cart lands ---------- */

export const MAP_STAGES = [
  { id: "first_time_buyer", label: "First time buyer", values: { lifetimeTickets: "0", lastPurchase: "Never", seasonPass: "No" } },
  { id: "lapsed", label: "Lapsed", values: { lifetimeTickets: "3", lastPurchase: "250 days ago", seasonPass: "No" } },
  { id: "active", label: "Active", values: { lifetimeTickets: "8", lastPurchase: "30 days ago", seasonPass: "No" } },
  { id: "vip", label: "VIP", values: { lifetimeTickets: "30", lastPurchase: "10 days ago", seasonPass: "Yes" } },
  { id: "unknown", label: "History unknown", values: { lifetimeTickets: "Unknown", lastPurchase: "Unknown", seasonPass: "No" } },
] as const;
export const MAP_SOLD = [
  { id: "lt40", label: "Under 40%", sample: "30%" },
  { id: "40to60", label: "40 to 60%", sample: "50%" },
  { id: "60to85", label: "60 to 85%", sample: "70%" },
  { id: "85plus", label: "85% and up", sample: "90%" },
  { id: "missing", label: "Missing", sample: "N/A" },
] as const;
export const MAP_DAYS = [
  { id: "30plus", label: "30+ days", sample: 40 },
  { id: "14to29", label: "14 to 29", sample: 20 },
  { id: "7to13", label: "7 to 13", sample: 10 },
  { id: "lt7", label: "Under 7", sample: 4 },
] as const;

export const shortLabel = (o: { offerType: string; discountPct: number | null; ruleId?: string } | undefined, outcome: string): string =>
  !o
    ? ({ hold: "Held", skip: "Skipped", defer: "Deferred" } as Record<string, string>)[outcome] ?? outcome
    : o.ruleId === "plan_upsell"
      ? "Plan"
      : o.offerType === "promo_code"
      ? `${o.discountPct}%`
      : ({ reminder: "Remind", merch_addon: "Merch", loyalty_perk: "Perk", sales_task: "Call" } as Record<string, string>)[o.offerType] ?? o.offerType;

export interface CellMap {
  cells: { stage: string; sold: string; days: string; label: string; offerType: string | null }[];
  at: { stage: string; sold: string; days: string };
}

/**
 * The rules grid for one cart: same cart value, shop spend and channel, with
 * fan history, section speed and timing varied. `at` is where the real cart sits.
 */
export function cellMap(base: RawCartRow, now = new Date("2026-12-07T17:00:00Z")): CellMap {
  const team = getTeamConfig("seawolves")!;
  const common = { ...base, team: "Seawolves", abandoned: "10 hrs ago", emailOptIn: "Yes", fanId: "F-MAP" };
  // Where the real cart sits; its own stage row uses its real history, so the lit cell matches the real offer.
  const real = staleCartTrigger.detect({ rows: [{ ...common, cartId: "MAP-REAL", fanId: "F-MAPREAL", guestEmailHash: undefined }], identities: [], exportedAt: now }).candidates[0];
  const realStage = real ? classifyStage(real, team) : "unknown";
  const own = { lifetimeTickets: base.lifetimeTickets, lastPurchase: base.lastPurchase, seasonPass: base.seasonPass };
  const variants: { row: RawCartRow; stage: string; sold: string; days: string }[] = [];
  let i = 0;
  for (const st of MAP_STAGES)
    for (const so of MAP_SOLD)
      for (const da of MAP_DAYS) {
        i++;
        variants.push({
          stage: st.id,
          sold: so.id,
          days: da.id,
          row: { ...common, ...(st.id === realStage ? own : st.values), cartId: `MAP-${i}`, fanId: `F-MAP${i}`, sectionSoldPct: so.sample, match: `Home match (in ${da.sample} days)`, guestEmailHash: undefined },
        });
      }
  const { candidates } = staleCartTrigger.detect({ rows: variants.map((v) => v.row), identities: [], exportedAt: now });
  const byCart = new Map(candidates.map((c) => [c.primary.cartId, c]));
  const cells = variants.map((v) => {
    const c = byCart.get(v.row.cartId);
    if (!c) return { stage: v.stage, sold: v.sold, days: v.days, label: "Held", offerType: null };
    const d = decideCandidate(c, { team, now, history: emptyHistory });
    return { stage: v.stage, sold: v.sold, days: v.days, label: shortLabel(d.offer, d.outcome), offerType: d.offer?.offerType ?? null };
  });

  const sold = real?.primary.sectionSoldPct ?? null;
  const days = real?.primary.daysUntilMatch ?? null;
  return {
    cells,
    at: {
      stage: realStage,
      sold: sold === null ? "missing" : sold < 40 ? "lt40" : sold < 60 ? "40to60" : sold < 85 ? "60to85" : "85plus",
      days: days === null || days < 7 ? "lt7" : days < 14 ? "7to13" : days < 30 ? "14to29" : "30plus",
    },
  };
}
