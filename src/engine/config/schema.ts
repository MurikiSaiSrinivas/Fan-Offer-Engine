// Team config schema. Every number the rules use lives in a team config and is
// validated here when configs load. A bad config fails loudly at startup
// instead of quietly sending wrong offers.

import { z } from "zod";
import { HARD_LIMITS } from "../guardrails/limits";

const pct = z.number().min(0).max(100);
const wholePct = z.number().int().min(1).max(HARD_LIMITS.maxDiscountPct);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a #RRGGBB color");

/**
 * One discount band: fans in a slow section, far enough from the match.
 * Days are whole days until the match. maxDaysOut null means no upper limit.
 * soldBelowPct is exclusive: 60 means "under 60% sold".
 * Anything not covered by a band gets no discount.
 */
export const DiscountBandSchema = z
  .object({
    minDaysOut: z.number().int().min(0),
    maxDaysOut: z.number().int().min(0).nullable(),
    soldFromPct: pct.default(0),
    soldBelowPct: pct,
    discountPct: wholePct,
  })
  .refine((b) => b.maxDaysOut === null || b.maxDaysOut >= b.minDaysOut, {
    message: "maxDaysOut must be at least minDaysOut",
  })
  .refine((b) => b.soldBelowPct > b.soldFromPct, { message: "soldBelowPct must be above soldFromPct" });

