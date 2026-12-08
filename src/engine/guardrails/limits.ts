// Hard limits. These are business laws, not tunable rules: no team config can
// loosen them. The config schema rejects anything above them, and later
// phases enforce them again at approval and at send time.

export const HARD_LIMITS = {
  /** Promo codes are capped at 15% off, including marketer edits. */
  maxDiscountPct: 15,
  /** Every promo code is single use and bound to one fan and one match. */
  promoCodesSingleUse: true,
  /** One proposal per team + trigger + fan + subject, ever. */
  oneProposalPerKey: true,
  /** Unknown consent is treated as no. */
  unknownConsentMeansNo: true,
} as const;
