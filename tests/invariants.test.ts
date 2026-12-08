// Invariants on random carts: the laws hold no matter what the data looks like.

import { describe, expect, it } from "vitest";
import { getTeamConfig } from "../src/engine/config";
import { decideCandidate } from "../src/engine/decide";
import { emptyHistory } from "../src/engine/gates/gate";
import type { RawCartRow } from "../src/engine/model/types";
import { staleCartTrigger } from "../src/engine/triggers/staleCart";
import { row } from "./fixtures";

/** Small seeded PRNG so failures are reproducible. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

function randomRows(n: number, seed: number): RawCartRow[] {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  return Array.from({ length: n }, (_, i) => {
    const fan = `F-${Math.floor(r() * 40)}`;
    return row({
      cartId: `R-${i}`,
      fanId: r() < 0.08 ? "Guest (no Fan ID)" : fan,
      team: pick(["Seawolves", "Seawolves", "Seawolves", "League team (onboarding)", "Mystery FC"]),
      source: pick(["Web", "App"]),
      match: pick(["Home match (in 2 days)", "Home match (in 9 days)", "Home match (in 18 days)", "Home match (in 30 days)", "Home match (played 1 day ago)", "Home match (today)", "TBD"]),
      sectionSoldPct: pick([`${Math.floor(r() * 100)}%`, "??"]),
      cartValue: pick([`$${Math.floor(r() * 700)}`, "Unknown"]),
      abandoned: pick([`${Math.floor(r() * 250)} hrs ago`, "1 hr ago", "soon"]),
      // Profile fields come from the fan, so keep them stable per fan most of the time.
      lifetimeTickets: pick(["0", "3", "14", "25", "Unknown"]),
      lastPurchase: pick(["Never", "21 days ago", "200 days ago", "Unknown"]),
      shopSpend12mo: pick(["$0", "$60", "Not synced"]),
      seasonPass: pick(["No", "No", "Yes"]),
      emailOptIn: pick(["Yes", "No", "Unknown"]),
      pushOptIn: pick(["Yes", "No", "Unknown"]),
    });
  });
}

describe("invariants on random carts", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}`, () => {
      const rows = randomRows(300, seed);
      const { candidates, issues } = staleCartTrigger.detect({ rows, identities: [] });
      const decisions = candidates.map((c) => decideCandidate(c, { team: getTeamConfig(c.teamId)!, now: new Date("2026-12-07T18:00:00Z"), history: emptyHistory }));

      // Every input cart lands in exactly one decision or one issue.
      const accounted = [...decisions.flatMap((d) => d.cartIds), ...issues.flatMap((i) => i.cartIds)].sort();
      expect(accounted).toEqual(rows.map((r) => r.cartId).sort());

      // One decision per fan and match.
      const keys = decisions.map((d) => d.candidateKey);
      expect(new Set(keys).size).toBe(keys.length);

      for (const d of decisions) {
        const c = candidates.find((x) => x.idempotencyKey === d.candidateKey)!;
        const o = d.offer;
        if (!o) {
          expect(d.reason).toBeDefined();
          continue;
        }
        // Never above the cap, only whole numbers.
        if (o.discountPct !== null) {
          expect(o.discountPct).toBeLessThanOrEqual(15);
          // Never more than $40 off one order.
          if (c.primary.cartValueCents) expect((c.primary.cartValueCents * o.discountPct) / 100).toBeLessThanOrEqual(4000);
          expect(Number.isInteger(o.discountPct)).toBe(true);
          // Discounts only for first time or lapsed fans, in slow sections, with lead time.
          expect(["first_time_buyer", "lapsed"]).toContain(o.stage);
          expect(c.primary.sectionSoldPct!).toBeLessThan(60);
          expect(c.primary.daysUntilMatch!).toBeGreaterThanOrEqual(7);
        }
        // Never an unconsented channel.
        if (o.channel === "email" || o.channel === "push") expect(c.profile.consent[o.channel]).toBe(true);
        // Disabled teams never get offers.
        expect(getTeamConfig(d.teamId)!.enabled).toBe(true);
        // No offer is built on missing critical data.
        expect(c.dataGaps.some((g) => g.critical)).toBe(false);
      }
    });
  }
});
