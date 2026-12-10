import { describe, expect, it } from "vitest";
import { outboxDelivery } from "../src/adapters/delivery";
import type { CopyWriter } from "../src/adapters/copy/copyWriter";
import { copyViolations } from "../src/engine/guardrails/copyChecks";
import { approveProposal, rejectProposal } from "../src/engine/review";
import { runEngine } from "../src/engine/run";
import { memoryStore } from "../src/store/jsonStore";
import type { Store } from "../src/store/types";
import { row, SAMPLE_IDENTITIES, SAMPLE_ROWS } from "./fixtures";

const NOW = new Date("2026-12-07T18:00:00Z");
const later = (hrs: number) => new Date(NOW.getTime() + hrs * 3_600_000);
const delivery = (store: Store) => outboxDelivery(() => {}); // outbox is written by approveProposal itself
const sampleRun = async (store = memoryStore()) => ({ store, run: await runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: NOW, store }) });
const proposalFor = (store: Store, fan: string) => store.read().proposals.find((p) => p.fanId === fan)!;

describe("run", () => {
  it("stores one proposal per offer and records every decision", async () => {
    const { store, run } = await sampleRun();
    expect(run.counts).toEqual({ offer: 3, hold: 1, skip: 1, defer: 1 });
    expect(run.decisions).toHaveLength(6);
    const data = store.read();
    expect(data.proposals.map((p) => p.fanId).sort()).toEqual(["F-092", "F-204", "F-511"]);
    expect(data.proposals.every((p) => p.status === "pending_review" && p.copy.source === "template")).toBe(true);
    expect(data.proposals.every((p) => copyViolations(p.copy, p.final).length === 0)).toBe(true);
  });

  it("is idempotent: rerunning the same export creates nothing new", async () => {
    const { store } = await sampleRun();
    const second = await runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: later(1), store });
    expect(store.read().proposals).toHaveLength(3);
    expect(second.decisions.filter((d) => d.reason?.ruleId === "already_proposed")).toHaveLength(3);
  });

  it("falls back to the template when the writer's copy breaks the rules", async () => {
    const liar: CopyWriter = { write: async () => ({ source: "ai", subject: null, body: "50% off everything!" }) };
    const store = memoryStore();
    const run = await runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: NOW, store, copyWriter: liar });
    expect(store.read().proposals.every((p) => p.copy.source === "template")).toBe(true);
    expect(run.warnings.some((w) => w.includes("failed checks"))).toBe(true);
    // The reviewer sees why on the message itself.
    expect(store.read().proposals.every((p) => /AI draft broke a rule/.test(p.copy.fallbackNote ?? ""))).toBe(true);
  });

  it("falls back to the template when the writer throws", async () => {
    const broken: CopyWriter = { write: async () => { throw new Error("timeout"); } };
    const store = memoryStore();
    await runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: NOW, store, copyWriter: broken });
    expect(store.read().proposals).toHaveLength(3);
  });

  it("halts a run that proposes far more than usual", async () => {
    const rows = Array.from({ length: 205 }, (_, i) => row({ cartId: `X-${i}`, fanId: `F-X${i}` }));
    const store = memoryStore();
    const run = await runEngine({ rows, identities: [], now: NOW, store });
    expect(run.status).toBe("halted");
    expect(store.read().proposals).toHaveLength(0);
  });
});

describe("approve and send", () => {
  it("mints a single use code at approval and sends it", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-511");
    const r = await approveProposal(store, delivery(store), p.id, {}, later(1));
    expect(r.ok).toBe(true);
    const sent = proposalFor(store, "F-511");
    expect(sent.status).toBe("sent");
    expect(sent.code).toMatchObject({ discountPct: 5, fanId: "F-511", singleUse: true, expiresAt: later(73).toISOString() });
    const msg = store.read().outbox[0]!;
    expect(msg.body).toContain(sent.code!.code);
    expect(msg.body).not.toContain("{{CODE}}");
    expect(store.read().contacts).toHaveLength(1);
  });

  it("no code exists before approval", async () => {
    const { store } = await sampleRun();
    expect(proposalFor(store, "F-511").code).toBeNull();
  });

  it("allows a marketer edit up to 15%, and blocks above it", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-511");
    const bad = await approveProposal(store, delivery(store), p.id, { discountPct: 20, body: "Use {{CODE}} for 20% off." }, later(1));
    expect(bad.ok).toBe(false);
    expect(proposalFor(store, "F-511").status).toBe("pending_review");
    const staleSubject = await approveProposal(store, delivery(store), p.id, { discountPct: 12, subject: "5% off your seats", body: "Use {{CODE}} for 12% off." }, later(1));
    expect(staleSubject).toMatchObject({ ok: false, errors: [expect.stringMatching(/mentions 5%/)] });
    const good = await approveProposal(store, delivery(store), p.id, { discountPct: 12, subject: "12% off your seats", body: "Use {{CODE}} for 12% off." }, later(1));
    expect(good.ok).toBe(true);
    expect(proposalFor(store, "F-511")).toMatchObject({ final: { discountPct: 12 }, proposed: { discountPct: 5 }, review: { edited: true } });
  });

  it("blocks edited text that no longer matches the offer", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-511");
    const r = await approveProposal(store, delivery(store), p.id, { body: "Use {{CODE}} for 25% off!" }, later(1));
    expect(r).toMatchObject({ ok: false, errors: [expect.stringMatching(/mentions 25%/)] });
  });

  it("blocks a channel the fan never opted in to", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-511"); // email only
    const r = await approveProposal(store, delivery(store), p.id, { channel: "push" }, later(1));
    expect(r.ok).toBe(false);
  });

  it("rechecks consent at send time", async () => {
    const { store } = await sampleRun();
    store.update((d) => void (d.profiles["seawolves|F-511"]!.consent.email = false));
    const r = await approveProposal(store, delivery(store), proposalFor(store, "F-511").id, {}, later(1));
    expect(r.ok).toBe(false);
    expect(store.read().outbox).toHaveLength(0);
  });

  it("blocks sending when the fan already bought", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-204");
    store.update((d) => void (d.purchases[`seawolves|F-204|${p.matchKey}`] = later(0.5).toISOString()));
    const r = await approveProposal(store, delivery(store), p.id, {}, later(1));
    expect(r.ok).toBe(false);
    expect(proposalFor(store, "F-204").status).toBe("send_blocked");
  });

  it("cannot be approved twice", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-092");
    await approveProposal(store, delivery(store), p.id, {}, later(1));
    const again = await approveProposal(store, delivery(store), p.id, {}, later(2));
    expect(again.ok).toBe(false);
    expect(store.read().outbox).toHaveLength(1);
  });

  it("a sent offer starts the frequency cap for the next run", async () => {
    const { store } = await sampleRun();
    await approveProposal(store, delivery(store), proposalFor(store, "F-092").id, {}, later(1));
    const next = await runEngine({ rows: [row({ cartId: "N-1", fanId: "F-092", match: "Home match (in 30 days)" })], identities: [], now: later(24), store });
    expect(next.decisions[0]!.reason?.ruleId).toBe("frequency_cap");
  });
});

