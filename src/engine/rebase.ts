// The marketer can move a pending offer onto another of the fan's merged carts.
// The rules run again on that cart, so the offer, limits and copy all follow it.

import type { CopyWriter } from "../adapters/copy/copyWriter";
import { templateCopyWriter } from "../adapters/copy/template";
import { historyFrom } from "../store/history";
import type { Store } from "../store/types";
import { getTeamConfig } from "./config";
import { decideCandidate } from "./decide";
import { PROFILE_FIELDS } from "./ingest/normalize";
import type { Candidate, FanIdentity, RawCartRow } from "./model/types";
import type { ReviewResult } from "./review";
import { expiryFor, writeCopy } from "./run";
import { staleCartTrigger } from "./triggers/staleCart";

export interface RebaseInput {
  rows: RawCartRow[];
  identities: FanIdentity[];
  now: Date;
  hoursSinceExport?: number;
  copyWriter?: CopyWriter;
}

export async function rebaseProposal(store: Store, proposalId: string, cartId: string, input: RebaseInput): Promise<ReviewResult> {
  const data = store.read();
  const p = data.proposals.find((x) => x.id === proposalId);
  if (!p) return { ok: false, errors: ["Proposal not found."] };
  if (p.status !== "pending_review") return { ok: false, errors: [`Proposal is already ${p.status}.`], proposal: p };
  if (!p.cartIds.includes(cartId)) return { ok: false, errors: [`${cartId} is not one of this fan's carts.`], proposal: p };
  if (cartId === p.decision.primaryCartId) return { ok: false, errors: [`The offer is already built on ${cartId}.`], proposal: p };

  const { now, hoursSinceExport = 0 } = input;
  const { candidates } = staleCartTrigger.detect({
    rows: input.rows,
    identities: input.identities,
    hoursSinceExport,
    exportedAt: new Date(now.getTime() - hoursSinceExport * 3_600_000),
  });
  const c = candidates.find((x) => x.idempotencyKey === p.idempotencyKey);
  const target = c?.carts.find((x) => x.cartId === cartId);
  if (!c || !target) return { ok: false, errors: [`${cartId} is not in today's export, so the offer cannot move to it.`], proposal: p };

  const from = p.decision.primaryCartId;
  const moved: Candidate = {
    ...c,
    primary: target,
    primaryWhy: cartId === (p.rebase?.fromCartId ?? from) ? c.primaryWhy : `You moved the offer onto ${cartId}. The rules picked ${p.rebase?.fromCartId ?? from}: ${c.primaryWhy ?? ""}`,
    // Cart level gaps follow the new cart; profile gaps stay with the account.
    dataGaps: [...target.dataGaps.filter((g) => !PROFILE_FIELDS.has(g.field)), ...c.dataGaps.filter((g) => PROFILE_FIELDS.has(g.field))],
  };
  const team = getTeamConfig(c.teamId)!;
  const d = decideCandidate(moved, { team, now, history: historyFrom(data, p.id) });
  if (d.outcome !== "offer") {
    return { ok: false, errors: [`On ${cartId} the rules would not send anything: ${d.reason?.detail ?? d.outcome}`], proposal: p };
  }
  const { copy } = await writeCopy(input.copyWriter ?? templateCopyWriter, moved, d);

  const updated = store.update((s) => {
    const x = s.proposals.find((y) => y.id === p.id)!;
    // The copy call above can take seconds; never overwrite an offer that was approved, rejected or moved meanwhile.
    if (x.status !== "pending_review" || x.decision.primaryCartId !== from) return null;
    // fromCartId and before always describe the rules' original pick; moving back there clears the record.
    const original = x.rebase ?? { fromCartId: from, before: x.proposed };
    x.rebase = cartId === original.fromCartId ? null : { at: now.toISOString(), fromCartId: original.fromCartId, toCartId: cartId, before: original.before };
    x.decision = d;
    x.proposed = d.offer!;
    x.final = d.offer!;
    x.copy = copy;
    x.matchLabel = target.matchLabel;
    x.fanSource = target.source;
    x.cartValueCents = target.cartValueCents;
    x.expiresAt = expiryFor(moved, now);
    x.recheck = null;
    return x;
  });
  if (!updated) {
    return { ok: false, errors: ["The offer changed while it was being rebuilt (approved, rejected or moved). Nothing was changed."], proposal: store.read().proposals.find((y) => y.id === p.id) };
  }
  return { ok: true, proposal: updated };
}
