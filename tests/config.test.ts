import { describe, expect, it } from "vitest";
import { ConfigError, getTeamConfig, loadTeamConfigs, teamIdForExportLabel } from "../src/engine/config";
import { seawolves } from "../src/engine/config/teams/seawolves";

const withBands = (bands: unknown[], extra: Record<string, unknown> = {}) => ({
  ...seawolves,
  discounts: { ...seawolves.discounts, bands, ...extra },
});

describe("team configs", () => {
  it("loads the shipped configs", () => {
    const configs = loadTeamConfigs();
    expect([...configs.keys()]).toEqual(["seawolves", "league-team-a"]);
    expect(getTeamConfig("league-team-a")?.enabled).toBe(false);
  });

  it("maps export labels to teams", () => {
    expect(teamIdForExportLabel("Seawolves")).toBe("seawolves");
    expect(teamIdForExportLabel("League team (onboarding)")).toBe("league-team-a");
    expect(teamIdForExportLabel("Somebody else")).toBeNull();
  });

  it("rejects a band above the 15% hard limit", () => {
    const bad = withBands([{ minDaysOut: 14, maxDaysOut: null, soldBelowPct: 60, discountPct: 25 }], { autoMaxPct: 10 });
    expect(() => loadTeamConfigs([bad])).toThrow(ConfigError);
  });

  it("rejects a band above the team's automatic max", () => {
    const bad = withBands([{ minDaysOut: 14, maxDaysOut: null, soldBelowPct: 60, discountPct: 12 }]);
    expect(() => loadTeamConfigs([bad])).toThrow(/exceeds autoMaxPct/);
  });

  it("rejects overlapping bands", () => {
    const bad = withBands([
      { minDaysOut: 7, maxDaysOut: 20, soldBelowPct: 60, discountPct: 5 },
      { minDaysOut: 14, maxDaysOut: null, soldBelowPct: 60, discountPct: 10 },
    ]);
    expect(() => loadTeamConfigs([bad])).toThrow(/overlaps/);
  });

  it("allows bands that split by sold % on the same days", () => {
    const ok = withBands([
      { minDaysOut: 14, maxDaysOut: null, soldFromPct: 0, soldBelowPct: 40, discountPct: 10 },
      { minDaysOut: 14, maxDaysOut: null, soldFromPct: 40, soldBelowPct: 60, discountPct: 5 },
    ]);
    expect(() => loadTeamConfigs([ok])).not.toThrow();
  });

  it("rejects a band closer to the match than the no late discount rule", () => {
    const bad = withBands([{ minDaysOut: 3, maxDaysOut: 6, soldBelowPct: 60, discountPct: 5 }]);
    expect(() => loadTeamConfigs([bad])).toThrow(/minDaysOutForDiscount/);
  });

  it("rejects a band reaching into sections that are not slow", () => {
    const bad = withBands([{ minDaysOut: 14, maxDaysOut: null, soldBelowPct: 80, discountPct: 10 }]);
    expect(() => loadTeamConfigs([bad])).toThrow(/lowDemandSoldPct/);
  });

  it("rejects inverted demand thresholds", () => {
    const bad = { ...seawolves, thresholds: { ...seawolves.thresholds, lowDemandSoldPct: 90 } };
    expect(() => loadTeamConfigs([bad])).toThrow(/lowDemandSoldPct must be below/);
  });

  it("requires a reason when a team is disabled", () => {
    const bad = { ...seawolves, enabled: false };
    expect(() => loadTeamConfigs([bad])).toThrow(/disabledReason/);
  });

  it("rejects two teams claiming the same export label", () => {
    expect(() => loadTeamConfigs([seawolves, { ...seawolves, teamId: "copy" }])).toThrow(/already belongs/);
  });

  it("lists every problem at once", () => {
    const bad = { ...seawolves, theme: { primary: "navy", accent: "#65B446" }, runGuards: { maxProposalsPerRun: 0, maxDiscountShare: 2 } };
    try {
      loadTeamConfigs([bad]);
      throw new Error("should have thrown");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/theme.primary/);
      expect(msg).toMatch(/maxProposalsPerRun/);
      expect(msg).toMatch(/maxDiscountShare/);
    }
  });
});
