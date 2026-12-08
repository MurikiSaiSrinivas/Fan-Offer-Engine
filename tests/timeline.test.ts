// The one week story, played two ways: a marketer who approves everything
// at once, and nobody reviewing. Pins the story beats the demo relies on.

import { describe, expect, it } from "vitest";
import timeline from "../data/timeline.json";
import { outboxDelivery } from "../src/adapters/delivery";
import { approveProposal } from "../src/engine/review";
import { advanceAndRun, type TimelineDay } from "../src/engine/timeline";
import { memoryStore } from "../src/store/jsonStore";
import { emptyStore, type Store } from "../src/store/types";

const DATASET = { label: "week", days: (timeline as { days: TimelineDay[] }).days, identities: [] };
const fresh = () => memoryStore({ ...emptyStore(), clockStart: "2026-12-07T17:00:00.000Z", dataset: "timeline" });
const clock = (s: Store) => new Date(new Date(s.read().clockStart).getTime() + s.read().simulatedHours * 3_600_000);

async function playWeek(approveAll: boolean) {
  const store = fresh();
  const runs = [];
  for (let d = 0; d < DATASET.days.length; d++) {
    const r = await advanceAndRun(store, DATASET, { nextDay: d > 0 });
    if (!r.ok) throw new Error(r.errors.join());
    runs.push(r.run);
    if (approveAll) for (const p of store.read().proposals.filter((x) => x.status === "pending_review")) await approveProposal(store, outboxDelivery(() => {}), p.id, {}, clock(store));
  }
  return { store, runs, log: store.read().dayLog };
}
const decisionOn = (runs: Awaited<ReturnType<typeof playWeek>>["runs"], day: number, cartId: string) => runs[day]!.decisions.find((d) => d.cartIds.includes(cartId))!;

describe("timeline: marketer approves everything right away", async () => {
  const { store, runs, log } = await playWeek(true);
  const props = store.read().proposals;
  const sent = (fan: string) => props.filter((p) => p.fanId === fan);

  it("day 1: F-3101 uses the code and the offer is credited", () => {
    expect(sent("F-3101")[0]).toMatchObject({ status: "sent", outcome: { converted: true, via: "code" } });
    expect(log[1]!.lines.join(" ")).toMatch(/F-3101 used code/);
  });
  it("day 1: F-3102 buys on their own, which still counts inside 72 hrs (why we need a holdout)", () => {
    expect(sent("F-3102")[0]!.outcome).toMatchObject({ via: "purchase" });
  });
  it("F-3103 is deferred on day 1, gets a code on day 2, uses it on day 3", () => {
    expect(decisionOn(runs, 1, "W-03").outcome).toBe("defer");
    expect(decisionOn(runs, 2, "W-03").offer).toMatchObject({ offerType: "promo_code", discountPct: 5 }); // 28 days out
    expect(sent("F-3103")[0]!.outcome?.via).toBe("code");
  });
  it("F-3105's code had expired by day 5", () => expect(log[5]!.lines.join(" ")).toMatch(/F-3105 tried code .* expired/));
  it("day 3: season pass holder becomes a salesperson call", () => expect(decisionOn(runs, 3, "W-11").offer?.offerType).toBe("sales_task"));
  it("day 5: same section as F-3101, now 63% sold, only a reminder", () => expect(decisionOn(runs, 5, "W-12").offer?.offerType).toBe("reminder"));
  it("F-3112's second abandon of the same match never gets a second offer", () => {
    expect(decisionOn(runs, 3, "W-15").reason?.ruleId).toBe("already_proposed");
  });
  it("day 4: missing sold % gives a reminder, not a hold", () => expect(decisionOn(runs, 4, "W-16").offer?.offerType).toBe("reminder"));
  it("F-3104's Utah cart waits behind Chicago and the cap, then on day 7 gets a reminder: the 90 day discount cooldown blocks a second code", () => {
    expect(decisionOn(runs, 0, "W-05").reason?.ruleId).toBe("one_offer_per_fan");
    expect(decisionOn(runs, 3, "W-05").reason?.ruleId).toBe("frequency_cap");
    const d7 = decisionOn(runs, 7, "W-05");
    expect(d7.offer?.offerType).toBe("reminder");
    expect(d7.trace.some((t) => t.ruleId === "discount_cooldown")).toBe(true);
  });
  it("F-3101's second match: capped until day 7, then a reminder, never a second code", () => {
    expect(decisionOn(runs, 4, "W-19").reason?.ruleId).toBe("frequency_cap");
    expect(decisionOn(runs, 7, "W-19").offer?.offerType).toBe("reminder");
  });
});

describe("timeline: nobody reviews", async () => {
  const { store, runs, log } = await playWeek(false);
  const props = store.read().proposals;
  const p = (fan: string) => props.find((x) => x.fanId === fan)!;

  it("no code sent, so F-3101 does not come back", () => expect(log[1]!.lines.join(" ")).toMatch(/F-3101 would have come back with a code, but none was sent/));
  it("F-3102 buying on their own closes the waiting offer", () => expect(p("F-3102")).toMatchObject({ status: "closed" }));
  it("waiting offers expire instead of sitting forever", () => {
    expect(p("F-3108").status).toBe("expired"); // intent faded on day 1
    expect(p("F-3106").status).toBe("expired"); // match too close
  });
  it("the opt out on day 2 shows on the waiting card", async () => {
    const s = fresh();
    for (let d = 0; d <= 2; d++) await advanceAndRun(s, DATASET, { nextDay: d > 0 });
    expect(s.read().proposals.find((x) => x.fanId === "F-3107")!.recheck?.changes.join(" ")).toMatch(/would not send anything/);
  });
  it("on day 3 the match is 13 days out: the recheck says F-3105 would now get 10%, and suggests it", async () => {
    const s = fresh();
    for (let d = 0; d <= 3; d++) await advanceAndRun(s, DATASET, { nextDay: d > 0 });
    const r = s.read().proposals.find((x) => x.fanId === "F-3105")!.recheck!;
    expect(r.suggested).toMatchObject({ offerType: "promo_code", discountPct: 10 });
  });
  it("runs every day", () => expect(runs).toHaveLength(8));
});
