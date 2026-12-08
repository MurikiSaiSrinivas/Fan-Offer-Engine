// Fixes from the code review: races around async work, the $40 cap with an unknown
// cart value, and deals written in words instead of digits.
import { describe, expect, it } from "vitest";
import type { CopyWriter } from "../src/adapters/copy/copyWriter";
import type { Delivery } from "../src/adapters/delivery";
import { outboxDelivery } from "../src/adapters/delivery";
import { getTeamConfig } from "../src/engine/config";
import { copyViolations } from "../src/engine/guardrails/copyChecks";
import { offerViolations } from "../src/engine/guardrails/enforce";
import type { OfferDecision, RawCartRow } from "../src/engine/model/types";
import { rebaseProposal } from "../src/engine/rebase";
import { approveProposal } from "../src/engine/review";
import { runEngine } from "../src/engine/run";
import { memoryStore } from "../src/store/jsonStore";
import { emptyStore } from "../src/store/types";

const now = new Date("2026-12-07T17:00:00Z");
const later = new Date(now.getTime() + 3_600_000);
const row = (over: Partial<RawCartRow>): RawCartRow => ({
  cartId: "C-1", fanId: "F-9001", team: "Seawolves", source: "Web", match: "Home match vs Austin (in 20 days)", seats: "2",
  section: "Upper Deck", sectionSoldPct: "30%", cartValue: "$120", abandoned: "10 hrs ago", lifetimeTickets: "0", lastPurchase: "Never",
  seasonPass: "No", shopSpend12mo: "$0", emailOptIn: "Yes", pushOptIn: "No", ...over,
});
const fresh = async (rows: RawCartRow[]) => {
  const store = memoryStore(emptyStore());
  await runEngine({ rows, identities: [], now, store });
  return { store, p: store.read().proposals[0]! };
};
const errs = (r: { ok: boolean }) => ("errors" in r ? (r.errors as string[]).join(" ") : "");
/** Delivery that holds every send until release() is called, to open a race window. */
const gatedDelivery = () => {
  const sent: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const d: Delivery = { async send(m) { await gate; sent.push(m.proposalId); return { ok: true }; } };
  return { d, sent, release };
};

describe("two approvals at once", () => {
  it("only one sends; the other is told someone else is handling it", async () => {
    const { store, p } = await fresh([row({})]);
    const { d, sent, release } = gatedDelivery();
    const first = approveProposal(store, d, p.id, {}, later);
    const second = approveProposal(store, d, p.id, {}, later);
    expect(store.read().proposals[0]!.status).toBe("sending");
    release();
    const results = await Promise.all([first, second]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(errs(results.find((r) => !r.ok)!)).toMatch(/already handling/);
    expect(sent).toHaveLength(1);
    const data = store.read();
    expect(data.proposals[0]!.status).toBe("sent");
    expect(data.outbox).toHaveLength(1);
    expect(data.contacts).toHaveLength(1);
  });

  it("a failed delivery releases the claim as send_blocked, never stuck on sending", async () => {
    const { store, p } = await fresh([row({})]);
    const down: Delivery = { send: async () => ({ ok: false, error: "provider down" }) };
    const r = await approveProposal(store, down, p.id, {}, later);
    expect(r.ok).toBe(false);
    expect(store.read().proposals[0]).toMatchObject({ status: "send_blocked", blockedReason: expect.stringMatching(/provider down/) });
  });
});

describe("move to another cart while someone approves", () => {
  it("the slow rebuild does not overwrite the sent offer", async () => {
    const rows = [row({ cartId: "C-1" }), row({ cartId: "C-2", section: "Lower Bowl", sectionSoldPct: "90%", cartValue: "$300", abandoned: "5 hrs ago" })];
    const { store, p } = await fresh(rows);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slowWriter: CopyWriter = { write: async () => { await gate; return { source: "template", subject: null, body: "See you at the match." }; } };
    const moving = rebaseProposal(store, p.id, "C-2", { rows, identities: [], now: later, copyWriter: slowWriter });
    const approved = await approveProposal(store, outboxDelivery(() => {}), p.id, {}, later);
    expect(approved.ok).toBe(true);
    release();
    const r = await moving;
    expect(r.ok).toBe(false);
    expect(errs(r)).toMatch(/changed while it was being rebuilt/);
    const after = store.read().proposals[0]!;
    expect(after).toMatchObject({ status: "sent", decision: { primaryCartId: "C-1" }, final: { offerType: "promo_code" } });
    expect(after.rebase ?? null).toBeNull();
  });
});

describe("unknown cart value means no code", () => {
  it("the rules give a reminder and say why", async () => {
    const { p } = await fresh([row({ cartValue: "Unknown" })]);
    expect(p.proposed).toMatchObject({ offerType: "reminder", discountPct: null });
    expect(p.decision.offer?.reason).toMatch(/cart value is missing.*\$40 per order cap/);
  });

  it("a marketer cannot add a code to a cart with no value", async () => {
    const { store, p } = await fresh([row({ cartValue: "Unknown" })]);
    const r = await approveProposal(store, outboxDelivery(() => {}), p.id, { offerType: "promo_code", discountPct: 15, body: "Use {{CODE}} for 15% off." }, later, "VIP friend");
    expect(r.ok).toBe(false);
    expect(errs(r)).toMatch(/Cart value is unknown/);
    expect(store.read().proposals[0]!.status).toBe("pending_review");
  });

  it("the guardrail blocks it on its own, whatever the rules said", () => {
    const team = getTeamConfig("seawolves")!;
    const code: OfferDecision = { offerType: "promo_code", discountPct: 5, channel: "email", addOn: null } as OfferDecision;
    expect(offerViolations(code, { email: true, push: null }, team, { cartValueCents: null }).join(" ")).toMatch(/Cart value is unknown/);
    expect(offerViolations(code, { email: true, push: null }, team, { cartValueCents: 12_000 })).toEqual([]);
  });
});

describe("deals written in words", () => {
  const promo = { offerType: "promo_code", discountPct: 10, channel: "email", addOn: null } as OfferDecision;
  const reminder = { offerType: "reminder", discountPct: null, channel: "email", addOn: null } as OfferDecision;
  const body = (b: string) => ({ subject: "Your seats", body: b, source: "template" as const });
  it.each([
    ["Use {{CODE}} for 50 percent off."],
    ["Use {{CODE}} for 50 per cent off."],
    ["Use {{CODE}} and get $30 off your order."],
    ["Use {{CODE}} for 10% off, or save $25 on two seats."],
    ["Half price seats with {{CODE}}."],
    ["Buy one, get one with {{CODE}}."],
  ])("blocks a 10%% code message that says: %s", (b) => {
    expect(copyViolations(body(b), promo).length).toBeGreaterThan(0);
  });
  it("still allows the honest message, and a dollar price that is not a saving", () => {
    expect(copyViolations(body("Use {{CODE}} for 10% off. Seats from $45."), promo)).toEqual([]);
    expect(copyViolations(body("Your seats are still waiting. Tickets from $45."), reminder)).toEqual([]);
  });
  it.each([["Half price if you book today."], ["Get $20 off when you come back."], ["Take 20 percent off."]])(
    "blocks a reminder that promises a deal: %s",
    (b) => expect(copyViolations(body(b), reminder).length).toBeGreaterThan(0),
  );
});
