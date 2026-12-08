// The eligibility gates. Holds come first (if our own data or setup is wrong,
// nothing after can be trusted), then permanent skips, then deferral last.

import { notCheckable, pass, stop, type Gate } from "./gate";

const DAY_MS = 86_400_000;

export const teamEnabled: Gate = {
  id: "team_enabled",
  label: "Team enabled",
  outcome: "hold",
  description: "Teams still onboarding are held until their data and consent are verified.",
  fieldsUsed: ["Team"],
  check: (_c, { team }) => (team.enabled ? pass() : stop(team.disabledReason ?? "Team sends are turned off.")),
};

export const criticalData: Gate = {
  id: "critical_data",
  label: "Critical data present",
  outcome: "hold",
  description: "Match date, section sold %, abandoned time and lifetime tickets are needed to decide.",
  fieldsUsed: ["Match", "Section Sold %", "Abandoned", "Lifetime Tickets"],
  check: (c) => {
    const missing = c.dataGaps.filter((g) => g.critical);
    return missing.length
      ? stop(`Missing data needed to decide: ${missing.map((g) => `${g.field} ("${g.raw}")`).join(", ")}.`)
      : pass();
  },
};

export const matchTiming: Gate = {
  id: "match_timing",
  label: "Match far enough away",
  outcome: "skip",
  description: "Skip matches already played or starting too soon for a message to help.",
  fieldsUsed: ["Match"],
  check: (c, { team }) => {
    const days = c.primary.daysUntilMatch!;
    if (days < 0) return stop(`Match was played ${Math.abs(days)} day${days === -1 ? "" : "s"} ago. Win back for a past match makes no sense.`);
    if (days * 24 < team.thresholds.minHoursBeforeMatch) {
      return stop(`Match starts within ${team.thresholds.minHoursBeforeMatch} hrs; a message would land too late.`);
    }
    return pass(`Match in ${days} days.`);
  },
};

export const alreadyBought: Gate = {
  id: "already_bought",
  label: "Not already bought",
  outcome: "skip",
  description: "Never message a fan who completed the purchase another way.",
  fieldsUsed: [],
  check: (c, { history }) => {
    const bought = history.purchasedSinceAbandon(c.teamId, c.fanId, c.primary.matchKey);
    if (bought === null) return notCheckable("No order data available. Production checks orders here and again at send time.");
    return bought ? stop("Fan already bought tickets for this match.") : pass("No purchase since the cart was abandoned.");
  },
};

export const consentGate: Gate = {
  id: "consent",
  label: "Has a consented channel",
  outcome: "skip",
  description: "Email or push opt in required. Unknown counts as no.",
  fieldsUsed: ["Email Opt-In", "Push Opt-In"],
  check: (c) =>
    c.profile.consent.email === true || c.profile.consent.push === true
      ? pass()
      : stop("Fan has not opted in to email or push."),
};

export const alreadyProposed: Gate = {
  id: "already_proposed",
  label: "Not already proposed",
  outcome: "skip",
  description: "One proposal per team, trigger, fan and match, ever. A rejected proposal stays rejected.",
  fieldsUsed: ["Fan ID", "Match"],
  check: (c, { history }) => {
    const p = history.proposalFor(c.idempotencyKey);
    return p ? stop(`An offer for this fan and match already exists (${p.id}, ${p.status}).`) : pass("No earlier proposal.");
  },
};

export const frequencyCap: Gate = {
  id: "frequency_cap",
  label: "Not contacted recently",
  outcome: "skip",
  description: "At most one offer per fan per frequency window, across all triggers.",
  fieldsUsed: ["Fan ID"],
  check: (c, { team, now, history }) => {
    const last = history.lastContactAt(c.teamId, c.fanId);
    const capDays = team.thresholds.frequencyCapDays;
    if (last && now.getTime() - last.getTime() < capDays * DAY_MS) {
      return stop(`Fan already received an offer in the last ${capDays} days.`);
    }
    return pass(last ? "Last contact was outside the window." : "No earlier contact.");
  },
};

export const intentFaded: Gate = {
  id: "intent_faded",
  label: "Intent still fresh",
  outcome: "skip",
  description: "A cart abandoned too long ago is no longer a signal.",
  fieldsUsed: ["Abandoned"],
  check: (c, { team }) =>
    c.hoursSinceLatestActivity > team.thresholds.intentFadedAfterHours
      ? stop(`Latest activity was ${Math.round(c.hoursSinceLatestActivity / 24)} days ago; intent has faded.`)
      : pass(),
};

export const tooFresh: Gate = {
  id: "too_fresh",
  label: "Cart old enough to nudge",
  outcome: "defer",
  description: "Fans often finish on their own; wait before nudging.",
  fieldsUsed: ["Abandoned"],
  check: (c, { team }) => {
    const wait = team.thresholds.staleAfterHours;
    const h = c.hoursSinceLatestActivity;
    return h < wait ? stop(`Latest cart is ${h} hr old. Recheck after ${wait} hrs.`) : pass(`Latest cart is ${h} hrs old.`);
  },
};
