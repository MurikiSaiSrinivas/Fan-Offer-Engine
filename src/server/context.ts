import path from "node:path";
import sampleIdentities from "../../data/fan_identities.sample.json";
import sampleRows from "../../data/stale_carts.sample.json";
import testHistory from "../../data/test_history.json";
import testIdentities from "../../data/test_identities.json";
import testRows from "../../data/test_carts.json";
import timeline from "../../data/timeline.json";
import { currentDay, type Dataset, type TimelineDay } from "../engine/timeline";
import { copyWriterFromEnv } from "../adapters/copy/openai";
import { outboxDelivery } from "../adapters/delivery";
import { matchKeyFor } from "../engine/ingest/normalize";
import type { FanIdentity, RawCartRow } from "../engine/model/types";
import { jsonFileStore } from "../store/jsonStore";
import type { StoreData } from "../store/types";

export const store = jsonFileStore(path.join(process.cwd(), ".data", "store.json"));
// Messages are written to the store's outbox by approveProposal; real email and push plug in here.
export const delivery = outboxDelivery(() => {});

interface SeedHistory {
  contacts: { fanId: string; daysAgo: number; discountPct: number | null }[];
  redemptions: { fanId: string; daysAgo: number }[];
  purchases: { fanId: string; matchDays: number }[];
}

const single = (rows: unknown): TimelineDay[] => [{ day: 0, story: [], rows: rows as RawCartRow[], events: [] }];

/**
 * The test carts with Season Pass forced to one value for every fan, so the
 * same carts can be compared with and without a pass. The written expectations
 * only fit the original data, so they are replaced with what was changed.
 */
export function withSeasonPass(rows: RawCartRow[], value: "Yes" | "No"): RawCartRow[] {
  return rows.map((r) => ({
    ...r,
    seasonPass: value,
    scenario: `Season pass set to ${value} for every fan (originally ${r.seasonPass}). ${(r.scenario ?? "").split(" | Expected: ")[0]}`,
  }));
}

export const DATASETS: Record<string, Dataset & { history?: SeedHistory }> = {
  sample: { label: "Challenge sample (8 carts)", days: single(sampleRows), identities: sampleIdentities as FanIdentity[] },
  timeline: { label: "Timeline: one week (8 daily pulls)", days: (timeline as { days: TimelineDay[] }).days, identities: [] },
  test: { label: "Test scenarios (58 carts)", days: single(testRows), identities: testIdentities as FanIdentity[], history: testHistory as SeedHistory },
  pass_yes: { label: "Test carts, every fan has a season pass", days: single(withSeasonPass(testRows as RawCartRow[], "Yes")), identities: testIdentities as FanIdentity[], history: testHistory as SeedHistory },
  pass_no: { label: "Test carts, no fan has a season pass", days: single(withSeasonPass(testRows as RawCartRow[], "No")), identities: testIdentities as FanIdentity[], history: testHistory as SeedHistory },
};

export const currentDataset = () => DATASETS[store.read().dataset] ?? DATASETS.sample!;
export { currentDay };

/** Day 0 of the demo: today at 9 am, when the daily pull runs. */
export function dayZero(): Date {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  return d;
}

/** Past contacts, redemptions and purchases a dataset starts with, placed relative to now. */
export function seedHistory(d: StoreData, history: SeedHistory | undefined, now: Date) {
  if (!history) return;
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  for (const c of history.contacts) d.contacts.push({ teamId: "seawolves", fanId: c.fanId, proposalId: "seed", channel: "email", at: ago(c.daysAgo), discountPct: c.discountPct });
  for (const r of history.redemptions) d.redemptions.push({ teamId: "seawolves", fanId: r.fanId, code: "SEED", at: ago(r.daysAgo) });
  for (const p of history.purchases) d.purchases[`seawolves|${p.fanId}|${matchKeyFor("seawolves", p.matchDays, now)}`] = ago(0);
}

/** AI copy when OPENAI_API_KEY is set, template copy otherwise. */
export const copyWriter = copyWriterFromEnv() ?? undefined;

/** Demo clock: day 0 at 9 am plus the simulated hours. Deterministic, so a demo replays the same way. */
export const demoNow = () => {
  const d = store.read();
  return new Date(new Date(d.clockStart).getTime() + d.simulatedHours * 3_600_000);
};
