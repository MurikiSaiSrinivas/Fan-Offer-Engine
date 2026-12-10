import type { z } from "zod";
import type { TeamConfigSchema } from "../schema";

// Seattle Seawolves. Starting values agreed in planning (2026-12-07); tune with real results.
export const seawolves = {
  teamId: "seawolves",
  displayName: "Seattle Seawolves",
  exportLabels: ["Seawolves"],
  enabled: true,
  rulesetVersion: "2026-12-07.1",

  thresholds: {
    staleAfterHours: 2,
    intentFadedAfterHours: 168, // 7 days
    minHoursBeforeMatch: 24,
    frequencyCapDays: 7,
    highDemandSoldPct: 85,
    lowDemandSoldPct: 60,
    minDaysOutForDiscount: 7,
    lapsedAfterDays: 180,
    vipLifetimeTickets: 20,
    planUpsellMinTickets: 12, // 12 to 19 tickets, no pass: pitch a plan
    planUpsellMinDaysOut: 7, // closer than this, finish the cart with a quick nudge instead
    vipCartValueCents: 30_000, // $300
    merchMinShopSpendCents: 5_000, // $50
  },

  discounts: {
    autoMaxPct: 10,
    maxDiscountCents: 4_000, // $40 per order
    bands: [
      // Risk based: the closer the match, the more likely a slow section seat stays empty.
      // 30+ days out there is still time to sell at full price, so no band. Under 7 days: none, so fans are not taught to wait.
      { minDaysOut: 7, maxDaysOut: 13, soldFromPct: 0, soldBelowPct: 60, discountPct: 10 },
      { minDaysOut: 14, maxDaysOut: 29, soldFromPct: 0, soldBelowPct: 60, discountPct: 5 },
    ],
  },

  antiGaming: {
    discountCooldownDays: 90,
    codeExpiryHours: 72,
    repeatConverterCooldownDays: 180,
  },

  offers: {
    merchAddOnItem: "Matchday scarf",
    loyaltyPerk: "a matchday scarf on us at the gate",
  },

  experiment: {
    // Off for the demo so the 8 sample carts stay readable. Production starts around 10.
    holdoutPct: 0,
  },

  runGuards: {
    maxProposalsPerRun: 200,
    maxDiscountShare: 0.5,
  },

  voice: {
    nickname: "Seawolves",
    greeting: "Hi there,",
    signOff: "See you at the match,\nThe Seawolves ticket team",
    tone: "Warm and proud of the club, like a friendly box office that is glad to see you. Plain words, short sentences.",
  },

  theme: {
    primary: "#002B5C", // navy
    accent: "#65B446", // green
  },
} satisfies z.input<typeof TeamConfigSchema>;
