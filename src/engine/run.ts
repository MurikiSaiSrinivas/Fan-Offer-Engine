// One engine run: detect stale carts, decide each candidate, write copy for
// offers, apply run level guards, and store proposals for review. Nothing is
// sent here; a human approves every message in v1.

import { randomUUID } from "node:crypto";
import { type CopyWriter, fanFacts } from "../adapters/copy/copyWriter";
import { templateCopyWriter } from "../adapters/copy/template";
import { historyFrom } from "../store/history";
import type { MessageCopy, Proposal, RunRecord, Store, StoreData } from "../store/types";
import { getTeamConfig } from "./config";
import { decideCandidate } from "./decide";
import { copyViolations } from "./guardrails/copyChecks";
import type { Candidate, Decision, FanIdentity, IngestIssue, OfferDecision, RawCartRow } from "./model/types";
import { staleCartTrigger } from "./triggers/staleCart";

export interface RunInput {
  rows: RawCartRow[];
  identities: FanIdentity[];
  now: Date;
  store: Store;
  copyWriter?: CopyWriter;
  /** Hours since the export was taken (demo clock). */
  hoursSinceExport?: number;
}

const issueToDecision = (i: IngestIssue): Decision => ({
  candidateKey: `${i.teamId ?? "unknown"}:ingest:${i.cartIds.join("+")}`,
  teamId: i.teamId ?? "unknown",
  fanId: i.fanId,
  cartIds: i.cartIds,
  primaryCartId: i.cartIds[0]!,
  outcome: i.outcome,
  reason: { ruleId: i.ruleId, detail: i.detail },
  trace: [{ stage: "prepare", ruleId: i.ruleId, label: "Prepare", status: "stop", detail: i.detail, fieldsUsed: [] }],
  rulesetVersion: (i.teamId && getTeamConfig(i.teamId)?.rulesetVersion) || "n/a",
});

const describe = (o: { offerType: string; discountPct: number | null; channel: string }) =>
  `${o.offerType === "promo_code" ? `${o.discountPct}% code` : o.offerType.replace("_", " ")} by ${o.channel.replace("_", " ")}`;

/**
 * For every offer still waiting for review: what would the rules decide today?
 * The match gets closer, sections fill, fans opt out. The card shows any change.
 */
function recheckPending(data: StoreData, candidates: Candidate[], now: Date): Map<string, NonNullable<Proposal["recheck"]>> {
  const out = new Map<string, NonNullable<Proposal["recheck"]>>();
  for (const p of data.proposals.filter((x) => x.status === "pending_review")) {
    const c = candidates.find((x) => x.idempotencyKey === p.idempotencyKey);
    const at = now.toISOString();
    if (!c) {
      out.set(p.id, { at, changes: ["The cart is not in today's export: the fan may have bought, or it was cleared."] });
      continue;
    }
    const d = decideCandidate(c, { team: getTeamConfig(c.teamId)!, now, history: historyFrom(data, p.id) });
    const changes: string[] = [];
    let suggested: OfferDecision | null = null;
    if (d.outcome !== "offer") {
      changes.push(`Today the rules would not send anything: ${d.outcome}, ${d.reason?.detail ?? ""}`.trim());
    } else if (describe(d.offer!) !== describe(p.proposed)) {
      changes.push(`Today the rules would propose ${describe(d.offer!)} instead of ${describe(p.proposed)}. ${d.offer!.reason}`);
      suggested = d.offer!;
    }
    const days = c.primary.daysUntilMatch;
    if (days !== null && days <= 3) changes.push(`Match is only ${days} day${days === 1 ? "" : "s"} away.`);
    out.set(p.id, { at, changes, suggested });
  }
  return out;
}

/** When an offer stops making sense: match too close, or the cart intent faded. */
export function expiryFor(c: Candidate, now: Date): string {
  const t = getTeamConfig(c.teamId)!.thresholds;
  return new Date(
    Math.min(
      now.getTime() + (c.primary.daysUntilMatch! * 24 - t.minHoursBeforeMatch) * 3_600_000,
      now.getTime() + (t.intentFadedAfterHours - c.hoursSinceLatestActivity) * 3_600_000,
    ),
  ).toISOString();
}

/** Stable 0..99 bucket per key, so a fan's experiment group never flips between runs. */
function bucket(key: string): number {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 100;
}

export async function writeCopy(writer: CopyWriter, c: Candidate, d: Decision): Promise<{ copy: MessageCopy; note?: string }> {
  const team = getTeamConfig(c.teamId)!;
  const input = {
    team,
    offer: d.offer!,
    matchLabel: c.primary.matchLabel,
    section: c.primary.section,
    seats: c.primary.seats,
    daysUntilMatch: c.primary.daysUntilMatch,
    fan: fanFacts(c.profile, d.offer!.stage, c.primary.source),
  };
  try {
    const copy = await writer.write(input);
    const problems = copyViolations(copy, d.offer!);
    if (!problems.length) return { copy };
    const fallback = await templateCopyWriter.write(input);
    return { copy: { ...fallback, fallbackNote: `The AI draft broke a rule (${problems.join(" ")}), so this is the template.` }, note: `Writer's copy failed checks (${problems.join(" ")}). Template used.` };
  } catch (e) {
    const fallback = await templateCopyWriter.write(input);
    return { copy: { ...fallback, fallbackNote: "The AI writer did not answer, so this is the template." }, note: `Writer failed (${(e as Error).message}). Template used.` };
  }
}

