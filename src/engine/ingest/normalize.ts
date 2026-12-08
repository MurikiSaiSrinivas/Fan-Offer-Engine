// Raw export strings to typed values. A value that cannot be parsed becomes an
// explicit DataGap, never a silent zero: "$0 shop spend" and "shop spend not
// synced" lead to different offers.

import type { DataGap, FanProfile, FieldName, NormalizedCart, RawCartRow } from "../model/types";

const UNKNOWN = new Set(["unknown", "not synced", "n/a", "-", ""]);
export const isUnknown = (v: string | undefined) => v === undefined || UNKNOWN.has(v.trim().toLowerCase());

export function parsePct(v: string): number | null {
  const m = v.trim().match(/^(\d+(?:\.\d+)?)\s*%$/);
  return m ? Number(m[1]) : null;
}

export function parseMoneyCents(v: string): number | null {
  if (isUnknown(v)) return null;
  const m = v.trim().replace(/,/g, "").match(/^\$?(\d+(?:\.\d{1,2})?)$/);
  return m ? Math.round(Number(m[1]) * 100) : null;
}

export function parseHoursAgo(v: string): number | null {
  const t = v.trim().toLowerCase();
  const h = t.match(/^(\d+(?:\.\d+)?)\s*(?:hr|hrs|hour|hours)\s+ago$/);
  if (h) return Number(h[1]);
  const m = t.match(/^(\d+)\s*(?:min|mins|minute|minutes)\s+ago$/);
  if (m) return Number(m[1]) / 60;
  const d = t.match(/^(\d+)\s*days?\s+ago$/);
  return d ? Number(d[1]) * 24 : null;
}

/** "21 days ago" -> 21, "Never" -> never purchased, "Unknown" -> unknown. */
export function parseLastPurchase(v: string): { days: number | null; never: boolean; unknown: boolean } {
  const t = v.trim().toLowerCase();
  if (t === "never") return { days: null, never: true, unknown: false };
  const m = t.match(/^(\d+)\s*days?\s+ago$/);
  if (m) return { days: Number(m[1]), never: false, unknown: false };
  return { days: null, never: false, unknown: true };
}

/** "Next home match (in 4 days)" -> 4, "Home match (played 2 days ago)" -> -2, "today" -> 0. */
export function parseDaysUntilMatch(v: string): number | null {
  const ahead = v.match(/in\s+(\d+)\s+days?/i);
  if (ahead) return Number(ahead[1]);
  if (/\(today\)|tonight/i.test(v)) return 0;
  if (/\(tomorrow\)/i.test(v)) return 1;
  const past = v.match(/played\s+(\d+)\s+days?\s+ago/i);
  if (past) return -Number(past[1]);
  return null;
}

export function parseYesNo(v: string): boolean | null {
  const t = v.trim().toLowerCase();
  if (t === "yes" || t === "y" || t === "true") return true;
  if (t === "no" || t === "n" || t === "false") return false;
  return null;
}

/**
 * Fields whose absence blocks any decision (the candidate is held): without
 * them we cannot tell whether a message is even allowed (match may be over,
 * cart may be minutes or weeks old). Every other missing field only limits
 * the offer: the signal it feeds cannot earn a discount or perk, so the
 * engine falls back to the safest offer that does not need it.
 */
const CRITICAL: ReadonlySet<FieldName> = new Set<FieldName>(["Team", "Match", "Abandoned"]);

/** Fields that describe the fan account rather than this cart. */
export const PROFILE_FIELDS: ReadonlySet<FieldName> = new Set<FieldName>([
  "Lifetime Tickets",
  "Last Purchase",
  "Shop Spend (12 mo)",
  "Season Pass",
  "Email Opt-In",
  "Push Opt-In",
]);

const GUEST = /^guest/i;

/**
 * A match id that stays the same from one daily export to the next: the team
 * plus the calendar date (export time + days until the match). Production uses
 * the ticketing event id. Without an export time we fall back to the day offset.
 */
export function matchKeyFor(teamId: string | null, daysUntilMatch: number | null, exportedAt?: Date): string {
  const team = teamId ?? "unknown";
  if (daysUntilMatch === null) return `${team}:match:unknown`;
  if (!exportedAt) return `${team}:match:d${daysUntilMatch}`;
  return `${team}:match:${new Date(exportedAt.getTime() + daysUntilMatch * 86_400_000).toISOString().slice(0, 10)}`;
}

export function normalizeCart(row: RawCartRow, teamIdForLabel: (label: string) => string | null, exportedAt?: Date): NormalizedCart {
  const gaps: DataGap[] = [];
  const gap = (field: FieldName, raw: string) => gaps.push({ field, raw, critical: CRITICAL.has(field) });

  const teamId = teamIdForLabel(row.team);
  if (!teamId) gap("Team", row.team);

  const isGuest = GUEST.test(row.fanId.trim()) || isUnknown(row.fanId);
  const fanId = isGuest ? null : row.fanId.trim();

  const daysUntilMatch = parseDaysUntilMatch(row.match);
  if (daysUntilMatch === null) gap("Match", row.match);
  const sectionSoldPct = parsePct(row.sectionSoldPct);
  if (sectionSoldPct === null) gap("Section Sold %", row.sectionSoldPct);
  const cartValueCents = parseMoneyCents(row.cartValue);
  if (cartValueCents === null) gap("Cart Value", row.cartValue);
  const abandonedHoursAgo = parseHoursAgo(row.abandoned);
  if (abandonedHoursAgo === null) gap("Abandoned", row.abandoned);
  const seatsNum = Number(row.seats);
  const seats = Number.isInteger(seatsNum) && seatsNum > 0 ? seatsNum : null;
  if (seats === null) gap("Seats", row.seats);

  let profile: FanProfile | null = null;
  if (fanId) {
    const lifeNum = isUnknown(row.lifetimeTickets) ? NaN : Number(row.lifetimeTickets);
    const lifetimeTickets = Number.isInteger(lifeNum) && lifeNum >= 0 ? lifeNum : null;
    if (lifetimeTickets === null) gap("Lifetime Tickets", row.lifetimeTickets);
    const last = parseLastPurchase(row.lastPurchase);
    if (last.unknown) gap("Last Purchase", row.lastPurchase);
    const shop = parseMoneyCents(row.shopSpend12mo);
    if (shop === null) gap("Shop Spend (12 mo)", row.shopSpend12mo);
    const pass = parseYesNo(row.seasonPass);
    if (pass === null) gap("Season Pass", row.seasonPass);
    const email = parseYesNo(row.emailOptIn);
    if (email === null) gap("Email Opt-In", row.emailOptIn);
    const push = parseYesNo(row.pushOptIn);
    if (push === null) gap("Push Opt-In", row.pushOptIn);
    profile = {
      fanId,
      lifetimeTickets,
      daysSinceLastPurchase: last.days,
      neverPurchased: last.never,
      shopSpend12moCents: shop,
      seasonPass: pass === true,
      consent: { email, push },
    };
  }

  return {
    cartId: row.cartId,
    teamId,
    fanId,
    isGuest,
    guestEmailHash: row.guestEmailHash ?? null,
    matchedFanId: null,
    source: row.source.trim().toLowerCase() === "app" ? "app" : "web",
    matchKey: matchKeyFor(teamId, daysUntilMatch, exportedAt),
    matchLabel: row.match,
    daysUntilMatch,
    seats,
    section: row.section.trim(),
    sectionSoldPct,
    cartValueCents,
    abandonedHoursAgo,
    profile,
    raw: row,
    dataGaps: gaps,
  };
}
