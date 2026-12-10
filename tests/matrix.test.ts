import { describe, expect, it } from "vitest";
import { buildMatrix, matrixRanges } from "../src/engine/matrix";

describe("rules matrix", () => {
  const cells = buildMatrix();
  const at = (stage: string, sold: string, days: number, cart = "$90", shop = "$80") => cells.find((c) => c.stage === stage && c.sold === sold && c.days === days && c.cart === cart && c.shop === shop)!;

  it("covers all 1260 combinations", () => expect(cells).toHaveLength(1260));
  it("discounts only ever go to first time or lapsed fans in slow sections, 7+ days out", () => {
    for (const c of cells.filter((x) => x.offerType === "promo_code")) {
      expect(["first", "lapsed"]).toContain(c.stage);
      expect(["30%", "50%"]).toContain(c.sold);
      expect(c.days).toBeGreaterThanOrEqual(7);
      expect(c.days).toBeLessThan(30); // a month out there is still time to sell at full price
    }
  });
  it("spot checks", () => {
    expect(at("first", "30%", 30).label).toBe("Reminder");
    expect(at("first", "30%", 16).label).toBe("5% code");
    expect(at("first", "30%", 10).label).toBe("10% code");
    expect(at("first", "30%", 10, "$600").label).toBe("6% code");
    expect(at("active", "30%", 30).label).toBe("Perk");
    expect(at("active", "90%", 30).label).toBe("Merch");
    expect(at("active", "90%", 30, "$90", "$0").label).toBe("Reminder");
    expect(at("vip_pass", "90%", 30, "$350").label).toBe("Call");
    expect(at("unknown", "30%", 30).label).toBe("Reminder");
    expect(at("first", "N/A", 30).label).toBe("Reminder");
    expect(at("active_regular", "30%", 30).label).toBe("Plan call");
    expect(at("active_regular", "90%", 16).label).toBe("Plan call"); // any section, a week or more out
    expect(at("active_regular", "90%", 5).label).toBe("Merch"); // too close for a sales conversation
    expect(at("active_regular", "30%", 30, "$90", "Not synced").label).toBe("Plan call");
  });
  it("a plan pitch never carries a discount and never goes to a VIP", () => {
    for (const c of cells.filter((x) => x.label === "Plan call")) {
      expect(c.stage).toBe("active_regular");
      expect(c.discountPct).toBeNull();
    }
  });
  it("each sample value sits inside the range it is shown as, and the ranges come from config", () => {
    const r = matrixRanges();
    expect(r.cart.map((x) => x.label)).toEqual(["Under $300", "$300 to $400", "Over $400"]);
    expect(r.shop.map((x) => x.label)).toEqual(["Under $50", "$50 or more", "Not synced yet"]);
    const [low, mid, high] = r.cart;
    expect(low!.cents).toBeLessThan(r.bounds.vip);
    expect(mid!.cents).toBeGreaterThanOrEqual(r.bounds.vip);
    expect(mid!.cents).toBeLessThanOrEqual(r.bounds.capFrom);
    expect(high!.cents).toBeGreaterThan(r.bounds.capFrom);
    expect(r.shop[0]!.cents!).toBeLessThan(r.bounds.merch);
    expect(r.shop[1]!.cents!).toBeGreaterThanOrEqual(r.bounds.merch);
    // The samples are the values the matrix actually runs.
    expect(r.cart.map((x) => x.value)).toEqual([...buildMatrix().reduce((s, c) => s.add(c.cart), new Set<string>())]);
  });
});
