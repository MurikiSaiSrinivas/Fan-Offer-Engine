// One person, one match, one candidate. Carts for the same fan and match are
// merged; the offer is built on the cart in the slowest selling section
// (where an empty seat is the real cost), then the higher value, then the
// fan's own account cart over a guest checkout, then the most recent.

import type { Candidate, DataGap, IngestIssue, NormalizedCart, TriggerId } from "../model/types";
import { effectiveFanId } from "./identity";
import { PROFILE_FIELDS } from "./normalize";
import { lookupProfile, type DirectoryEntry } from "./profiles";

export function choosePrimary(carts: NormalizedCart[]): { primary: NormalizedCart; why: string } {
  const sold = (c: NormalizedCart) => c.sectionSoldPct ?? Infinity;
  const value = (c: NormalizedCart) => c.cartValueCents ?? -1;
  const hours = (c: NormalizedCart) => c.abandonedHoursAgo ?? Infinity;
  const guest = (c: NormalizedCart) => Number(c.isGuest);
  const sorted = [...carts].sort((a, b) => sold(a) - sold(b) || value(b) - value(a) || guest(a) - guest(b) || hours(a) - hours(b));
  const [a, b] = sorted as [NormalizedCart, NormalizedCart | undefined];
  if (!b) return { primary: a, why: "single cart" };
  const soldText = (c: NormalizedCart) => `${c.section}, ${c.sectionSoldPct === null ? "sold % missing" : `${c.sectionSoldPct}% sold`}`;
  const money = (c: NormalizedCart) => (c.cartValueCents === null ? "value missing" : `$${Math.round(c.cartValueCents / 100)}`);
  const others = sorted.slice(1);
  const why =
    sold(a) !== sold(b)
      ? `${a.cartId} is in the slowest selling section (${soldText(a)}, vs ${others.map((o) => `${o.cartId} in ${soldText(o)}`).join("; ")}). An empty seat there is the real loss; the faster section will likely sell anyway.`
      : value(a) !== value(b)
        ? `Both sections sell at the same pace, so ${a.cartId} wins on value (${money(a)} vs ${others.map((o) => `${o.cartId} at ${money(o)}`).join("; ")}).`
        : guest(a) !== guest(b)
          ? `Same section and value. ${a.cartId} is the fan's own account cart, so it wins over the guest checkout.`
          : `Same section speed and value, so the most recent cart, ${a.cartId}, wins.`;
  return { primary: a, why };
}

export function mergeIntoCandidates(
  trigger: TriggerId,
  carts: NormalizedCart[],
  directory: Map<string, DirectoryEntry>,
): { candidates: Candidate[]; issues: IngestIssue[] } {
  const issues: IngestIssue[] = [];
  const groups = new Map<string, NormalizedCart[]>();

  for (const c of carts) {
    const fanId = effectiveFanId(c);
    if (!c.teamId) {
      issues.push({ teamId: null, fanId, cartIds: [c.cartId], outcome: "hold", ruleId: "unknown_team", detail: `Team "${c.raw.team}" has no config. Held until it is set up.` });
      continue;
    }
    if (!fanId) {
      issues.push({ teamId: c.teamId, fanId: null, cartIds: [c.cartId], outcome: "skip", ruleId: "unidentified_guest", detail: "Guest checkout with no single matching account, so no verified consent. No outreach." });
      continue;
    }
    const key = `${c.teamId}|${fanId}|${c.matchKey}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }

  const candidates: Candidate[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    const teamId = first.teamId!;
    const fanId = effectiveFanId(first)!;
    const cartIds = group.map((c) => c.cartId);
    const entry = lookupProfile(directory, teamId, fanId);

    if (!entry) {
      issues.push({ teamId, fanId, cartIds, outcome: "hold", ruleId: "profile_not_loaded", detail: "Matched a fan account, but its profile and consent were not available." });
      continue;
    }
    if (entry.conflicts.length) {
      issues.push({ teamId, fanId, cartIds, outcome: "hold", ruleId: "conflicting_fan_data", detail: `Rows for this fan disagree, which is a data bug to fix: ${entry.conflicts.join("; ")}.` });
      continue;
    }

    const { primary, why } = choosePrimary(group);
    const hoursList = group.map((c) => c.abandonedHoursAgo).filter((h): h is number => h !== null);
    const notes: string[] = [];
    if (group.length > 1) notes.push(`Merged ${cartIds.join(" + ")} into one candidate. Primary ${primary.cartId}: ${why}.`);
    for (const g of group.filter((c) => c.isGuest && c.matchedFanId)) {
      notes.push(`Guest cart ${g.cartId} matched to ${g.matchedFanId} by checkout email. Profile and consent come from the account.`);
    }

    // Cart level gaps come from the primary cart; profile gaps from the account.
    const cartGaps: DataGap[] = primary.dataGaps.filter((g) => !PROFILE_FIELDS.has(g.field));

    candidates.push({
      trigger,
      teamId,
      fanId,
      idempotencyKey: `${teamId}:${trigger}:${fanId}:${primary.matchKey}`,
      primary,
      carts: group,
      profile: entry.profile,
      hoursSinceLatestActivity: hoursList.length ? Math.min(...hoursList) : NaN,
      notes,
      ...(group.length > 1 ? { primaryWhy: why } : {}),
      dataGaps: [...cartGaps, ...entry.gaps],
    });
  }
  return { candidates, issues };
}
