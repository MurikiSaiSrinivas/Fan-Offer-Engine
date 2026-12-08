// The timeline: the real world in daily steps. Each day brings that morning's
// stale cart export plus things fans did since yesterday (bought, used a code,
// opted out). Events are applied to the store, then the daily run happens.

import type { CopyWriter } from "../adapters/copy/copyWriter";
import type { RunRecord, Store, StoreData } from "../store/types";
import { matchKeyFor } from "./ingest/normalize";
import type { FanIdentity, RawCartRow } from "./model/types";
import { runEngine } from "./run";

export type TimelineEvent =
  /** Fan buys at full price on their own. */
  | { type: "purchase"; fanId: string; matchDay: number; note?: string }
  /** Fan comes back with the code, if one was sent. No code, no purchase. */
  | { type: "redeem"; fanId: string; matchDay: number; note?: string }
  /** Fan changes a channel opt in. */
  | { type: "consent"; fanId: string; channel: "email" | "push"; value: boolean; note?: string };

export interface TimelineDay {
  day: number;
  /** What to watch for today; shown in the day log. */
  story: string[];
  rows: RawCartRow[];
  events: TimelineEvent[];
}

const TEAM = "seawolves";
const HOUR = 3_600_000;

/** Applies a day's events to the store. Returns plain log lines. */
export function applyDayEvents(data: StoreData, events: TimelineEvent[], now: Date): string[] {
  const clockStart = new Date(data.clockStart);
  const log: string[] = [];
  const keyFor = (matchDay: number) => matchKeyFor(TEAM, matchDay, clockStart);

  const recordPurchase = (fanId: string, matchKey: string, via: "code" | "purchase") => {
    data.purchases[`${TEAM}|${fanId}|${matchKey}`] = now.toISOString();
    for (const p of data.proposals.filter((x) => x.teamId === TEAM && x.fanId === fanId && x.matchKey === matchKey)) {
      if (p.status === "sent" && p.sentAt && !p.outcome) {
        const hrs = Math.round((now.getTime() - new Date(p.sentAt).getTime()) / HOUR);
        // Credit the message only inside the window it could have mattered (the code expiry window).
        if (via === "code" || hrs <= 72) p.outcome = { converted: true, at: now.toISOString(), via, hoursAfterSend: hrs };
      }
      if (p.status === "pending_review") {
        p.status = "closed";
        p.blockedReason = "Fan bought on their own before anyone reviewed the offer. No message needed.";
      }
    }
  };

  for (const e of events) {
    if (e.type === "purchase") {
      recordPurchase(e.fanId, keyFor(e.matchDay), "purchase");
      log.push(`${e.fanId} bought tickets at full price on their own.${e.note ? ` ${e.note}` : ""}`);
    } else if (e.type === "redeem") {
      const key = keyFor(e.matchDay);
      const p = data.proposals.find((x) => x.fanId === e.fanId && x.matchKey === key && x.status === "sent" && x.code && !x.code.redeemedAt);
      if (!p || !p.code) {
        log.push(`${e.fanId} would have come back with a code, but none was sent. The cart stays open.`);
        continue;
      }
      if (now.getTime() > new Date(p.code.expiresAt).getTime()) {
        log.push(`${e.fanId} tried code ${p.code.code}, but it had expired. The cart stays open.`);
        continue;
      }
      p.code.redeemedAt = now.toISOString();
      data.redemptions.push({ teamId: TEAM, fanId: e.fanId, code: p.code.code, at: now.toISOString() });
      recordPurchase(e.fanId, key, "code");
      log.push(`${e.fanId} used code ${p.code.code} (${p.code.discountPct}% off) and bought.${e.note ? ` ${e.note}` : ""}`);
    } else if (e.type === "consent") {
      const profile = data.profiles[`${TEAM}|${e.fanId}`];
      if (profile) profile.consent[e.channel] = e.value;
      log.push(`${e.fanId} ${e.value ? "opted in to" : "opted out of"} ${e.channel}.${e.note ? ` ${e.note}` : ""}`);
    }
  }
  return log;
}

export interface Dataset {
  label: string;
  /** One export per day. Static datasets have a single day. */
  days: TimelineDay[];
  identities: FanIdentity[];
}

/** Which day of the dataset the demo clock is on. */
export function currentDay(simulatedHours: number, dataset: Dataset): TimelineDay {
  const day = Math.min(Math.floor(simulatedHours / 24), dataset.days.length - 1);
  return dataset.days[day]!;
}

/**
 * Moves the demo clock and runs the engine, exactly like the daily job would.
 * nextDay: jump to the next 9 am pull, apply what fans did overnight, run.
 * advanceHours: move forward within the same day, rerun the same export.
 */
export async function advanceAndRun(
  store: Store,
  dataset: Dataset,
  opts: { nextDay?: boolean; advanceHours?: number; copyWriter?: CopyWriter },
): Promise<{ ok: true; run: RunRecord; day: number } | { ok: false; errors: string[] }> {
  const dayBefore = Math.floor(store.read().simulatedHours / 24);
  if (opts.nextDay) {
    if (dayBefore + 1 >= dataset.days.length) return { ok: false, errors: ["That was the last day of this dataset. Reset to start over."] };
    store.update((d) => void (d.simulatedHours = (dayBefore + 1) * 24));
  } else if (opts.advanceHours) {
    const advance = Math.max(0, Math.min(23, opts.advanceHours));
    store.update((d) => void (d.simulatedHours += Math.min(advance, (dayBefore + 1) * 24 - 1 - d.simulatedHours)));
  }

  const data = store.read();
  const today = currentDay(data.simulatedHours, dataset);
  const now = new Date(new Date(data.clockStart).getTime() + data.simulatedHours * HOUR);
  const pendingBefore = new Set(data.proposals.filter((p) => p.status === "pending_review").map((p) => p.id));
  const lines: string[] = opts.nextDay ? store.update((d) => applyDayEvents(d, today.events, now)) : [];
  const hoursSinceExport = data.simulatedHours - today.day * 24;
  const run = await runEngine({ rows: today.rows, identities: dataset.identities, now, store, copyWriter: opts.copyWriter, hoursSinceExport });

  if (dataset.days.length > 1) {
    const prevIds = new Set(today.day > 0 ? dataset.days[today.day - 1]!.rows.map((r) => r.cartId) : []);
    const fresh = today.rows.filter((r) => !prevIds.has(r.cartId)).length;
    const c = run.counts;
    lines.unshift(
      `${hoursSinceExport ? `Rerun at +${hoursSinceExport} hrs` : "9 am pull"}: ${today.rows.length} carts in the export${today.day > 0 && !hoursSinceExport ? `, ${fresh} new since yesterday` : ""}.`,
    );
    const expired = store.read().proposals.filter((p) => pendingBefore.has(p.id) && p.status === "expired");
    if (expired.length) lines.push(`Expired before anyone reviewed them: ${expired.map((p) => p.fanId).join(", ")}.`);
    lines.push(`Run: ${c.offer ?? 0} new offers, ${c.defer ?? 0} deferred, ${c.hold ?? 0} held, ${c.skip ?? 0} skipped.`);
    store.update((d) => void d.dayLog.push({ day: today.day, at: now.toISOString(), lines }));
  }
  return { ok: true, run, day: today.day };
}
