// Matches guest checkouts to fan accounts by hashed email, within the same team.
// Raw emails never enter the engine, only hashes.

import type { FanIdentity, NormalizedCart } from "../model/types";

export function matchGuests(carts: NormalizedCart[], identities: FanIdentity[]): NormalizedCart[] {
  const byHash = new Map<string, string[]>();
  for (const id of identities) {
    const key = `${id.teamId}|${id.emailHash}`;
    byHash.set(key, [...(byHash.get(key) ?? []), id.fanId]);
  }
  return carts.map((c) => {
    if (!c.isGuest || !c.guestEmailHash || !c.teamId) return c;
    const matches = byHash.get(`${c.teamId}|${c.guestEmailHash}`) ?? [];
    // Exactly one account must match. Zero or several means we cannot be sure who this is.
    return matches.length === 1 ? { ...c, matchedFanId: matches[0]! } : c;
  });
}

export const effectiveFanId = (c: NormalizedCart): string | null => c.fanId ?? c.matchedFanId;