export const TeamConfigSchema = z
  .object({
    teamId: z.string().min(1),
    displayName: z.string().min(1),
    /** Labels this team appears under in the ticketing export. */
    exportLabels: z.array(z.string().min(1)).min(1),
    /** Sends stay off until a team's data sync and consent import are verified. */
    enabled: z.boolean(),
    disabledReason: z.string().optional(),
    rulesetVersion: z.string().min(1),

    thresholds: z.object({
      /** Defer carts younger than this; fans often finish on their own. */
      staleAfterHours: z.number().positive(),
      /** Skip carts older than this; intent has faded. */
      intentFadedAfterHours: z.number().positive(),
      /** Skip if the match starts sooner than this. */
      minHoursBeforeMatch: z.number().min(0),
      /** At most one offer per fan in this window, across all triggers. */
      frequencyCapDays: z.number().int().positive(),
      /** At or above: seats sell at full price, never discount. */
      highDemandSoldPct: pct,
      /** Below: empty seats are the real cost. */
      lowDemandSoldPct: pct,
      /** No discount closer to the match than this (no reward for late buyers). */
      minDaysOutForDiscount: z.number().int().min(1),
      /** Last purchase older than this makes a fan lapsed. */
      lapsedAfterDays: z.number().int().positive(),
      /** Lifetime tickets at or above this, or a season pass, makes a fan VIP. */
      vipLifetimeTickets: z.number().int().positive(),
      /** Active fans with at least this many tickets and no season pass get a plan pitch call. Must be below vipLifetimeTickets. */
      planUpsellMinTickets: z.number().int().positive(),
      /** A plan pitch is a long conversation: only with at least this many days before the match. */
      planUpsellMinDaysOut: z.number().int().min(0),
      /** VIP carts at or above this go to the salesperson. */
      vipCartValueCents: z.number().int().positive(),
      /** Shop spend at or above this unlocks the merch add-on. */
      merchMinShopSpendCents: z.number().int().positive(),
    }),

    discounts: z.object({
      /** Highest discount the engine proposes on its own. Marketers may go up to the hard limit. */
      autoMaxPct: wholePct,
      /** Most a single order can save, in cents. Big carts get a smaller percentage. */
      maxDiscountCents: z.number().int().positive(),
      bands: z.array(DiscountBandSchema),
    }),

    antiGaming: z.object({
      /** At most one win back discount per fan in this window. */
      discountCooldownDays: z.number().int().positive(),
      /** Promo codes expire this long after sending. */
      codeExpiryHours: z.number().int().positive(),
      /** A fan who converted on a past code gets no new code within this window. */
      repeatConverterCooldownDays: z.number().int().positive(),
    }),

    offers: z.object({
      merchAddOnItem: z.string().min(1),
      /** Thank you for regulars in slow sections. Costs little, is not a price cut. */
      loyaltyPerk: z.string().min(1),
    }),

    experiment: z.object({
      /** Share of offers held back (not sent) to measure the lift against. 0 turns it off. */
      holdoutPct: z.number().int().min(0).max(50),
    }),

    runGuards: z.object({
      /** Halt a run that proposes more than this; likely an upstream data problem. */
      maxProposalsPerRun: z.number().int().positive(),
      /** Warn when more than this share of proposals carry a discount. */
      maxDiscountShare: z.number().min(0).max(1),
    }),

    /** How the club sounds in every fan message: the AI and the template both follow it. */
    voice: z.object({
      /** Short name fans use, e.g. "Seawolves". */
      nickname: z.string().min(1),
      /** Opening line of an email, e.g. "Hi there,". No names: the export has none. */
      greeting: z.string().min(1),
      /** Closing of an email, e.g. "See you at the match, the Seawolves ticket team". */
      signOff: z.string().min(1),
      /** One line on tone for the AI writer. */
      tone: z.string().min(1),
    }),

    theme: z.object({
      primary: hexColor,
      accent: hexColor,
    }),
  })
  .superRefine((c, ctx) => {
    const t = c.thresholds;
    if (t.planUpsellMinTickets >= t.vipLifetimeTickets) {
      ctx.addIssue({ code: "custom", path: ["thresholds"], message: "planUpsellMinTickets must be below vipLifetimeTickets" });
    }
    if (t.lowDemandSoldPct >= t.highDemandSoldPct) {
      ctx.addIssue({ code: "custom", path: ["thresholds"], message: "lowDemandSoldPct must be below highDemandSoldPct" });
    }
    if (t.staleAfterHours >= t.intentFadedAfterHours) {
      ctx.addIssue({ code: "custom", path: ["thresholds"], message: "staleAfterHours must be below intentFadedAfterHours" });
    }
    if (!c.enabled && !c.disabledReason) {
      ctx.addIssue({ code: "custom", path: ["disabledReason"], message: "a disabled team needs a disabledReason" });
    }

    c.discounts.bands.forEach((b, i) => {
      const path = ["discounts", "bands", i];
      if (b.discountPct > c.discounts.autoMaxPct) {
        ctx.addIssue({ code: "custom", path, message: `band discount ${b.discountPct}% exceeds autoMaxPct ${c.discounts.autoMaxPct}%` });
      }
      if (b.minDaysOut < t.minDaysOutForDiscount) {
        ctx.addIssue({ code: "custom", path, message: `band starts at ${b.minDaysOut} days, below minDaysOutForDiscount ${t.minDaysOutForDiscount}` });
      }
      if (b.soldBelowPct > t.lowDemandSoldPct) {
        ctx.addIssue({ code: "custom", path, message: `band reaches ${b.soldBelowPct}% sold, above lowDemandSoldPct ${t.lowDemandSoldPct}` });
      }
    });

    // No two bands may cover the same (days, sold %) spot, so every cart maps to at most one discount.
    const bands = c.discounts.bands;
    for (let i = 0; i < bands.length; i++) {
      for (let j = i + 1; j < bands.length; j++) {
        const a = bands[i]!;
        const b = bands[j]!;
        const aMax = a.maxDaysOut ?? Infinity;
        const bMax = b.maxDaysOut ?? Infinity;
        const daysOverlap = a.minDaysOut <= bMax && b.minDaysOut <= aMax;
        const soldOverlap = a.soldFromPct < b.soldBelowPct && b.soldFromPct < a.soldBelowPct;
        if (daysOverlap && soldOverlap) {
          ctx.addIssue({ code: "custom", path: ["discounts", "bands", j], message: `band ${j} overlaps band ${i}` });
        }
      }
    }
  });

export type TeamConfig = z.infer<typeof TeamConfigSchema>;
export type DiscountBand = z.infer<typeof DiscountBandSchema>;
