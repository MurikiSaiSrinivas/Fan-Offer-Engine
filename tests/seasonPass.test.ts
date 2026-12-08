// The same test carts with Season Pass forced to Yes, then to No.
import { describe, expect, it } from "vitest";
import ids from "../data/test_identities.json";
import rows from "../data/test_carts.json";
import type { FanIdentity, RawCartRow } from "../src/engine/model/types";
import { runEngine } from "../src/engine/run";
import { withSeasonPass } from "../src/server/context";
import { memoryStore } from "../src/store/jsonStore";
import { emptyStore } from "../src/store/types";

const now = new Date("2026-12-07T17:00:00Z");
async function offers(value: "Yes" | "No") {
  const store = memoryStore(emptyStore());
  await runEngine({ rows: withSeasonPass(rows as RawCartRow[], value), identities: ids as FanIdentity[], now, store });
  return store.read().proposals;
}

describe("season pass yes vs no", async () => {
  const yes = await offers("Yes");
  const no = await offers("No");
  it("with a pass, nobody gets a discount: loyalty earns perks and calls, not codes", () => {
    expect(yes.filter((p) => p.proposed.offerType === "promo_code")).toHaveLength(0);
    expect(yes.every((p) => p.proposed.stage === "vip")).toBe(true);
  });
  it("without a pass, slow section first time buyers get their codes back", () => {
    expect(no.filter((p) => p.proposed.offerType === "promo_code").length).toBeGreaterThan(10);
  });
  it("the same carts reach review either way: the pass changes the offer, not whether there is one", () => {
    expect(yes.map((p) => p.fanId).sort()).toEqual(no.map((p) => p.fanId).sort());
  });
});
