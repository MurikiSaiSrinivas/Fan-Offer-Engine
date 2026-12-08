import { describe, expect, it } from "vitest";
import { getTeamConfig } from "../src/engine/config";
import type { RawCartRow } from "../src/engine/model/types";
import { explainStage, stageLadder } from "../src/engine/offers/segment";
import { rebaseProposal } from "../src/engine/rebase";
import { runEngine } from "../src/engine/run";
import { memoryStore } from "../src/store/jsonStore";
import { emptyStore } from "../src/store/types";

const team = getTeamConfig("seawolves")!;
const profile = { fanId: "F", lifetimeTickets: 3, daysSinceLastPurchase: 250, neverPurchased: false, shopSpend12moCents: 0, seasonPass: false, consent: { email: true, push: false } };

describe("why a fan has their stage", () => {
  it("uses the fan's own numbers and the threshold", () => {
    expect(explainStage(profile, team)).toBe("Lapsed because they have 3 tickets bought, last one 250 days ago. Over 180 days without a purchase counts as lapsed.");
    expect(explainStage({ ...profile, seasonPass: true }, team)).toMatch(/season pass/);
    expect(explainStage({ ...profile, lifetimeTickets: 25 }, team)).toMatch(/25 tickets bought\. VIP starts at 20/);
    expect(explainStage({ ...profile, lifetimeTickets: 0 }, team)).toMatch(/never bought/);
    expect(explainStage({ ...profile, lifetimeTickets: null }, team)).toMatch(/no ticket count/);
    expect(explainStage({ ...profile, daysSinceLastPurchase: 30 }, team)).toMatch(/inside the 180 day window/);
  });
  it("the ladder is in the order the code checks", () => {
    expect(stageLadder(team).map((r) => r.stage)).toEqual(["vip", "first_time_buyer", "unknown", "lapsed", "active"]);
  });
});

const now = new Date("2026-12-07T17:00:00Z");
const row = (over: Partial<RawCartRow>): RawCartRow => ({
  cartId: "C-1", fanId: "F-9001", team: "Seawolves", source: "Web", match: "Home match vs Austin (in 20 days)", seats: "2",
  section: "Upper Deck", sectionSoldPct: "30%", cartValue: "$120", abandoned: "10 hrs ago", lifetimeTickets: "0", lastPurchase: "Never",
  seasonPass: "No", shopSpend12mo: "$0", emailOptIn: "Yes", pushOptIn: "No", ...over,
});
// Same fan, same match: a slow Upper Deck cart and a fast Lower Bowl cart.
const rows = [row({ cartId: "C-1" }), row({ cartId: "C-2", section: "Lower Bowl", sectionSoldPct: "90%", cartValue: "$300", abandoned: "5 hrs ago" })];

describe("two carts, one offer", () => {
  it("says why the slower section won, with both numbers", async () => {
    const store = memoryStore(emptyStore());
    await runEngine({ rows, identities: [], now, store });
    const p = store.read().proposals[0]!;
    expect(p.decision.primaryCartId).toBe("C-1");
    expect(p.decision.primaryWhy).toMatch(/C-1 is in the slowest selling section \(Upper Deck, 30% sold, vs C-2 in Lower Bowl, 90% sold\)/);
    expect(p.proposed.offerType).toBe("promo_code");
  });

  it("the marketer can move the offer to the other cart; the rules rerun and it can move back", async () => {
    const store = memoryStore(emptyStore());
    await runEngine({ rows, identities: [], now, store });
    const id = store.read().proposals[0]!.id;
    const r = await rebaseProposal(store, id, "C-2", { rows, identities: [], now });
    expect(r.ok).toBe(true);
    const p = store.read().proposals[0]!;
    expect(p.decision.primaryCartId).toBe("C-2");
    expect(p.proposed.offerType).toBe("reminder"); // 90% sold: no discount
    expect(p.cartValueCents).toBe(30000);
    expect(p.rebase).toMatchObject({ fromCartId: "C-1", toCartId: "C-2", before: { offerType: "promo_code" } });
    expect(store.read().proposals).toHaveLength(1); // same proposal, not a second one

    await rebaseProposal(store, id, "C-1", { rows, identities: [], now });
    const back = store.read().proposals[0]!;
    expect(back.proposed).toMatchObject({ offerType: "promo_code", discountPct: 5 }); // 20 days out
    expect(back.rebase).toBeNull(); // back on the rules' pick: nothing to explain
    expect(back.decision.primaryWhy).toMatch(/^C-1 is in the slowest/);
  });

  it("refuses a cart that is not the fan's, or the cart it is already on", async () => {
    const store = memoryStore(emptyStore());
    await runEngine({ rows, identities: [], now, store });
    const id = store.read().proposals[0]!.id;
    expect(await rebaseProposal(store, id, "C-77", { rows, identities: [], now })).toMatchObject({ ok: false, errors: ["C-77 is not one of this fan's carts."] });
    expect(await rebaseProposal(store, id, "C-1", { rows, identities: [], now })).toMatchObject({ ok: false, errors: ["The offer is already built on C-1."] });
  });
});
