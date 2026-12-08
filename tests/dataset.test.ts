// The 58 cart test dataset. Each row's expected outcome is written on the row
// (scenario field) and pinned here, so any rule change that moves one fails.

import { describe, expect, it } from "vitest";
import hist from "../data/test_history.json";
import ids from "../data/test_identities.json";
import rows from "../data/test_carts.json";
import type { FanIdentity, RawCartRow } from "../src/engine/model/types";
import { runEngine } from "../src/engine/run";
import { seedHistory } from "../src/server/context";
import { memoryStore } from "../src/store/jsonStore";

const EXPECTED: Record<string, string> = {
  "T-01": "reminder email", "T-02": "promo_code 5 email", "T-03": "promo_code 10 email", "T-04": "reminder email",
  "T-05": "reminder email", "T-06": "promo_code 10 push", "T-07": "promo_code 5 email", "T-08": "promo_code 10 email",
  "T-09": "promo_code 10 email", "T-10": "reminder email", "T-11": "reminder email", "T-12": "promo_code 6 email",
  "T-13": "promo_code 10 email", "T-14": "loyalty_perk email", "T-15": "merch_addon email", "T-16": "reminder email",
  "T-17": "reminder email", "T-18": "loyalty_perk email", "T-19": "merch_addon email", "T-20": "merch_addon email",
  "T-21": "sales_task sales_rep", "T-22": "sales_task sales_rep", "T-23": "sales_task sales_rep", "T-24": "merch_addon email",
  "T-25": "loyalty_perk email", "T-26": "skip consent", "T-27": "skip consent", "T-28": "skip match_timing",
  "T-29": "skip match_timing", "T-30": "skip intent_faded", "T-31": "defer too_fresh", "T-32": "defer too_fresh",
  "T-33": "reminder email", "T-34": "hold critical_data", "T-35": "hold team_enabled", "T-36": "hold unknown_team",
  "T-37": "promo_code 5 email", "T-38": "promo_code 5 email", "T-39": "promo_code 5 email", "T-40": "promo_code 5 email",
  "T-41": "skip unidentified_guest", "T-42": "hold profile_not_loaded", "T-43": "promo_code 10 email", "T-44": "defer one_offer_per_fan",
  "T-45": "hold conflicting_fan_data", "T-46": "hold conflicting_fan_data", "T-47": "skip frequency_cap", "T-48": "reminder email",
  "T-49": "reminder email", "T-50": "skip already_bought",
  "T-51": "reminder email", "T-52": "sales_task sales_rep", "T-53": "hold critical_data", "T-54": "loyalty_perk email",
  "T-55": "merch_addon email", "T-56": "sales_task sales_rep", "T-57": "sales_task sales_rep", "T-58": "loyalty_perk email",
};

const NOW = new Date("2026-12-07T18:00:00Z");
const ROWS = rows as RawCartRow[];

async function setup() {
  const store = memoryStore();
  store.update((d) => seedHistory(d, hist as Parameters<typeof seedHistory>[1], NOW));
  const run = await runEngine({ rows: ROWS, identities: ids as FanIdentity[], now: NOW, store });
  return { store, run };
}

const summarize = (d: Awaited<ReturnType<typeof setup>>["run"]["decisions"][number]) =>
  d.outcome === "offer" ? [d.offer!.offerType, d.offer!.discountPct, d.offer!.channel].filter((x) => x !== null).join(" ") : `${d.outcome} ${d.reason!.ruleId}`;

describe("58 cart test dataset", async () => {
  const { store, run } = await setup();

  it.each(ROWS.map((r) => [r.cartId, r.scenario!] as const))("%s %s", (cartId) => {
    const d = run.decisions.find((x) => x.cartIds.includes(cartId))!;
    expect(summarize(d)).toBe(EXPECTED[cartId]);
  });

  it("totals", () => expect(run.counts).toEqual({ offer: 38, hold: 7, skip: 8, defer: 3 }));

  it("deferred rows preview the right offer", () => {
    const preview = (id: string) => run.decisions.find((x) => x.cartIds.includes(id))!.preview;
    expect(preview("T-32")).toMatchObject({ offerType: "promo_code", discountPct: 5 });
    expect(preview("T-44")).toMatchObject({ offerType: "reminder" }); // 30 days out: no discount yet
  });

  it("the later match stays blocked on the next run while the first offer waits for review", async () => {
    const next = await runEngine({ rows: ROWS, identities: ids as FanIdentity[], now: new Date(NOW.getTime() + 3_600_000), store });
    expect(summarize(next.decisions.find((x) => x.cartIds.includes("T-44"))!)).toBe("skip frequency_cap");
  });

  it("2 hrs later, T-32 becomes a 5% code", async () => {
    const later = await runEngine({ rows: ROWS, identities: ids as FanIdentity[], now: new Date(NOW.getTime() + 7_200_000), store, hoursSinceExport: 2 });
    expect(summarize(later.decisions.find((x) => x.cartIds.includes("T-32"))!)).toBe("promo_code 5 email");
  });
});
