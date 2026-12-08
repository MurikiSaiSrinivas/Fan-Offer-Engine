import { describe, expect, it } from "vitest";
import { getTeamConfig } from "../src/engine/config";
import { decideCandidate } from "../src/engine/decide";
import { emptyHistory, type History } from "../src/engine/gates/gate";
import { offerViolations } from "../src/engine/guardrails/enforce";
import { bandDiscount } from "../src/engine/offers/bands";
import { staleCartTrigger } from "../src/engine/triggers/staleCart";
import { row } from "./fixtures";

const NOW = new Date("2026-12-07T18:00:00Z");
const team = getTeamConfig("seawolves")!;
const decide = (overrides = {}, history: Partial<History> = {}) => {
  const c = staleCartTrigger.detect({ rows: [row(overrides)], identities: [] }).candidates[0]!;
  return decideCandidate(c, { team, now: NOW, history: { ...emptyHistory, ...history } });
};
const FIRST_TIMER = { lifetimeTickets: "0", lastPurchase: "Never" };

describe("discount bands", () => {
  it.each([
    [40, 41, 0], // 30+ days: still time to sell at full price
    [30, 41, 0],
    [29, 41, 5],
    [14, 59, 5],
    [13, 41, 10], // last two weeks: seats most at risk
    [7, 10, 10],
    [6, 10, 0], // final week: never, so fans are not taught to wait
    [30, 60, 0],
    [30, 85, 0],
  ])("%i days out, %i%% sold -> %i%%", (days, sold, pct) => expect(bandDiscount(days, sold, team)).toBe(pct));
});

describe("offer rules", () => {
  it("VIP with a big cart gets a salesperson call", () => {
    expect(decide({ seasonPass: "Yes", cartValue: "$400", sectionSoldPct: "70%" }).offer).toMatchObject({ offerType: "sales_task", channel: "sales_rep" });
  });

  it("VIP with a small cart in a slow section gets the loyalty perk, never a discount", () => {
    expect(decide({ seasonPass: "Yes", cartValue: "$80" }).offer).toMatchObject({ offerType: "loyalty_perk", discountPct: null });
  });

  it("active fan in a slow section gets the loyalty perk, not a discount", () => {
    expect(decide().offer).toMatchObject({ offerType: "loyalty_perk", stage: "active", addOn: "a matchday scarf on us at the gate" });
  });

  it("active fan in a medium section gets a plain reminder", () => {
    expect(decide({ sectionSoldPct: "70%" }).offer).toMatchObject({ offerType: "reminder" });
  });

  it("the $40 per order cap lowers the percentage on big carts", () => {
    const tenPct = { ...FIRST_TIMER, match: "Home match (in 10 days)" };
    expect(decide({ ...tenPct, cartValue: "$600" }).offer?.discountPct).toBe(6);
    expect(decide({ ...tenPct, cartValue: "$400" }).offer?.discountPct).toBe(10);
    expect(decide({ ...tenPct, cartValue: "$1,000" }).offer?.discountPct).toBe(4);
    expect(decide({ ...tenPct, cartValue: "$5,000" }).offer).toMatchObject({ offerType: "reminder" });
  });

  it("lapsed fan in a slow section gets a code", () => {
    expect(decide({ lastPurchase: "200 days ago" }).offer).toMatchObject({ offerType: "promo_code", discountPct: 5, stage: "lapsed" });
  });

  it("the discount grows as the match nears, but never in the final week, and never 30+ days out", () => {
    expect(decide({ ...FIRST_TIMER, match: "Home match (in 40 days)" }).offer).toMatchObject({ offerType: "reminder", reason: expect.stringMatching(/still plenty of time/) });
    expect(decide({ ...FIRST_TIMER, match: "Home match (in 20 days)" }).offer?.discountPct).toBe(5);
    expect(decide({ ...FIRST_TIMER, match: "Home match (in 9 days)" }).offer?.discountPct).toBe(10);
    expect(decide({ ...FIRST_TIMER, match: "Home match (in 5 days)" }).offer).toMatchObject({ offerType: "reminder" });
  });

  it("merch add-on needs known shop spend; not synced means plain reminder", () => {
    expect(decide({ sectionSoldPct: "90%", shopSpend12mo: "$80" }).offer?.offerType).toBe("merch_addon");
    expect(decide({ sectionSoldPct: "90%", shopSpend12mo: "Not synced" }).offer?.offerType).toBe("reminder");
  });

  it("channel follows where the fan started, falling back to the other consented one", () => {
    expect(decide({ source: "App" }).offer?.channel).toBe("push");
    expect(decide({ source: "App", pushOptIn: "No" }).offer?.channel).toBe("email");
  });
});

