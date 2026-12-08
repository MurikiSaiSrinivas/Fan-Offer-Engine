import { teamIdForExportLabel } from "../config";
import { matchGuests } from "../ingest/identity";
import { mergeIntoCandidates } from "../ingest/merge";
import { normalizeCart } from "../ingest/normalize";
import { buildFanDirectory } from "../ingest/profiles";
import type { FanIdentity, RawCartRow } from "../model/types";
import type { Trigger, TriggerOutput } from "./trigger";

export interface StaleCartInput {
  rows: RawCartRow[];
  identities: FanIdentity[];
  teamIdForLabel?: (label: string) => string | null;
  /** Hours since the export was taken. Ages every cart, for rerunning an old export. */
  hoursSinceExport?: number;
  /** When the export was taken. Makes match ids stable across daily exports. */
  exportedAt?: Date;
}

export const staleCartTrigger: Trigger<StaleCartInput> = {
  id: "stale_cart",
  detect({ rows, identities, teamIdForLabel = teamIdForExportLabel, hoursSinceExport = 0, exportedAt }): TriggerOutput {
    const normalized = rows
      .map((r) => normalizeCart(r, teamIdForLabel, exportedAt))
      .map((c) => (hoursSinceExport && c.abandonedHoursAgo !== null ? { ...c, abandonedHoursAgo: c.abandonedHoursAgo + hoursSinceExport } : c));
    const matched = matchGuests(normalized, identities);
    const directory = buildFanDirectory(matched);
    const { candidates, issues } = mergeIntoCandidates("stale_cart", matched, directory);
    return { candidates, issues, inputRows: rows.length };
  },
};
