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
  too_fresh: "Cart too fresh",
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

/** "Home match (in 18 days)" -> "18 days"; a played match says so. */
export function countdown(match: string | undefined): string {
  if (!match) return "";
  if (/played/i.test(match)) return "Played";
  const m = /in (\d+) day/.exec(match);
  return m ? `${m[1]} day${m[1] === "1" ? "" : "s"}` : "";
}

export const isGuest = (row: RawCartRow | undefined) => !!row && /^guest/i.test(row.fanId);

/** Where the cart started, and whether it was a guest checkout. */
export function cartSource(row: RawCartRow | undefined): string {
  if (!row) return "";
  return `${row.source}${isGuest(row) ? ", guest" : ""}`;
}

/** Why a cart is folded into another cart's offer. */
export function coverNote(row: RawCartRow | undefined, id: string): string {
  return isGuest(row) ? `${id} ${row!.source}, guest checkout matched by email` : `${id} ${row?.source ?? ""}, same fan and match`;
}

/** First sentence as the headline, the rest as the explanation. */
export function splitReason(reason: string | undefined): { head: string; rest: string } {
  if (!reason) return { head: "", rest: "" };
  const i = reason.indexOf(". ");
  return i < 0 ? { head: reason, rest: "" } : { head: reason.slice(0, i + 1), rest: reason.slice(i + 2) };
}

/** A cart in the list, shaped like a ticket stub: cart, where it started, fan, days to the match. */
export function Stub({
  id,
  row,
  fanId,
  line,
  tone,
  covered,
  flag,
  on,
  onPick,
}: {
  id: string;
  row: RawCartRow | undefined;
  fanId: string | null;
  line: React.ReactNode;
  tone: string;
  covered: { id: string; row: RawCartRow | undefined }[];
  flag?: "due" | "changed" | "watch" | null;
  on: boolean;
  onPick: () => void;
}) {
  return (
    <button className={`stub ${on ? "on" : ""}`} onClick={onPick} aria-current={on}>
      <span className="stub-top">
        <b className="cid">{id}</b>
        {row && <span className="src">{cartSource(row)}</span>}
        {flag && <i className={`flag ${flag}`} title={flag === "due" ? "Follow up due" : flag === "changed" ? "Changed since proposed" : "Watching"} />}
        <span className="cd">{countdown(row?.match)}</span>
      </span>
      <span className="stub-fan">
        {fanId ?? "No fan ID"}
        {row?.section ? `, ${row.section}` : ""}
        {row?.seats ? `, ${row.seats} seat${row.seats === "1" ? "" : "s"}` : ""}
      </span>
      <span className="stub-what">
        <i className={`dot m-${tone}`} aria-hidden />
        {line}
      </span>
      {covered.map((c) => (
        <span className="stub-sub" key={c.id}>{coverNote(c.row, c.id)}</span>
      ))}
    </button>
  );
}

/** Highlights the code placeholder so the marketer sees where the fan's code goes. */
function withCode(text: string) {
  return text.split(/(\{\{CODE\}\}|[A-Z]{2}-[A-Z0-9]{4,})/).map((part, i) =>
    /^\{\{CODE\}\}$|^[A-Z]{2}-[A-Z0-9]{4,}$/.test(part) ? (
      <span className="code-chip" key={i}>{part === "{{CODE}}" ? "Fan's code" : part}</span>
    ) : (
      part
    ),
  );
}

/** The message exactly as it will reach the fan: an email, a phone notification, or a sales task. */
export function MessagePreview({
  channel,
  team,
  to,
  subject,
  body,
  label,
  editing,
  onSubject,
  onBody,
}: {
  channel: OfferDecision["channel"];
  team: string;
  to: string;
  subject: string;
  body: string;
  label: string;
  editing?: boolean;
  onSubject?: (s: string) => void;
  onBody?: (s: string) => void;
}) {
  const text = editing ? <textarea value={body} onChange={(e) => onBody?.(e.target.value)} aria-label="Message" /> : <p className="mp-body">{withCode(body)}</p>;
  if (channel === "push") {
    return (
      <div className="mp mp-push">
        <div className="mp-meta"><span>Push to {to}</span><span>{label}</span></div>
        <div className="phone">
          <div className="notif">
            <span className="app-icon" aria-hidden>{team.slice(0, 1)}</span>
            <div>
              <span className="notif-app">{team}</span>
              {text}
            </div>
            <span className="notif-when">now</span>
          </div>
        </div>
      </div>
    );
  }
  if (channel === "sales_rep") {
    return (
      <div className="mp mp-task">
        <div className="mp-meta"><span>Task for the sales queue</span><span>{label}</span></div>
        <div className="mp-pad">{text}</div>
      </div>
    );
  }
  return (
    <div className="mp mp-email">
      <div className="mp-meta"><span>Email to {to}</span><span>{label}</span></div>
      <div className="mp-brand">{team}</div>
      <div className="mp-pad">
        {editing ? <input value={subject} onChange={(e) => onSubject?.(e.target.value)} aria-label="Subject" /> : <p className="mp-subject">{subject}</p>}
        {text}
      </div>
    </div>
  );
}