describe("anti gaming guards", () => {
  const recent = (days: number) => () => new Date(NOW.getTime() - days * 86_400_000);

  it("no second discount within 90 days", () => {
    const d = decide(FIRST_TIMER, { lastDiscountAt: recent(30) });
    expect(d.offer).toMatchObject({ offerType: "reminder", ruleId: "discount_band" });
    expect(d.trace.some((t) => t.ruleId === "discount_cooldown" && t.status === "stop")).toBe(true);
  });

  it("allows a discount again after 90 days", () => {
    expect(decide(FIRST_TIMER, { lastDiscountAt: recent(100) }).offer?.offerType).toBe("promo_code");
  });

  it("no new code for a fan who recently converted on one", () => {
    expect(decide(FIRST_TIMER, { lastCodeRedemptionAt: recent(100) }).offer?.offerType).toBe("reminder");
  });
});

describe("hard limits", () => {
  const c = staleCartTrigger.detect({ rows: [row({ pushOptIn: "No" })], identities: [] }).candidates[0]!;
  const base = { addOn: null, stage: "active" as const, demand: "low" as const, ruleId: "x", drivers: [], reason: "" };

  it("block a discount above 15%", () => {
    expect(offerViolations({ ...base, offerType: "promo_code", discountPct: 25, channel: "email" }, c.profile.consent, null)).toEqual([expect.stringMatching(/15% hard limit/)]);
  });
  it("block an unconsented channel", () => {
    expect(offerViolations({ ...base, offerType: "reminder", discountPct: null, channel: "push" }, c.profile.consent, null)).toEqual([expect.stringMatching(/not opted in/)]);
  });
  it("block a discount on a reminder", () => {
    expect(offerViolations({ ...base, offerType: "reminder", discountPct: 5, channel: "email" }, c.profile.consent, null)).toHaveLength(1);
  });
});

describe("why there is no code comes from the config, not from assumptions", () => {
  const decideWith = (t: typeof team, overrides = {}) => {
    const c = staleCartTrigger.detect({ rows: [row({ ...FIRST_TIMER, ...overrides })], identities: [] }).candidates[0]!;
    return decideCandidate(c, { team: t, now: NOW, history: emptyHistory });
  };

  it("each 'no code' case names its real reason", () => {
    expect(decide({ ...FIRST_TIMER, match: "Home match (in 40 days)" }).offer?.reason).toMatch(/still plenty of time.*codes start 29 days/);
    expect(decide({ ...FIRST_TIMER, match: "Home match (in 5 days)" }).offer?.reason).toMatch(/no codes in the last 7 days/);
  });

  it("a team with no codes in the last 10 days: 8 days out says too close, never 'plenty of time'", () => {
    const strict = {
      ...team,
      thresholds: { ...team.thresholds, minDaysOutForDiscount: 10 },
      discounts: { ...team.discounts, bands: [{ minDaysOut: 10, maxDaysOut: 29, soldFromPct: 0, soldBelowPct: 60, discountPct: 10 }] },
    };
    const d = decideWith(strict, { match: "Home match (in 8 days)" });
    expect(d.offer).toMatchObject({ offerType: "reminder", ruleId: "discount_band" });
    expect(d.offer!.reason).toMatch(/no codes in the last 10 days/);
    expect(d.offer!.reason).not.toMatch(/plenty of time/);
  });

  it("a gap in a team's band table is described as a gap, not as 'too far out'", () => {
    const gappy = {
      ...team,
      discounts: { ...team.discounts, bands: [
        { minDaysOut: 7, maxDaysOut: 10, soldFromPct: 0, soldBelowPct: 60, discountPct: 10 },
        { minDaysOut: 20, maxDaysOut: 29, soldFromPct: 0, soldBelowPct: 60, discountPct: 5 },
      ] },
    };
    expect(decideWith(gappy, { match: "Home match (in 15 days)" }).offer!.reason).toMatch(/no discount band covers 15 days/);
  });
});
