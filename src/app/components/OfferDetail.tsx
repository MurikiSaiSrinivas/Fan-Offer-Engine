"use client";

import { useEffect, useState } from "react";
import { rewriteDiscount } from "@/engine/guardrails/copyChecks";
import { OFFER_TYPES, type MessagingChannel, type OfferDecision, type RawCartRow } from "@/engine/model/types";
import type { Proposal } from "@/store/types";
import { channelLabel, expiresIn, FanType, MessagePreview, OFFER_LABEL, offerTitle, Scenario, shortMatch, splitReason } from "./shared";
import { WhyPanel } from "./WhyPanel";

type OfferType = OfferDecision["offerType"];

interface Props {
  proposal: Proposal;
  rows: RawCartRow[];
  rejectReasons: readonly string[];
  maxDiscountPct: number;
  maxDiscountCents: number;
  codeExpiryHours: number;
  now: number;
  stageRules: { stage: string; rule: string }[];
  teamName: string;
  /** advance: move to the next item in the queue (after approve or reject). */
  onDone: (advance: boolean) => void;
}

export function OfferDetail({ proposal: p, rows, rejectReasons, maxDiscountPct, maxDiscountCents, codeExpiryHours, now, stageRules, teamName, onDone }: Props) {
  const o = p.proposed;
  const [type, setType] = useState<OfferType>(o.offerType);
  const [channel, setChannel] = useState<OfferDecision["channel"]>(o.channel);
  const [addOn, setAddOn] = useState(o.addOn);
  const [discount, setDiscount] = useState(o.discountPct ?? 0);
  const [subject, setSubject] = useState(p.copy.subject ?? "");
  const [body, setBody] = useState(p.copy.body);
  const [consent, setConsent] = useState<{ email: boolean | null; push: boolean | null } | null>(null);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<"idle" | "confirm" | "reject" | "watch">("idle");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [watchUntil, setWatchUntil] = useState(() => new Date(now + 2 * 86_400_000).toISOString().slice(0, 10));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const isPromo = type === "promo_code";
  const isTask = type === "sales_task";
  const typeChanged = type !== o.offerType;
  const needsNote = isPromo && o.offerType !== "promo_code";
  const cart = rows.find((r) => r.cartId === p.decision.primaryCartId);
  // The same hard limits the server enforces, checked as the marketer types.
  const cartCents = cart?.cartValue ? Math.round(Number(cart.cartValue.replace(/[^0-9.]/g, "")) * 100) || null : null;
  const capUsd = `$${Math.round(maxDiscountCents / 100)}`;
  const savingCents = isPromo && cartCents !== null ? Math.round((cartCents * discount) / 100) : null;
  const overLimit = !isPromo
    ? null
    : discount < 1
      ? "A code needs at least 1%."
      : discount > maxDiscountPct
        ? `${discount}% is over the ${maxDiscountPct}% limit. Approve stays off until it is ${maxDiscountPct}% or less.`
        : cartCents === null
          ? "The cart value is missing, so the per order cap cannot be checked. No code can go out."
          : savingCents! > maxDiscountCents
            ? `${discount}% of this ${cart!.cartValue} cart is $${Math.round(savingCents! / 100)}, over the ${capUsd} per order cap. Approve stays off until it is lower.`
            : null;
  const edited = typeChanged || (isPromo && discount !== o.discountPct) || channel !== o.channel || body !== p.copy.body || subject !== (p.copy.subject ?? "");
  const current: OfferDecision = { ...o, offerType: type, channel, addOn, discountPct: isPromo ? discount : null };
  const suggested = p.recheck?.suggested;
  const followUpDue = p.watch && now >= new Date(p.watch.until).getTime();

  async function post(url: string, payload: unknown, advance: boolean) {
    setBusy(true);
    setErrors([]);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const json = await res.json();
    setBusy(false);
    if (json.ok) onDone(advance);
    else setErrors(json.errors ?? ["Something went wrong."]);
  }

  // Switching the offer type loads template text for the new type, so words always match the offer.
  async function changeType(next: OfferType, nextChannel?: MessagingChannel, nextDiscount?: number) {
    setBusy(true);
    setErrors([]);
    const res = await fetch(`/api/proposals/${p.id}/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offerType: next, ...(nextChannel ? { channel: nextChannel } : {}), ...(nextDiscount ? { discountPct: nextDiscount } : {}) }),
    });
    const json = await res.json();
    setBusy(false);
    if (!json.ok) return setErrors(json.errors);
    const backToProposed = next === o.offerType && (!nextChannel || nextChannel === o.channel) && (!nextDiscount || nextDiscount === o.discountPct);
    setSubject(backToProposed ? (p.copy.subject ?? "") : (json.copy.subject ?? ""));
    setBody(backToProposed ? p.copy.body : json.copy.body);
    setType(next);
    setChannel(json.final.channel);
    setAddOn(json.final.addOn);
    setDiscount(json.final.discountPct ?? 0);
    setConsent(json.consent);
  }

  // Move the offer onto another merged cart. Returns an error message, or null when it worked.
  async function useCart(cartId: string): Promise<string | null> {
    setBusy(true);
    setErrors([]);
    const res = await fetch(`/api/proposals/${p.id}/rebase`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cartId }) });
    const json = await res.json();
    setBusy(false);
    if (!json.ok) return (json.errors ?? ["Could not move the offer."]).join(" ");
    onDone(false);
    return null;
  }

  const changeDiscount = (next: number) => {
    if (!Number.isFinite(next)) return;
    setSubject(rewriteDiscount(subject, discount, next));
    setBody(rewriteDiscount(body, discount, next));
    setDiscount(next);
  };

  const approve = () =>
    post(
      `/api/proposals/${p.id}/approve`,
      {
        ...(typeChanged ? { offerType: type } : {}),
        ...(isPromo && discount !== o.discountPct ? { discountPct: discount } : {}),
        ...(channel !== "sales_rep" && channel !== o.channel ? { channel } : {}),
        ...(channel === "email" && subject !== (p.copy.subject ?? "") ? { subject } : {}),
        ...(body !== p.copy.body ? { body } : {}),
        ...(note ? { note } : {}),
      },
      true,
    );

  const otherChannel: MessagingChannel | null = channel === "email" ? "push" : channel === "push" ? "email" : null;
  const canSwitchChannel = otherChannel && consent?.[otherChannel] !== false;

  // A approve, E edit, R reject, Escape back. Ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select") || e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape") setMode("idle");
      if (mode !== "idle") return;
      if (e.key === "a" && !overLimit) setMode("confirm");
      if (e.key === "e") setEditing((x) => !x);
      if (e.key === "r") setMode("reject");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, overLimit]);

  const { head, rest } = splitReason(o.reason);
  const copyLabel = edited ? "Edited" : p.copy.source === "ai" ? "AI copy" : p.copy.fallbackNote ? "Template copy, AI draft rejected" : "Template copy";
  const left = expiresIn(p.expiresAt, now);

  return (
    <article className="detail">
      <header className="who-block">
        <h2>{head}</h2>
        {rest && <p className="why-line">{rest}</p>}
        <p className="sub">
          {p.fanId}, <FanType stage={o.stage} why={o.stageWhy} rules={stageRules} />, {cart?.section ? `${cart.section}, ` : ""}
          {shortMatch(p.matchLabel)}
          {p.watch && (
            <span className={`watch-tag ${followUpDue ? "due" : ""}`}>
              {followUpDue ? "Follow up due" : `Watching until ${new Date(p.watch.until).toLocaleDateString([], { month: "short", day: "numeric" })}`}
            </span>
          )}
        </p>
      </header>

      <Scenario cart={cart} />
      {p.rebase && (
        <div className="moved">
          <p>
            You moved this offer from {p.rebase.fromCartId} to {p.rebase.toCartId}. On {p.rebase.fromCartId} the rules proposed {offerTitle(p.rebase.before).toLowerCase()}.
          </p>
          <button className="btn-link" disabled={busy} onClick={() => useCart(p.rebase!.fromCartId)}>Move it back to {p.rebase.fromCartId}</button>
        </div>
      )}
      {p.watch?.note && <p className="watch-note">Watching because: {p.watch.note}</p>}
      {!!p.recheck?.changes.length && (
        <div className="recheck">
          <p><b>Changed since this was proposed</b></p>
          <ul>
            {p.recheck.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          {suggested && (suggested.offerType !== type || (suggested.discountPct ?? null) !== (isPromo ? discount : null)) && (
            <button className="btn" disabled={busy} onClick={() => changeType(suggested.offerType, undefined, suggested.discountPct ?? undefined)}>
              Use today&apos;s offer: {offerTitle(suggested).toLowerCase()}
            </button>
          )}
        </div>
      )}

      <div className="work">
        <div className="work-main">
          {editing && (
            <div className="editor">
              <label>
                Offer
                <select value={type} disabled={busy} onChange={(e) => changeType(e.target.value as OfferType)}>
                  {OFFER_TYPES.map((t) => (
                    <option key={t} value={t}>{OFFER_LABEL[t]}{t === o.offerType ? " (proposed)" : ""}</option>
                  ))}
                </select>
              </label>
              {isPromo && (
                <label>
                  Discount
                  <span className="pct"><input type="number" min={1} max={maxDiscountPct} value={discount} onChange={(e) => changeDiscount(Number(e.target.value))} />%</span>
                </label>
              )}
              {otherChannel && (
                <button className="btn-link" disabled={busy || !canSwitchChannel} onClick={() => changeType(type, otherChannel)} title={canSwitchChannel ? "" : `Fan has not opted in to ${otherChannel}`}>
                  Send by {otherChannel} instead
                </button>
              )}
              {overLimit && <p className="limit-error" role="alert">{overLimit}</p>}
              <p className="hint-line">
                {isPromo
                  ? `${o.offerType === "promo_code" ? `Rules proposed ${o.discountPct}%.` : "The rules did not propose a code."} Cap is ${maxDiscountPct}% and ${capUsd} per order. The text follows the discount.`
                  : "Changing the offer loads matching text."}
              </p>
            </div>
          )}

          <MessagePreview channel={channel} team={teamName} to={p.fanId} subject={subject} body={body} label={copyLabel} editing={editing} onSubject={setSubject} onBody={setBody} />
          {p.copy.fallbackNote && !edited && <p className="hint-line">{p.copy.fallbackNote}</p>}
          {isPromo && !overLimit && <p className="hint-line">The fan&apos;s single use code is created when you approve.</p>}

          {errors.map((e, i) => (
            <p className="error" key={i}>{e}</p>
          ))}
          {mode === "confirm" && (
            <div className="confirm-box">
              <p>
                {isTask
                  ? "This creates a call task in the sales queue."
                  : `Send ${isPromo ? `a ${discount}% code` : type === "merch_addon" ? "a reminder with the add-on" : type === "loyalty_perk" ? "a reminder with the loyalty perk" : "a reminder"} to ${p.fanId} by ${channel} now.`}
                {isPromo && ` The code works once, only for this fan and match, and expires ${codeExpiryHours} hrs after sending.`}
              </p>
              {(needsNote || typeChanged) && (
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={needsNote ? "Why does this fan get a code? (required)" : "Why change the offer? (optional)"} />
              )}
              <div className="action-row">
                <button className="btn btn-primary" autoFocus disabled={busy || !!overLimit || (needsNote && !note.trim())} onClick={approve}>{busy ? "Sending" : "Confirm"}</button>
                <button className="btn btn-quiet" disabled={busy} onClick={() => setMode("idle")}>Back</button>
              </div>
            </div>
          )}
          {mode === "reject" && (
            <div className="confirm-box reject">
              <div className="action-row">
                <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reject reason" autoFocus>
                  <option value="">Why reject?</option>
                  {rejectReasons.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "Other" ? "Note (required)" : "Note (optional)"} />
              </div>
              <div className="action-row">
                <button className="btn btn-danger" disabled={busy || !reason || (reason === "Other" && !note.trim())} onClick={() => post(`/api/proposals/${p.id}/reject`, { reason, note: note || undefined }, true)}>Reject</button>
                <button className="btn btn-quiet" disabled={busy} onClick={() => setMode("idle")}>Back</button>
              </div>
            </div>
          )}
          {mode === "watch" && (
            <div className="confirm-box watch">
              <div className="action-row">
                <label>Follow up on <input type="date" value={watchUntil} onChange={(e) => setWatchUntil(e.target.value)} /></label>
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why watch it? (optional)" />
              </div>
              <p className="hint-line">It stays at the top and is rechecked every run. While it waits, this fan gets no other offer.</p>
              <div className="action-row">
                <button className="btn btn-primary" disabled={busy} onClick={() => post(`/api/proposals/${p.id}/watch`, { until: new Date(`${watchUntil}T09:00:00`).toISOString(), note: note || undefined }, false)}>Watch</button>
                <button className="btn btn-quiet" onClick={() => setMode("idle")}>Back</button>
              </div>
            </div>
          )}
        </div>

        <aside className="side">
          <button className="act go" disabled={busy || mode !== "idle" || !!overLimit} onClick={() => setMode("confirm")}>{isTask ? "Approve task" : "Approve and send"}<kbd>A</kbd></button>
          <button className={`act ${editing ? "pressed" : ""}`} disabled={busy} onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit"}<kbd>E</kbd></button>
          <button className="act" disabled={busy || mode !== "idle"} onClick={() => setMode("reject")}>Reject<kbd>R</kbd></button>
          {p.watch ? (
            <button className="act quiet" disabled={busy} onClick={() => post(`/api/proposals/${p.id}/watch`, { until: null }, false)}>Stop watching</button>
          ) : (
            <button className="act quiet" disabled={busy || mode !== "idle"} onClick={() => setMode("watch")}>Watch</button>
          )}
          <dl className="facts">
            <div><dt>Offer</dt><dd>{offerTitle(current)}{typeChanged ? " (changed)" : ""}</dd></div>
            <div><dt>Goes by</dt><dd>{channelLabel(channel)}</dd></div>
            {isPromo && (
              <div className={overLimit ? "bad" : ""}>
                <dt>Limits</dt>
                <dd>{overLimit ? "over the limit" : `within ${maxDiscountPct}%, ${capUsd}`}</dd>
              </div>
            )}
            {cart?.cartValue && <div><dt>Cart value</dt><dd>{cart.cartValue}</dd></div>}
            {p.cartIds.length > 1 && <div><dt>Covers</dt><dd>{p.cartIds.length} carts</dd></div>}
            <div><dt>Review by</dt><dd className={left === "expired" ? "late" : ""}>{left}</dd></div>
          </dl>
        </aside>
      </div>

      <details className="proof">
        <summary>Where this lands in the rules, and the cart data</summary>
        <WhyPanel decision={p.decision} rows={rows} drivers={o.drivers} actual={o} onUseCart={useCart} />
      </details>
    </article>
  );
}
