import { describe, expect, it } from "vitest";
import { getTeamConfig } from "../src/engine/config";
import { emptyHistory, type History, type RuleContext } from "../src/engine/gates/gate";
import { GATES, runGates } from "../src/engine/gates/registry";
import type { Candidate } from "../src/engine/model/types";
import { staleCartTrigger } from "../src/engine/triggers/staleCart";
import { row, SAMPLE_IDENTITIES, SAMPLE_ROWS } from "./fixtures";

const NOW = new Date("2026-12-07T18:00:00Z");
const ctxFor = (c: Candidate, history: Partial<History> = {}): RuleContext => ({
  team: getTeamConfig(c.teamId)!,
  now: NOW,
  history: { ...emptyHistory, ...history },
});
const one = (overrides = {}) => staleCartTrigger.detect({ rows: [row(overrides)], identities: [] }).candidates[0]!;
const verdict = (c: Candidate, history: Partial<History> = {}) => runGates(c, ctxFor(c, history));

describe("gates on the sample", () => {
  const cands = staleCartTrigger.detect({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES }).candidates;
  const result = Object.fromEntries(cands.map((c) => [c.fanId, verdict(c).stoppedBy]));

  it("holds the onboarding team", () => expect(result["F-618"]).toMatchObject({ outcome: "hold", gate: { id: "team_enabled" } }));
  it("skips the match already played", () => expect(result["F-777"]).toMatchObject({ outcome: "skip", gate: { id: "match_timing" } }));
  it("defers the 1 hr old cart", () => expect(result["F-333"]).toMatchObject({ outcome: "defer", gate: { id: "too_fresh" } }));
  it("passes F-511, F-204 and F-092", () => {
    expect(result["F-511"]).toBeNull();
    expect(result["F-204"]).toBeNull();
    expect(result["F-092"]).toBeNull();
  });

  it("records every gate in the trace, marking ones after a stop as skipped", () => {
    const c = cands.find((x) => x.fanId === "F-618")!;
    const { trace } = verdict(c);
    expect(trace).toHaveLength(GATES.length);
    expect(trace[0]).toMatchObject({ ruleId: "team_enabled", status: "stop" });
    expect(trace.slice(1).every((t) => t.status === "skipped")).toBe(true);
  });

  it("marks the purchase check as not checkable without order data", () => {
    const c = cands.find((x) => x.fanId === "F-511")!;
    expect(verdict(c).trace.find((t) => t.ruleId === "already_bought")?.status).toBe("not_checkable");
  });
});

describe("individual gates", () => {
  it("holds when critical data is missing", () => {
    expect(verdict(one({ match: "Home match (date TBD)" })).stoppedBy).toMatchObject({ outcome: "hold", gate: { id: "critical_data" } });
    expect(verdict(one({ abandoned: "Unknown" })).stoppedBy).toMatchObject({ outcome: "hold", gate: { id: "critical_data" } });
  });

  it("does not hold when only sold % or history is missing", () => {
    expect(verdict(one({ sectionSoldPct: "N/A" })).stoppedBy).toBeNull();
    expect(verdict(one({ lifetimeTickets: "Unknown" })).stoppedBy).toBeNull();
  });

  it("does not hold on a non critical gap", () => {
    expect(verdict(one({ shopSpend12mo: "Not synced" })).stoppedBy).toBeNull();
  });

  it("skips a match starting within 24 hrs", () => {
    expect(verdict(one({ match: "Home match (today)" })).stoppedBy?.gate.id).toBe("match_timing");
  });

  it("skips a fan who already bought, when order data says so", () => {
    expect(verdict(one(), { purchasedSinceAbandon: () => true }).stoppedBy?.gate.id).toBe("already_bought");
  });

  it("skips a fan with no consented channel, unknown counting as no", () => {
    expect(verdict(one({ emailOptIn: "No", pushOptIn: "No" })).stoppedBy?.gate.id).toBe("consent");
    expect(verdict(one({ emailOptIn: "No", pushOptIn: "Unknown" })).stoppedBy?.gate.id).toBe("consent");
  });

  it("skips when a proposal already exists for the key", () => {
    const h = { proposalFor: () => ({ id: "P-1", status: "rejected" }) };
    expect(verdict(one(), h).stoppedBy).toMatchObject({ gate: { id: "already_proposed" }, detail: expect.stringContaining("rejected") });
  });

  it("applies the 7 day frequency cap", () => {
    const recent = { lastContactAt: () => new Date(NOW.getTime() - 3 * 86_400_000) };
    const old = { lastContactAt: () => new Date(NOW.getTime() - 8 * 86_400_000) };
    expect(verdict(one(), recent).stoppedBy?.gate.id).toBe("frequency_cap");
    expect(verdict(one(), old).stoppedBy).toBeNull();
  });

  it("skips carts older than 7 days", () => {
    expect(verdict(one({ abandoned: "200 hrs ago" })).stoppedBy?.gate.id).toBe("intent_faded");
  });

  it("defers under 2 hrs and passes at exactly 2 hrs", () => {
    expect(verdict(one({ abandoned: "1 hr ago" })).stoppedBy?.outcome).toBe("defer");
    expect(verdict(one({ abandoned: "2 hrs ago" })).stoppedBy).toBeNull();
  });

  it("runs holds before skips: a played match from a disabled team is a hold", () => {
    const c = staleCartTrigger.detect({ rows: [row({ team: "League team (onboarding)", match: "Home match (played 1 day ago)" })], identities: [] }).candidates[0]!;
    expect(verdict(c).stoppedBy?.outcome).toBe("hold");
  });
});
