"use client";

import { useEffect, useRef, useState } from "react";
import type { OfferDecision, RawCartRow } from "@/engine/model/types";

export const OFFER_LABEL: Record<OfferDecision["offerType"], string> = {
  promo_code: "Promo code",
  reminder: "Reminder",
  merch_addon: "Reminder + merch",
  loyalty_perk: "Loyalty perk",
  sales_task: "Salesperson call",
};

export const OUTCOME_LABEL = { hold: "Held", defer: "Deferred", skip: "Skipped", offer: "To review" } as const;

export const STAGE_LABEL = {
  first_time_buyer: "First time buyer",
  active: "Active fan",
  lapsed: "Lapsed fan",
  vip: "VIP",
  unknown: "History unknown",
} as const;

/** Short reason for the queue row, by rule id. */
export const RULE_SHORT: Record<string, string> = {
  team_enabled: "Team still onboarding",
  critical_data: "Missing key data",
  match_timing: "Match played or too close",
  already_bought: "Already bought",
  consent: "No opt in",
  already_proposed: "Already proposed",
  frequency_cap: "Contacted in the last 7 days",
  intent_faded: "Cart over 7 days old",
  too_fresh: "Too fresh, rechecked next run",
  one_offer_per_fan: "Waits behind a nearer match",
  unidentified_guest: "Guest we cannot identify",
  unknown_team: "Team not set up",
  profile_not_loaded: "Fan profile missing",
  conflicting_fan_data: "Rows disagree",
  hard_limits: "Broke a hard limit",
};

export function offerTitle(o: OfferDecision): string {
  if (o.offerType === "sales_task" && o.ruleId === "plan_upsell") return "Call: ticket plan";
  return o.offerType === "promo_code" ? `${o.discountPct}% code` : OFFER_LABEL[o.offerType];
}

export function channelLabel(c: OfferDecision["channel"]): string {
  return c === "sales_rep" ? "sales queue" : c;
}

/** "Home match vs Austin (in 21 days)" -> "vs Austin, in 21 days"; "Home match (in 18 days)" stays readable. */
export function shortMatch(label: string): string {
  const m = label.match(/^(.*?)\s*\((.*)\)$/);
  if (!m) return label;
  const name = m[1]!.replace(/^Home match vs /, "vs ") || "Match";
  return `${name}, ${m[2]}`;
}

export function expiresIn(expiresAt: string, now: number): string {
  const hrs = Math.round((new Date(expiresAt).getTime() - now) / 3_600_000);
  if (hrs <= 0) return "expired";
  return hrs >= 48 ? `${Math.round(hrs / 24)} days left` : `${hrs} hrs left`;
}

export function OfferPill({ type, children }: { type: OfferDecision["offerType"] | null; children: React.ReactNode }) {
  return <span className={`pill pill-${type ?? "none"}`}>{children}</span>;
}

/** Test datasets only: what the row tests and what should happen. */
export function Scenario({ cart }: { cart: RawCartRow | undefined }) {
  if (!cart?.scenario) return null;
  const [what, expected] = cart.scenario.split(" | Expected: ");
  return (
    <p className="scenario">
      <b>Test {cart.cartId}.</b> {what}
      {expected && <span className="expected"> Expected: {expected}</span>}
    </p>
  );
}

/** The fan type with a "?" that explains why this fan has it, and how fans are sorted. */
export function FanType({ stage, why, rules }: { stage: keyof typeof STAGE_LABEL; why?: string; rules: { stage: string; rule: string }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <span className="fantype" ref={ref}>
      {STAGE_LABEL[stage]}
      <button className="info" aria-expanded={open} aria-label={`Why ${STAGE_LABEL[stage].toLowerCase()}?`} onClick={() => setOpen(!open)}>?</button>
      {open && (
        <span className="pop" role="dialog">
          {why && <span className="pop-why">{why}</span>}
          <span className="pop-title">How fans are sorted, checked in this order</span>
          <ol>
            {rules.map((r) => (
              <li key={r.stage} className={r.stage === stage ? "this" : ""}>{r.rule}</li>
            ))}
          </ol>
          <span className="pop-foot">The first rule that fits wins, so a season pass holder is VIP even if they have not bought in a year.</span>
        </span>
      )}
    </span>
  );
}
