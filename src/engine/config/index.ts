// Loads and validates every team config once. Any invalid config throws with
// every problem listed, so a bad edit can never reach a run.

import { TeamConfigSchema, type TeamConfig } from "./schema";
import { leagueTeamA } from "./teams/leagueTeamA";
import { seawolves } from "./teams/seawolves";

/** Register a new team by adding its config here. */
const RAW_CONFIGS: unknown[] = [seawolves, leagueTeamA];

export class ConfigError extends Error {}

export function loadTeamConfigs(raw: unknown[] = RAW_CONFIGS): Map<string, TeamConfig> {
  const configs = new Map<string, TeamConfig>();
  const labels = new Map<string, string>();
  const problems: string[] = [];

  raw.forEach((r, i) => {
    const parsed = TeamConfigSchema.safeParse(r);
    if (!parsed.success) {
      const name = (r as { teamId?: string })?.teamId ?? `config #${i}`;
      for (const issue of parsed.error.issues) problems.push(`${name}: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
      return;
    }
    const c = parsed.data;
    if (configs.has(c.teamId)) problems.push(`${c.teamId}: duplicate teamId`);
    for (const label of c.exportLabels) {
      const owner = labels.get(label);
      if (owner) problems.push(`${c.teamId}: export label "${label}" already belongs to ${owner}`);
      labels.set(label, c.teamId);
    }
    configs.set(c.teamId, c);
  });

  if (problems.length) throw new ConfigError(`Invalid team config:\n- ${problems.join("\n- ")}`);
  return configs;
}

let cache: Map<string, TeamConfig> | null = null;

export function teamConfigs(): Map<string, TeamConfig> {
  cache ??= loadTeamConfigs();
  return cache;
}

export function getTeamConfig(teamId: string): TeamConfig | undefined {
  return teamConfigs().get(teamId);
}

/** Maps the team label in the ticketing export to a team id. Unknown labels return null. */
export function teamIdForExportLabel(label: string): string | null {
  for (const c of teamConfigs().values()) {
    if (c.exportLabels.includes(label.trim())) return c.teamId;
  }
  return null;
}

export type { TeamConfig } from "./schema";
