import { describe, expect, it } from "vitest";
import { normalizeCart, parseDaysUntilMatch, parseHoursAgo, parseLastPurchase, parseMoneyCents, parsePct } from "../src/engine/ingest/normalize";
import { staleCartTrigger } from "../src/engine/triggers/staleCart";
import { row, SAMPLE_IDENTITIES, SAMPLE_ROWS } from "./fixtures";

const teamOf = (l: string) => (l === "Seawolves" ? "seawolves" : l === "League team (onboarding)" ? "league-team-a" : null);
const detect = (rows = SAMPLE_ROWS, identities = SAMPLE_IDENTITIES) => staleCartTrigger.detect({ rows, identities, teamIdForLabel: teamOf });

describe("parsers", () => {
  it("parse the export's formats", () => {
    expect(parsePct("88%")).toBe(88);
    expect(parseMoneyCents("$96")).toBe(9600);
    expect(parseMoneyCents("Not synced")).toBeNull();
    expect(parseHoursAgo("1 hr ago")).toBe(1);
    expect(parseHoursAgo("26 hrs ago")).toBe(26);
    expect(parseLastPurchase("Never")).toEqual({ days: null, never: true, unknown: false });
    expect(parseLastPurchase("Unknown").unknown).toBe(true);
    expect(parseDaysUntilMatch("Next home match (in 4 days)")).toBe(4);
    expect(parseDaysUntilMatch("Home match (played 2 days ago)")).toBe(-2);
    expect(parseDaysUntilMatch("Some match")).toBeNull();
  });

  it("flags unknowns as gaps instead of zeros", () => {
    const c = normalizeCart(row({ shopSpend12mo: "Not synced" }), teamOf);
    expect(c.profile?.shopSpend12moCents).toBeNull();
    expect(c.dataGaps).toContainEqual({ field: "Shop Spend (12 mo)", raw: "Not synced", critical: false });
  });

  it("treats unparseable consent as unknown, not yes", () => {
    const c = normalizeCart(row({ emailOptIn: "maybe" }), teamOf);
    expect(c.profile?.consent.email).toBeNull();
  });
});

describe("stale cart ingest on the sample", () => {
  const out = detect();
  const byFan = Object.fromEntries(out.candidates.map((c) => [c.fanId, c]));

  it("turns 8 carts into 6 candidates with no issues", () => {
    expect(out.inputRows).toBe(8);
    expect(out.candidates.map((c) => c.fanId).sort()).toEqual(["F-092", "F-204", "F-333", "F-511", "F-618", "F-777"]);
    expect(out.issues).toEqual([]);
  });

  it("merges F-204's two carts, primary is the most recent on a tie", () => {
    const c = byFan["F-204"]!;
    expect(c.carts.map((x) => x.cartId).sort()).toEqual(["C-1001", "C-1006"]);
    expect(c.primary.cartId).toBe("C-1006");
    expect(c.hoursSinceLatestActivity).toBe(2);
  });

  it("matches guest C-1008 to F-511 and uses the account profile", () => {
    const c = byFan["F-511"]!;
    expect(c.carts.map((x) => x.cartId).sort()).toEqual(["C-1002", "C-1008"]);
    expect(c.profile.lifetimeTickets).toBe(0);
    expect(c.profile.neverPurchased).toBe(true);
    expect(c.profile.consent).toEqual({ email: true, push: false });
    // The guest row's "Unknown" profile values must not leak in as gaps.
    expect(c.dataGaps).toEqual([]);
    expect(c.notes.join(" ")).toMatch(/Guest cart C-1008 matched to F-511/);
  });

  it("builds the offer on the account cart, not the later guest checkout, when they tie", () => {
    const c = byFan["F-511"]!;
    expect(c.primary.cartId).toBe("C-1002");
    expect(c.primaryWhy).toMatch(/own account cart, so it wins over the guest checkout/);
  });

  it("keeps the onboarding team's shop gap as non critical", () => {
    expect(byFan["F-618"]!.dataGaps).toEqual([{ field: "Shop Spend (12 mo)", raw: "Not synced", critical: false }]);
  });

  it("uses one idempotency key per fan and match", () => {
    expect(byFan["F-204"]!.idempotencyKey).toBe("seawolves:stale_cart:F-204:seawolves:match:d4");
  });
});

describe("merge edge cases", () => {
  it("builds the offer on the slowest selling section when carts differ", () => {
    const out = detect([
      row({ cartId: "A", section: "Lower Bowl", sectionSoldPct: "88%", cartValue: "$200", abandoned: "3 hrs ago" }),
      row({ cartId: "B", section: "Upper Deck", sectionSoldPct: "41%", cartValue: "$80", abandoned: "20 hrs ago" }),
    ]);
    expect(out.candidates).toHaveLength(1);
    expect(out.candidates[0]!.primary.cartId).toBe("B");
    expect(out.candidates[0]!.hoursSinceLatestActivity).toBe(3);
  });

  it("breaks a section tie by higher value", () => {
    const out = detect([row({ cartId: "A", cartValue: "$80" }), row({ cartId: "B", cartValue: "$160" })]);
    expect(out.candidates[0]!.primary.cartId).toBe("B");
  });

  it("keeps different matches as separate candidates", () => {
    const out = detect([row({ cartId: "A" }), row({ cartId: "B", match: "Home match (in 30 days)" })]);
    expect(out.candidates).toHaveLength(2);
  });

  it("skips a guest with no matching account", () => {
    const out = detect([row({ cartId: "G", fanId: "Guest (no Fan ID)", guestEmailHash: "sha256:nobody" })]);
    expect(out.candidates).toHaveLength(0);
    expect(out.issues[0]).toMatchObject({ outcome: "skip", ruleId: "unidentified_guest" });
  });

  it("does not merge a guest whose email matches two accounts", () => {
    const ids = [
      { fanId: "F-1", teamId: "seawolves", emailHash: "h" },
      { fanId: "F-2", teamId: "seawolves", emailHash: "h" },
    ];
    const out = detect([row({ cartId: "G", fanId: "Guest", guestEmailHash: "h" })], ids);
    expect(out.issues[0]).toMatchObject({ ruleId: "unidentified_guest" });
  });

  it("holds a fan whose rows disagree on consent", () => {
    const out = detect([row({ cartId: "A", emailOptIn: "Yes" }), row({ cartId: "B", emailOptIn: "No", match: "Home match (in 30 days)" })]);
    expect(out.candidates).toHaveLength(0);
    expect(out.issues.every((i) => i.ruleId === "conflicting_fan_data" && i.outcome === "hold")).toBe(true);
  });

  it("holds a cart from a team with no config", () => {
    const out = detect([row({ team: "Mystery FC" })]);
    expect(out.issues[0]).toMatchObject({ outcome: "hold", ruleId: "unknown_team" });
  });
});