export async function runEngine({ rows, identities, now, store, copyWriter = templateCopyWriter, hoursSinceExport = 0 }: RunInput): Promise<RunRecord> {
  const runId = `run_${now.toISOString().replace(/[-:.]/g, "").slice(0, 15)}_${randomUUID().slice(0, 6)}`;
  const before = store.read();
  const history = historyFrom(before);
  const { candidates, issues, inputRows } = staleCartTrigger.detect({ rows, identities, hoursSinceExport, exportedAt: new Date(now.getTime() - hoursSinceExport * 3_600_000) });

  const decided = candidates.map((c) => ({ c, d: decideCandidate(c, { team: getTeamConfig(c.teamId)!, now, history }) }));

  // One offer per fan per run: the nearest match wins, later matches wait behind it
  // (the frequency cap then holds them until the first offer's window passes).
  const byFan = new Map<string, typeof decided>();
  for (const x of decided.filter((y) => y.d.outcome === "offer")) {
    const k = `${x.c.teamId}|${x.c.fanId}`;
    byFan.set(k, [...(byFan.get(k) ?? []), x]);
  }
  for (const group of byFan.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.c.primary.daysUntilMatch! - b.c.primary.daysUntilMatch!);
    const winner = group[0]!;
    for (const x of group.slice(1)) {
      const detail = `Fan already gets an offer this run for a nearer match (${winner.c.primary.matchLabel}). This one waits for the frequency cap.`;
      x.d = {
        ...x.d,
        outcome: "defer",
        offer: undefined,
        preview: x.d.offer,
        reason: { ruleId: "one_offer_per_fan", detail },
        trace: [...x.d.trace, { stage: "guard", ruleId: "one_offer_per_fan", label: "One offer per fan", status: "stop", detail, fieldsUsed: ["Fan ID", "Match"] }],
      };
    }
  }
  const decisions = [...decided.map((x) => x.d), ...issues.map(issueToDecision)];
  const offers = decided.filter((x) => x.d.outcome === "offer");

  const counts: Record<string, number> = { offer: 0, hold: 0, skip: 0, defer: 0 };
  for (const d of decisions) counts[d.outcome] = (counts[d.outcome] ?? 0) + 1;

  const warnings: string[] = [];
  const record: RunRecord = { id: runId, at: now.toISOString(), status: "completed", warnings, inputRows, counts, decisions };

  // Run guards, per team: a flood of proposals usually means bad upstream data.
  for (const teamId of new Set(offers.map((x) => x.c.teamId))) {
    const team = getTeamConfig(teamId)!;
    const mine = offers.filter((x) => x.c.teamId === teamId);
    if (mine.length > team.runGuards.maxProposalsPerRun) {
      record.status = "halted";
      record.haltReason = `${team.displayName}: ${mine.length} proposals is above the limit of ${team.runGuards.maxProposalsPerRun}. Check the export before rerunning.`;
    }
    const share = mine.filter((x) => x.d.offer!.offerType === "promo_code").length / mine.length;
    if (share > team.runGuards.maxDiscountShare) {
      warnings.push(`${team.displayName}: ${Math.round(share * 100)}% of proposals carry a discount, above ${Math.round(team.runGuards.maxDiscountShare * 100)}%.`);
    }
  }
  if (record.status === "halted") {
    store.update((data) => void data.runs.push(record));
    return record;
  }

  // Write copy up to 5 at a time; each call has its own timeout and template fallback.
  const finalOffers = decided.filter((x) => x.d.outcome === "offer");
  const copies: Awaited<ReturnType<typeof writeCopy>>[] = [];
  for (let i = 0; i < finalOffers.length; i += 5) {
    copies.push(...(await Promise.all(finalOffers.slice(i, i + 5).map(({ c, d }) => writeCopy(copyWriter, c, d)))));
  }

  const proposals: Proposal[] = [];
  for (const [i, { c, d }] of finalOffers.entries()) {
    const { copy, note } = copies[i]!;
    if (note) warnings.push(`${c.fanId}: ${note}`);
    const team = getTeamConfig(c.teamId)!;
    const holdout = bucket(c.idempotencyKey) < team.experiment.holdoutPct;
    proposals.push({
      id: `P-${randomUUID().slice(0, 8)}`,
      idempotencyKey: c.idempotencyKey,
      runId,
      teamId: c.teamId,
      fanId: c.fanId,
      matchKey: c.primary.matchKey,
      matchLabel: c.primary.matchLabel,
      fanSource: c.primary.source,
      cartValueCents: c.primary.cartValueCents,
      cartIds: d.cartIds,
      createdAt: now.toISOString(),
      expiresAt: expiryFor(c, now),
      status: holdout ? "holdout" : "pending_review",
      proposed: d.offer!,
      final: d.offer!,
      copy,
      experimentGroup: holdout ? "holdout" : "treatment",
      decision: d,
      review: null,
      code: null,
      sentAt: null,
      blockedReason: null,
    });
  }

  const rechecks = recheckPending(before, candidates, now);

  store.update((data) => {
    for (const p of data.proposals) if (rechecks.has(p.id)) p.recheck = rechecks.get(p.id)!;
    // Offers nobody acted on before they went stale leave the queue, with the reason kept.
    for (const p of data.proposals) {
      if (p.status === "pending_review" && p.expiresAt && now.getTime() >= new Date(p.expiresAt).getTime()) {
        p.status = "expired";
        p.blockedReason = "Expired before anyone reviewed it: the match got too close or the cart intent faded.";
      }
    }
    for (const c of candidates) data.profiles[`${c.teamId}|${c.fanId}`] = c.profile;
    // Idempotency again at write time: never two proposals for one key, even if runs overlap.
    const existing = new Set(data.proposals.map((p) => p.idempotencyKey));
    for (const p of proposals) if (!existing.has(p.idempotencyKey)) data.proposals.push(p);
    data.runs.push(record);
  });
  return record;
}
