"use client";

import { useEffect, useState } from "react";
import type { CellMap } from "@/engine/matrix";
import type { Decision, FieldName, OfferDecision, RawCartRow } from "@/engine/model/types";
import { shortMatch } from "./shared";

const STAGES = [
  ["first_time_buyer", "First time buyer"],
  ["lapsed", "Lapsed"],
  ["active", "Active"],
  ["vip", "VIP"],
  ["unknown", "History unknown"],
] as const;
const SOLD = [
  ["lt40", "Slow: under 40% sold"],
  ["40to60", "Slow: 40 to 60% sold"],
  ["60to85", "Selling: 60 to 85%"],
  ["85plus", "Fast: 85%+ sold"],
  ["missing", "Missing"],
] as const;
const DAYS = [
  ["30plus", "30+"],
  ["14to29", "14 to 29"],
  ["7to13", "7 to 13"],
  ["lt7", "Under 7"],
] as const;

const cache = new Map<string, CellMap>();

/** The rules grid for this cart, with the cell it lands in lit. */
function WhereItLands({ cartId, fanId, actual }: { cartId: string; fanId: string | null; actual?: OfferDecision }) {
  const key = `${cartId}|${fanId}`;
  const [map, setMap] = useState<CellMap | null>(cache.get(key) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (cache.has(key)) return setMap(cache.get(key)!);
    let live = true;
    fetch(`/api/cellmap?cartId=${encodeURIComponent(cartId)}&fanId=${encodeURIComponent(fanId ?? "")}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m: CellMap | null) => {
        if (!live) return;
        if (!m) return setFailed(true);
        cache.set(key, m);
        setMap(m);
      });
    return () => void (live = false);
  }, [key, cartId, fanId]);

  if (failed) return <p className="map-loading">This cart is missing data the grid needs.</p>;
  if (!map) return <p className="map-loading">Loading the rules grid</p>;
  const stageAt = actual?.stage ?? map.at.stage;
  const cell = (st: string, so: string, da: string) => map.cells.find((c) => c.stage === st && c.sold === so && c.days === da)!;
  const actualLabel = actual ? (actual.offerType === "promo_code" ? `${actual.discountPct}%` : null) : null;

  return (
    <div className="map">
      <table>
        <thead>
          <tr>
            <th className="corner" rowSpan={2}>
              <span>Section sold</span>
              <span>Days to match</span>
            </th>
            {SOLD.map(([id, label]) => (
              <th key={id} colSpan={DAYS.length} className={`col-group ${map.at.sold === id ? "lit" : ""}`}>{label}</th>
            ))}
          </tr>
          <tr>
            {SOLD.map(([so]) =>
              DAYS.map(([da, label]) => (
                <th key={so + da} className={`col ${map.at.sold === so && map.at.days === da ? "lit" : ""} ${da === "30plus" ? "group-start" : ""}`}>{label}</th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {STAGES.map(([st, label]) => (
            <tr key={st}>
              <th className={`row ${stageAt === st ? "lit" : ""}`}>{label}</th>
              {SOLD.map(([so]) =>
                DAYS.map(([da]) => {
                  const c = cell(st, so, da);
                  const here = stageAt === st && map.at.sold === so && map.at.days === da;
                  return (
                    <td key={so + da} className={`t-${c.offerType ?? "none"} ${here ? "here" : ""} ${da === "30plus" ? "group-start" : ""}`}>
                      {here && actualLabel ? actualLabel : c.label}
                    </td>
                  );
                }),
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="map-note">Each cell is what this cart would get with a different fan history, section speed or timing. Cart value and shop spend stay as they are.</p>
    </div>
  );
}

const FACTS: { label: string; fields: FieldName[]; value: (r: RawCartRow) => string; raw?: (r: RawCartRow) => string; profile?: boolean }[] = [
  { label: "Section", fields: ["Section"], value: (r) => r.section },
  { label: "Section sold", fields: ["Section Sold %"], value: (r) => r.sectionSoldPct },
  { label: "Match", fields: ["Match"], value: (r) => shortMatch(r.match) },
  { label: "Cart", fields: ["Cart Value", "Seats"], value: (r) => `${r.cartValue} for ${r.seats} seat${r.seats === "1" ? "" : "s"}`, raw: (r) => r.cartValue },
  { label: "Left the cart", fields: ["Abandoned"], value: (r) => r.abandoned },
  { label: "Tickets bought", fields: ["Lifetime Tickets"], value: (r) => r.lifetimeTickets, profile: true },
  { label: "Last purchase", fields: ["Last Purchase"], value: (r) => r.lastPurchase, profile: true },
  { label: "Season pass", fields: ["Season Pass"], value: (r) => r.seasonPass, profile: true },
  { label: "Shop spend, 12 mo", fields: ["Shop Spend (12 mo)"], value: (r) => r.shopSpend12mo, profile: true },
  { label: "Email opt in", fields: ["Email Opt-In"], value: (r) => r.emailOptIn, profile: true },
  { label: "Push opt in", fields: ["Push Opt-In"], value: (r) => r.pushOptIn, profile: true },
  { label: "Started on", fields: ["Source"], value: (r) => r.source },
];
const MISSING = /^(unknown|not synced|n\/a|-|)$/i;

/** The data behind the decision: deciding fields marked, missing values flagged, merged carts as tabs. */
function TheData({ decision, rows, drivers, onUseCart }: { decision: Decision; rows: RawCartRow[]; drivers: FieldName[]; onUseCart?: (cartId: string) => Promise<string | null> }) {
  const carts = decision.cartIds.map((id) => rows.find((r) => r.cartId === id)).filter((r): r is RawCartRow => !!r);
  const [shown, setShown] = useState(decision.primaryCartId);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const cart = carts.find((c) => c.cartId === shown) ?? carts[0];
  // Profile facts come from the fan's account row, never from a guest checkout.
  const account = carts.find((c) => !/^guest/i.test(c.fanId)) ?? cart;
  // The merge note is shown above the cart tabs in plain words instead.
  const notes = decision.trace.filter((t) => t.stage === "prepare" && t.status === "pass" && !(carts.length > 1 && t.detail.startsWith("Merged "))).map((t) => t.detail);
  const unchecked = decision.trace.filter((t) => t.status === "not_checkable");
  if (!cart) return null;

  return (
    <div className="data">
      {carts.length > 1 && (
        <div className="merged">
          <p>
            <b>{carts.length} carts for this match, one offer.</b> {decision.primaryWhy ?? `The offer is built on ${decision.primaryCartId}.`}
          </p>
          {onUseCart && cart && cart.cartId !== decision.primaryCartId && (
            <div className="action-row">
              <button
                className="btn"
                disabled={moving}
                onClick={async () => {
                  setMoving(true);
                  setMoveError(await onUseCart(cart.cartId));
                  setMoving(false);
                }}
              >
                {moving ? "Rebuilding" : `Build the offer on ${cart.cartId} instead`}
              </button>
              <span className="hint-line">The rules run again on this cart, so the offer and message may change.</span>
            </div>
          )}
          {moveError && <p className="error">{moveError}</p>}
        </div>
      )}
      {carts.length > 1 && (
        <div className="cart-tabs" role="tablist">
          {carts.map((c) => (
            <button key={c.cartId} role="tab" aria-selected={c.cartId === shown} className={c.cartId === shown ? "on" : ""} onClick={() => setShown(c.cartId)}>
              {c.cartId}
              {c.cartId === decision.primaryCartId ? " (offer built on this)" : ""}
            </button>
          ))}
        </div>
      )}
      <dl>
        {FACTS.map((f) => {
          const v = f.value(f.profile ? account! : cart);
          const row = f.profile ? account! : cart;
          const raw = f.raw ? f.raw(row) : v;
          const decides = f.fields.some((x) => drivers.includes(x));
          const missing = MISSING.test(raw.trim());
          return (
            <div key={f.label} className={`${decides ? "decides" : ""} ${missing ? "missing" : ""}`}>
              <dt>{f.label}</dt>
              <dd>{missing ? `Missing (export says "${raw || "blank"}")` : v}</dd>
            </div>
          );
        })}
      </dl>
      {(notes.length > 0 || unchecked.length > 0) && (
        <ul className="data-notes">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
          {unchecked.map((t, i) => (
            <li key={`u${i}`}>{t.detail}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function WhyPanel({ decision, rows, drivers, actual, onUseCart }: { decision: Decision; rows: RawCartRow[]; drivers: FieldName[]; actual?: OfferDecision; onUseCart?: (cartId: string) => Promise<string | null> }) {
  return (
    <section className="why">
      <h3>Where this cart lands</h3>
      <WhereItLands cartId={decision.primaryCartId} fanId={decision.fanId} actual={actual} />
      <h3>The data <span className="hint">Highlighted rows decided the offer</span></h3>
      <TheData key={decision.primaryCartId} decision={decision} rows={rows} drivers={drivers} onUseCart={onUseCart} />
    </section>
  );
}
