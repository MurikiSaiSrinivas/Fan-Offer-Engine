// The golden table: the 8 sample carts and the outcomes agreed in planning.
// If a rule or config change moves any of these, this fails on purpose, so
// the change is a decision, not an accident.

import { describe, expect, it } from "vitest";
import { getTeamConfig } from "../src/engine/config";
import { decideCandidate } from "../src/engine/decide";
import { emptyHistory } from "../src/engine/gates/gate";
import { staleCartTrigger } from "../src/engine/triggers/staleCart";
import { SAMPLE_IDENTITIES, SAMPLE_ROWS } from "./fixtures";

const NOW = new Date("2026-12-07T18:00:00Z");

const decisions = staleCartTrigger
  .detect({ rows: SAMPLE_ROWS, identities: SAMPLE_IDENTITIES })
  .candidates.map((c) => decideCandidate(c, { team: getTeamConfig(c.teamId)!, now: NOW, history: emptyHistory }));
const byFan = Object.fromEntries(decisions.map((d) => [d.fanId, d]));

describe("golden table", () => {
  it.each([
    ["F-511", "offer", { offerType: "promo_code", discountPct: 5, channel: "email", ruleId: "discount_band", stage: "first_time_buyer" }],
    ["F-204", "offer", { offerType: "merch_addon", discountPct: null, channel: "push", ruleId: "fast_section", addOn: "Matchday scarf" }],
    ["F-092", "offer", { offerType: "reminder", discountPct: null, channel: "push", ruleId: "fast_section" }],
  ])("%s gets %s", (fan, outcome, offer) => {
    expect(byFan[fan]!.outcome).toBe(outcome);
    expect(byFan[fan]!.offer).toMatchObject(offer);
  });

  it("F-511's offer is built on the merged pair", () => expect(byFan["F-511"]!.cartIds.sort()).toEqual(["C-1002", "C-1008"]));
  it("F-204's offer is built on the merged pair", () => expect(byFan["F-204"]!.cartIds.sort()).toEqual(["C-1001", "C-1006"]));

  it("F-333 is deferred, and the preview is a salesperson call", () => {
    expect(byFan["F-333"]).toMatchObject({ outcome: "defer", reason: { ruleId: "too_fresh" } });
    expect(byFan["F-333"]!.preview).toMatchObject({ offerType: "sales_task", channel: "sales_rep" });
  });

  it("F-777 is skipped: match already played", () => expect(byFan["F-777"]).toMatchObject({ outcome: "skip", reason: { ruleId: "match_timing" } }));
  it("F-618 is held: team onboarding", () => expect(byFan["F-618"]).toMatchObject({ outcome: "hold", reason: { ruleId: "team_enabled" } }));

  it("every decision carries the ruleset version", () => {
    expect(decisions.every((d) => d.rulesetVersion === "2026-12-07.1")).toBe(true);
  });
});
