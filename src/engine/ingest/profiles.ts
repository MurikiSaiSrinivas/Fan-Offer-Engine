// The fan directory: one profile per fan, which holds consent and history.
// The export repeats profile columns on every cart row, so we build the
// directory from identified rows and treat any disagreement between rows for
// the same fan as a data bug (held, never silently resolved). In production
// this is the fan table, read directly.

import type { DataGap, FanProfile, NormalizedCart } from "../model/types";
import { PROFILE_FIELDS } from "./normalize";

export interface DirectoryEntry {
  profile: FanProfile;
  sourceCartIds: string[];
  gaps: DataGap[];
  conflicts: string[];
}

const keyOf = (teamId: string, fanId: string) => `${teamId}|${fanId}`;

function compare(a: FanProfile, b: FanProfile): string[] {
  const diffs: string[] = [];
  const check = (label: string, x: unknown, y: unknown) => {
    if (x !== y) diffs.push(`${label} (${String(x)} vs ${String(y)})`);
  };
  check("email consent", a.consent.email, b.consent.email);
  check("push consent", a.consent.push, b.consent.push);
  check("season pass", a.seasonPass, b.seasonPass);
  check("lifetime tickets", a.lifetimeTickets, b.lifetimeTickets);
  check("days since last purchase", a.daysSinceLastPurchase, b.daysSinceLastPurchase);
  check("shop spend", a.shopSpend12moCents, b.shopSpend12moCents);
  return diffs;
}

export function buildFanDirectory(carts: NormalizedCart[]): Map<string, DirectoryEntry> {
  const dir = new Map<string, DirectoryEntry>();
  for (const c of carts) {
    if (!c.profile || !c.teamId || c.isGuest) continue;
    const key = keyOf(c.teamId, c.profile.fanId);
    const profileGaps = c.dataGaps.filter((g) => PROFILE_FIELDS.has(g.field));
    const existing = dir.get(key);
    if (!existing) {
      dir.set(key, { profile: c.profile, sourceCartIds: [c.cartId], gaps: profileGaps, conflicts: [] });
      continue;
    }
    const diffs = compare(existing.profile, c.profile);
    existing.sourceCartIds.push(c.cartId);
    if (diffs.length) existing.conflicts.push(`${existing.sourceCartIds[0]} vs ${c.cartId}: ${diffs.join(", ")}`);
  }
  return dir;
}

export function lookupProfile(dir: Map<string, DirectoryEntry>, teamId: string, fanId: string) {
  return dir.get(keyOf(teamId, fanId));
}