describe("reject", () => {
  it("requires a reason from the list", async () => {
    const { store } = await sampleRun();
    const id = proposalFor(store, "F-204").id;
    expect(rejectProposal(store, id, "meh", later(1)).ok).toBe(false);
    expect(rejectProposal(store, id, "Other", later(1)).ok).toBe(false);
    expect(rejectProposal(store, id, "Discount not needed", later(1)).ok).toBe(true);
    expect(proposalFor(store, "F-204").review).toMatchObject({ action: "rejected", rejectReason: "Discount not needed" });
  });
});

describe("marketer changes the offer type", () => {
  it("code to plain reminder: the discount and code go away", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-511");
    const r = await approveProposal(store, delivery(store), p.id, { offerType: "reminder", subject: "Still thinking about it?", body: "Your seats are still in your cart." }, later(1));
    expect(r.ok).toBe(true);
    expect(proposalFor(store, "F-511")).toMatchObject({ final: { offerType: "reminder", discountPct: null, ruleId: "marketer_edit" }, code: null, review: { edited: true } });
  });

  it("keeping the old promo text on a reminder is blocked", async () => {
    const { store } = await sampleRun();
    const r = await approveProposal(store, delivery(store), proposalFor(store, "F-511").id, { offerType: "reminder" }, later(1));
    expect(r.ok).toBe(false);
  });

  it("reminder to code needs a note, then works within the cap", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-092");
    const edits = { offerType: "promo_code" as const, discountPct: 10, body: "Use {{CODE}} for 10% off." };
    expect((await approveProposal(store, delivery(store), p.id, edits, later(1))).ok).toBe(false);
    const r = await approveProposal(store, delivery(store), p.id, edits, later(1), "Regular who missed the last two matches");
    expect(r.ok).toBe(true);
    expect(proposalFor(store, "F-092").code?.discountPct).toBe(10);
  });

  it("reminder to salesperson call moves it to the sales queue", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-092");
    const r = await approveProposal(store, delivery(store), p.id, { offerType: "sales_task", body: "Call this fan about their seat." }, later(1));
    expect(r.ok).toBe(true);
    expect(store.read().outbox[0]).toMatchObject({ channel: "sales_rep", to: "sales-queue" });
  });

  it("merch add-on gets the team's item", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-092");
    const r = await approveProposal(store, delivery(store), p.id, { offerType: "merch_addon", body: "Your seat is waiting. Add a Matchday scarf to your order." }, later(1));
    expect(r.ok).toBe(true);
    expect(proposalFor(store, "F-092").final.addOn).toBe("Matchday scarf");
  });
});

describe("proposal expiry", () => {
  it("an offer approved after it expired is blocked", async () => {
    const { store } = await sampleRun();
    const p = proposalFor(store, "F-204"); // match in 4 days: expires 24 hrs before kickoff
    expect(new Date(p.expiresAt).getTime()).toBe(NOW.getTime() + (4 * 24 - 24) * 3_600_000);
    const r = await approveProposal(store, delivery(store), p.id, {}, later(80));
    expect(r).toMatchObject({ ok: false, errors: [expect.stringMatching(/expired/i)] });
  });

  it("the next run moves expired, unreviewed offers out of the queue", async () => {
    const { store } = await sampleRun();
    await runEngine({ rows: [], identities: [], now: later(80), store });
    expect(proposalFor(store, "F-204").status).toBe("expired");
    expect(proposalFor(store, "F-511").status).toBe("pending_review");
  });
});

describe("per order dollar cap at approval", () => {
  it("blocks a marketer raising the discount past $40 on a big cart", async () => {
    const store = memoryStore();
    await runEngine({ rows: [row({ cartId: "BIG", fanId: "F-BIG", lifetimeTickets: "0", lastPurchase: "Never", cartValue: "$600", match: "Home match (in 10 days)" })], identities: [], now: NOW, store });
    const p = store.read().proposals[0]!;
    expect(p.proposed.discountPct).toBe(6);
    const r = await approveProposal(store, delivery(store), p.id, { discountPct: 12, subject: "12% off", body: "Use {{CODE}} for 12% off." }, later(1));
    expect(r).toMatchObject({ ok: false, errors: [expect.stringMatching(/\$40 per order cap/)] });
  });
});
