import { describe, expect, it } from "vitest";
import { openAICopyWriter } from "../src/adapters/copy/openai";
import { copyViolations, rewriteDiscount } from "../src/engine/guardrails/copyChecks";
import { runEngine } from "../src/engine/run";
import { memoryStore } from "../src/store/jsonStore";
import { staleCartTrigger } from "../src/engine/triggers/staleCart";
import { SAMPLE_IDENTITIES, SAMPLE_ROWS } from "./fixtures";

const NOW = new Date("2026-12-07T18:00:00Z");
const run = (create: Parameters<typeof openAICopyWriter>[0]["create"], hoursSinceExport = 0) => {
  const store = memoryStore();
  return runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: NOW, store, copyWriter: openAICopyWriter({ model: "test", create }), hoursSinceExport }).then((r) => ({ r, store }));
};

describe("AI copy writer", () => {
  it("uses AI copy that passes the checks, and sends the decided facts", async () => {
    const seen: string[] = [];
    const { store } = await run(async (p) => {
      seen.push(p.input);
      const facts = JSON.parse(p.input.slice(p.input.indexOf("{")));
      const body = facts.offerType === "promo_code" ? `Your seats are waiting. Use {{CODE}} for ${facts.discountPct}% off, just for you, for 72 hours.` : "Your seats are still waiting for you.";
      return { output_text: JSON.stringify({ subject: facts.channel === "email" ? "Your seats are waiting" : null, body }) };
    });
    const ps = store.read().proposals;
    expect(ps.every((p) => p.copy.source === "ai")).toBe(true);
    expect(ps.every((p) => copyViolations(p.copy, p.final).length === 0)).toBe(true);
    expect(seen.some((s) => s.includes('"discountPct": 5'))).toBe(true);
  });

  it("falls back to the template when the AI invents a bigger discount", async () => {
    const { r, store } = await run(async () => ({ output_text: JSON.stringify({ subject: null, body: "Use {{CODE}} for 40% off!" }) }));
    const promo = store.read().proposals.find((p) => p.fanId === "F-511")!;
    expect(promo.copy.source).toBe("template");
    expect(promo.final.discountPct).toBe(5);
    expect(r.warnings.join(" ")).toMatch(/failed checks/);
  });

  it("falls back to the template on bad JSON or an API error", async () => {
    const bad = await run(async () => ({ output_text: "not json" }));
    expect(bad.store.read().proposals.every((p) => p.copy.source === "template")).toBe(true);
    const down = await run(async () => { throw new Error("429 rate limited"); });
    expect(down.store.read().proposals).toHaveLength(3);
    expect(down.r.warnings.join(" ")).toMatch(/429/);
  });

  it("drops a subject on push even if the AI writes one", async () => {
    const { store } = await run(async () => ({ output_text: JSON.stringify({ subject: "Hi", body: "Your seats are still waiting for you." }) }));
    const push = store.read().proposals.find((p) => p.final.channel === "push")!;
    expect(push.copy).toMatchObject({ source: "ai", subject: null });
  });
});

describe("demo clock", () => {
  it("+2 hrs turns the deferred VIP cart into a salesperson call", async () => {
    const store = memoryStore();
    await runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: NOW, store });
    const later = await runEngine({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, now: new Date(NOW.getTime() + 7_200_000), store, hoursSinceExport: 2 });
    expect(later.counts.offer).toBe(1);
    expect(store.read().proposals.find((p) => p.fanId === "F-333")?.final).toMatchObject({ offerType: "sales_task", channel: "sales_rep" });
  });

  it("ages every cart", () => {
    const c = staleCartTrigger.detect({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES, hoursSinceExport: 2 }).candidates;
    expect(c.find((x) => x.fanId === "F-333")!.hoursSinceLatestActivity).toBe(3);
  });
});

describe("discount rewrite", () => {
  it("swaps only the matching percentage", () => {
    expect(rewriteDiscount("10% off. Use code for 10 % off, not 110%.", 10, 12)).toBe("12% off. Use code for 12% off, not 110%.");
  });
});

describe("copy checks found in the first live AI run", () => {
  const reminder = { offerType: "reminder", discountPct: null, addOn: null, channel: "email", stage: "active", demand: "medium", ruleId: "x", drivers: [], reason: "" } as const;
  it("block a claim that seats are saved", () => {
    expect(copyViolations({ source: "ai", subject: "Hi", body: "We saved 2 seats for you there." }, { ...reminder, drivers: [] })).toHaveLength(1);
    expect(copyViolations({ source: "ai", subject: "Hi", body: "Seats are held for you until Friday." }, { ...reminder, drivers: [] })).toHaveLength(1);
    expect(copyViolations({ source: "ai", subject: "Hi", body: "Your seats are still in your cart." }, { ...reminder, drivers: [] })).toHaveLength(0);
  });
});
