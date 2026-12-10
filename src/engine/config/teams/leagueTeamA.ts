import type { z } from "zod";
import type { TeamConfigSchema } from "../schema";
import { seawolves } from "./seawolves";

// A league team still onboarding. Same starting rules as the Seawolves, but
// sends stay off until its shop data sync and consent import are verified.
// Turning it on later is a config change: enabled true, remove disabledReason.
export const leagueTeamA = {
  ...seawolves,
  teamId: "league-team-a",
  displayName: "League team (onboarding)",
  exportLabels: ["League team (onboarding)"],
  enabled: false,
  disabledReason: "Team is still onboarding: shop data not synced and consent import not verified.",
  voice: {
    nickname: "League Team A",
    greeting: "Hi there,",
    signOff: "See you at the match,\nThe ticket team",
    tone: "Friendly and plain.",
  },
  theme: {
    primary: "#3A3F47",
    accent: "#8A939E",
  },
} satisfies z.input<typeof TeamConfigSchema>;
