import type { History } from "../engine/gates/gate";
import type { StoreData } from "./types";

/** What the gates and guards need to know about the past, read from the store. */
/** ignoreProposalId: answer as if that proposal did not exist (used to recheck it). */
export function historyFrom(data: StoreData, ignoreProposalId?: string): History {
  const latest = (dates: string[]) => (dates.length ? new Date(dates.sort().at(-1)!) : null);
  return {
    proposalFor: (key) => {
      const p = data.proposals.find((x) => x.idempotencyKey === key && x.id !== ignoreProposalId);
      return p ? { id: p.id, status: p.status } : null;
    },
    // A proposal waiting for review counts as a contact, so a second match cannot jump the queue.
    lastContactAt: (teamId, fanId) =>
      latest([
        ...data.contacts.filter((c) => c.teamId === teamId && c.fanId === fanId).map((c) => c.at),
        ...data.proposals.filter((p) => p.teamId === teamId && p.fanId === fanId && p.status === "pending_review" && p.id !== ignoreProposalId).map((p) => p.createdAt),
      ]),
    // No orders feed in this sample: unknown, not "no". The gate reports it as not checkable.
    purchasedSinceAbandon: (teamId, fanId, matchKey) => {
      const k = `${teamId}|${fanId}|${matchKey}`;
      return k in data.purchases ? true : Object.keys(data.purchases).length ? false : null;
    },
    lastDiscountAt: (teamId, fanId) =>
      latest(data.contacts.filter((c) => c.teamId === teamId && c.fanId === fanId && c.discountPct !== null).map((c) => c.at)),
    lastCodeRedemptionAt: (teamId, fanId) => latest(data.redemptions.filter((r) => r.teamId === teamId && r.fanId === fanId).map((r) => r.at)),
  };
}
