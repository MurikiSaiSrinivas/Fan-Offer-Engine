"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Decision, RawCartRow } from "@/engine/model/types";
import type { OutboxMessage, Proposal } from "@/store/types";
import { OfferDetail } from "./components/OfferDetail";
import { cartSource, channelLabel, FanType, isGuest, MessagePreview, OfferPill, offerTitle, RULE_SHORT, Scenario, shortMatch, Stub } from "./components/shared";
import { WhyPanel } from "./components/WhyPanel";
import type { AppState, Item, Tab } from "./types";

export default function Page() {
  const [state, setState] = useState<AppState | null>(null);
  const [teamId, setTeamId] = useState("seawolves");
  const [tab, setTab] = useState<Tab>("review");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [logOpen, setLogOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    setState(await res.json());
  }, []);
  useEffect(() => void load(), [load]);
  // Links like /?tab=all&id=C-1008 open a tab and a row directly.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("tab");
    if (t && ["review", "waiting", "nooffer", "reviewed", "all"].includes(t)) setTab(t as Tab);
    if (q.get("id")) setSelected(q.get("id"));
  }, []);

  const action = async (url: string, body?: unknown) => {
    setBusy(true);
    await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    await load();
    setBusy(false);
  };

  const team = state?.teams.find((t) => t.teamId === teamId);
  const now = state ? new Date(state.now).getTime() : 0;
  const run = state?.latestRun;
  const rowsById = useMemo(() => new Map((state?.rawRows ?? []).map((r) => [r.cartId, r])), [state]);

  const lists = useMemo(() => {
    if (!state) return null;
    const proposals = state.proposals.filter((p) => p.teamId === teamId);
    // "Already proposed" is not a decision for today: that offer is still in To review.
    const decisions = (run?.decisions ?? []).filter((d) => d.teamId === teamId && d.outcome !== "offer" && d.reason?.ruleId !== "already_proposed");
    const pending = proposals.filter((p) => p.status === "pending_review");
    // Watched offers wait in Waiting until their follow up date, then come back to the top of To review.
    const parked = (p: Proposal) => !!p.watch && now < new Date(p.watch.until).getTime();
    const review: Item[] = pending
      .filter((p) => !parked(p))
      .sort(
        (a, b) =>
          Number(!!b.watch) - Number(!!a.watch) ||
          Number(!!b.recheck?.changes.length) - Number(!!a.recheck?.changes.length) ||
          a.expiresAt.localeCompare(b.expiresAt),
      )
      .map((p) => ({ kind: "offer", id: p.id, p }));
    const asItem = (d: Decision): Item => ({ kind: "decision", id: d.candidateKey, d });
    const waiting: Item[] = [
      ...pending.filter(parked).map((p): Item => ({ kind: "offer", id: p.id, p })),
      ...decisions.filter((d) => d.outcome === "defer").map(asItem),
    ];
    const nooffer = decisions
      .filter((d) => d.outcome === "hold" || d.outcome === "skip")
      .sort((a, b) => Number(b.outcome === "hold") - Number(a.outcome === "hold"))
      .map(asItem);
    const reviewed: Item[] = proposals
      .filter((p) => p.status !== "pending_review" && p.status !== "holdout")
      .sort((a, b) => (b.review?.at ?? b.createdAt).localeCompare(a.review?.at ?? a.createdAt))
      .map((p) => ({ kind: "reviewed", id: p.id, p }));
    // Every cart in today's export, one row each, with where it went. Other teams only show here.
    const all: Item[] = (run?.decisions ?? [])
      .flatMap((d) => {
        const p = state.proposals.find((x) => x.idempotencyKey === d.candidateKey);
        const t = state.teams.find((x) => x.teamId === d.teamId);
        const otherTeam = d.teamId !== teamId ? (t ? `${t.displayName}${t.enabled ? "" : ", not live yet"}` : "No team set up") : null;
        return d.cartIds.map((cartId): Item => {
          const covered = d.cartIds.length > 1 && cartId !== d.primaryCartId;
          const where = otherTeam
            ? `Another team: ${otherTeam}`
            : covered
              ? `Covered by ${d.primaryCartId}'s offer`
              : p
                ? p.status === "pending_review"
                  ? p.watch && now < new Date(p.watch.until).getTime()
                    ? `Waiting: watched until ${new Date(p.watch.until).toLocaleDateString([], { month: "short", day: "numeric" })}`
                    : `To review: ${offerTitle(p.final)}`
                  : p.status === "holdout"
                    ? "Holdout group: no message, on purpose"
                    : `Reviewed: ${(STATUS_LABEL[p.status] ?? p.status).toLowerCase()}`
                : d.outcome === "defer"
                  ? `Waiting: ${(RULE_SHORT[d.reason?.ruleId ?? ""] ?? "").toLowerCase()}`
                  : `No offer: ${(RULE_SHORT[d.reason?.ruleId ?? ""] ?? d.reason?.ruleId ?? "").toLowerCase()}`;
          return { kind: "cart", id: cartId, cartId, row: rowsById.get(cartId), d, p, where, otherTeam };
        });
      })
      .sort((a, b) => a.id.localeCompare(b.id));
    return { review, waiting, nooffer, reviewed, all };
  }, [state, teamId, run, rowsById, now]);

  const visible = useMemo(() => {
    if (!lists) return [];
    const q = query.trim().toLowerCase();
    if (!q) return lists[tab];
    return lists[tab].filter((it) => {
      const text =
        it.kind === "cart"
          ? `${it.cartId} ${it.d.fanId ?? ""} ${it.where}`
          : it.kind === "decision"
            ? `${it.d.fanId ?? ""} ${it.d.cartIds.join(" ")}`
            : `${it.p.fanId} ${it.p.cartIds.join(" ")} ${it.p.matchLabel}`;
      return text.toLowerCase().includes(q);
    });
  }, [lists, tab, query]);

  // The selection always stays inside the visible list.
  const current = visible.find((it) => it.id === selected) ?? visible[0] ?? null;
  const move = useCallback(
    (step: number) => {
      if (!visible.length) return;
      const i = current ? visible.findIndex((it) => it.id === current.id) : -1;
      setSelected(visible[Math.min(visible.length - 1, Math.max(0, i + step))]!.id);
    },
    [visible, current],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        move(1);
      }
      if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        move(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  // After approve or reject, land on the next item instead of jumping to the top.
  const afterAction = async (advance: boolean) => {
    if (advance && current) {
      const i = visible.findIndex((it) => it.id === current.id);
      setSelected(visible[i + 1]?.id ?? visible[i - 1]?.id ?? null);
    }
    await load();
  };

  const switchTab = (t: Tab) => {
    setTab(t);
    setSelected(null);
  };

  /** From All carts: open the item that decides this cart, in its own tab. */
  const openFrom = (c: Extract<Item, { kind: "cart" }>) => {
    if (c.otherTeam) return;
    if (c.p) {
      const parked = !!c.p.watch && now < new Date(c.p.watch.until).getTime();
      switchTab(c.p.status !== "pending_review" ? "reviewed" : parked ? "waiting" : "review");
      setSelected(c.p.id);
    } else {
      switchTab(c.d.outcome === "defer" ? "waiting" : "nooffer");
      setSelected(c.d.candidateKey);
    }
  };

  const themeVars = team ? ({ "--team": team.theme.primary, "--team-accent": team.theme.accent } as React.CSSProperties) : undefined;
  const todayLog = state?.dayLog.filter((l) => l.day === state.day).flatMap((l) => l.lines) ?? [];
  const TABS = [
    ["review", "To review"],
    ["waiting", "Waiting"],
    ["nooffer", "No offer"],
    ["reviewed", "Reviewed"],
    ["all", "All carts"],
  ] as const;

  return (
    <div className="app" style={themeVars}>
      <header className="masthead">
        <div className="brand">
          <span className="team-dot" aria-hidden />
          {state && state.teams.length > 1 ? (
            <select className="team-pick" value={teamId} onChange={(e) => { setTeamId(e.target.value); setSelected(null); }} aria-label="Team">
              {state.teams.map((t) => (
                <option key={t.teamId} value={t.teamId}>{t.displayName}{t.enabled ? "" : " (not live)"}</option>
              ))}
            </select>
          ) : (
            <h1>{team?.displayName ?? "Fan offers"}</h1>
          )}
        </div>
        {lists && (
          <nav className="tabs" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => switchTab(id)}>
                {label}<span className="n">{lists[id].length}</span>
              </button>
            ))}
          </nav>
        )}
        <div className="controls">
          {state && state.totalDays > 1 && (
            <button className="clock" onClick={() => setLogOpen(!logOpen)} aria-expanded={logOpen} title="What happened today">
              <span className="day">Day {state.day} <span>of {state.totalDays - 1}</span></span>
              <span className="when">{new Date(state.now).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
            </button>
          )}
          <button className="btn btn-primary" disabled={busy} onClick={() => action("/api/run")}>{busy ? "Working" : "Run engine"}</button>
          {state && state.totalDays > 1 && (
            <button className="btn" disabled={busy || state.day >= state.totalDays - 1 || !run} onClick={() => action("/api/run", { nextDay: true })} title="Apply what fans did overnight, then run the 9 am pull">
              Next day
            </button>
          )}
          <details className="menu">
            <summary className="btn">More</summary>
            <div className="menu-pop">
              <a href="/matrix">Rules matrix</a>
              {state && (state.story.length > 0 || todayLog.length > 0) && <button onClick={() => setLogOpen(!logOpen)}>What happened today</button>}
              <button disabled={busy} onClick={() => action("/api/reset")}>Reset demo</button>
              {state && (
                <label>
                  Data
                  <select value={state.dataset} disabled={busy} onChange={(e) => action("/api/reset", { dataset: e.target.value })}>
                    {state.datasets.map((d) => (
                      <option key={d.id} value={d.id}>{d.label}</option>
                    ))}
                  </select>
                </label>
              )}
              <p className="menu-note">{state?.aiCopy ? "Messages written by AI, checked by rules." : "Messages from templates (no AI key set)."}</p>
            </div>
          </details>
        </div>
      </header>

      {!state || !lists ? (
        <p className="empty">Loading</p>
      ) : (
        <>
          {logOpen && (
            <section className="daylog" aria-label="What happened today">
              <div className="daylog-head">
                <h2>
                  {state.totalDays > 1 ? `Day ${state.day}, ` : ""}
                  {new Date(state.now).toLocaleString([], { weekday: "long", hour: "numeric", minute: "2-digit" })}
                </h2>
                <button className="link-btn" onClick={() => setLogOpen(false)}>Close</button>
              </div>
              {state.story.map((s, i) => (
                <p className="story" key={i}>{s}</p>
              ))}
              <ul>
                {todayLog.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
              {state.dayLog.some((l) => l.day < state.day) && (
                <details>
                  <summary>Earlier days</summary>
                  {state.dayLog.filter((l) => l.day < state.day).map((l, i) => (
                    <div key={i}>
                      <b>Day {l.day}</b>
                      <ul>
                        {l.lines.map((line, j) => (
                          <li key={j}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </details>
              )}
            </section>
          )}
          {run?.status === "halted" && <p className="banner danger">Run halted: {run.haltReason}</p>}
          {run?.warnings.filter((w) => !COPY_NOTE.test(w)).map((w, i) => (
            <p className="banner" key={i}>{w}</p>
          ))}
          {team && !team.enabled && <p className="banner">{team.displayName} is not live yet. Its carts are held until onboarding is verified.</p>}

          <div className="desk">
            <aside className="queue">
              <div className="filters">
                <input type="search" placeholder="Search cart, fan or match" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
              </div>
              <ol className="rows">
                {visible.map((it) => (
                  <li key={it.id}>
                    <ListRow item={it} rowsById={rowsById} on={current?.id === it.id} now={now} onPick={() => setSelected(it.id)} />
                  </li>
                ))}
              </ol>
              {!visible.length && (
                <p className="empty">
                  {lists[tab].length
                    ? "Nothing matches the search."
                    : !run
                      ? "Run engine to read today's carts."
                      : {
                          review: "All caught up. New offers show up after the next run.",
                          waiting: "Nothing waiting for the next run.",
                          nooffer: "Every cart got an offer or is waiting.",
                          reviewed: "Nothing reviewed yet.",
                          all: "No carts in the last run.",
                        }[tab]}
                </p>
              )}
              <p className="keys">J and K move through the list.</p>
            </aside>

            <section className="pane">
              {!current ? (
                <p className="empty">Pick a cart from the list.</p>
              ) : current.kind === "offer" ? (
                <OfferDetail
                  key={current.p.id + (current.p.recheck?.at ?? "") + current.p.decision.primaryCartId}
                  proposal={current.p}
                  rows={state.rawRows}
                  rejectReasons={state.rejectReasons}
                  maxDiscountPct={state.maxDiscountPct}
                  codeExpiryHours={team?.codeExpiryHours ?? 72}
                  maxDiscountCents={team?.maxDiscountCents ?? 4000}
                  now={now}
                  stageRules={team?.stageRules ?? []}
                  teamName={team?.displayName ?? ""}
                  onDone={afterAction}
                />
              ) : current.kind === "decision" ? (
                <DecisionDetail key={current.id} d={current.d} rows={state.rawRows} stageRules={team?.stageRules ?? []} />
              ) : current.kind === "cart" ? (
                <CartDetail key={current.id} c={current} rows={state.rawRows} onOpen={() => openFrom(current)} />
              ) : (
                <ReviewedDetail
                  key={current.id}
                  p={current.p}
                  rows={state.rawRows}
                  stageRules={team?.stageRules ?? []}
                  teamName={team?.displayName ?? ""}
                  msg={state.outbox.find((m) => m.proposalId === current.p.id && m.channel !== "sales_rep") ?? state.outbox.find((m) => m.proposalId === current.p.id)}
                  onDone={load}
                />
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

type AppStateTeamRules = { stage: string; rule: string }[];

const STATUS_LABEL: Record<string, string> = {
  sending: "Sending",
  sent: "Sent",
  rejected: "Rejected",
  expired: "Expired",
  closed: "Fan bought",
  send_blocked: "Blocked",
};

function ListRow({ item, rowsById, on, now, onPick }: { item: Item; rowsById: Map<string, RawCartRow>; on: boolean; now: number; onPick: () => void }) {
  const others = (ids: string[], primary: string) => ids.filter((id) => id !== primary).map((id) => ({ id, row: rowsById.get(id) }));
  if (item.kind === "cart") {
    return (
      <Stub
        id={item.cartId}
        row={item.row}
        fanId={item.d.fanId}
        line={item.where}
        tone={cartTone(item, now)}
        covered={[]}
        on={on}
        onPick={onPick}
      />
    );
  }
  if (item.kind === "decision") {
    const d = item.d;
    const next = d.outcome === "defer" && d.preview ? `. Next run: ${offerTitle(d.preview).toLowerCase()}` : "";
    return (
      <Stub
        id={d.primaryCartId ?? d.cartIds[0]!}
        row={rowsById.get(d.primaryCartId ?? d.cartIds[0]!)}
        fanId={d.fanId}
        line={`${RULE_SHORT[d.reason?.ruleId ?? ""] ?? d.reason?.ruleId}${next}`}
        tone={d.outcome === "defer" ? "waiting" : d.outcome}
        covered={others(d.cartIds, d.primaryCartId ?? d.cartIds[0]!)}
        on={on}
        onPick={onPick}
      />
    );
  }
  const p = item.p;
  const o = item.kind === "offer" ? p.proposed : p.final;
  const primary = p.decision.primaryCartId ?? p.cartIds[0]!;
  const due = !!p.watch && now >= new Date(p.watch.until).getTime();
  const changed = !!p.recheck?.changes.length;
  const how = o.channel === "sales_rep" ? "" : ` by ${o.channel}`;
  const parked = item.kind === "offer" && !!p.watch && !due;
  const line =
    item.kind === "offer"
      ? `${parked ? `Watching until ${new Date(p.watch!.until).toLocaleDateString([], { month: "short", day: "numeric" })}: ` : ""}${offerTitle(o)}${how}`
      : `${p.outcome ? "Bought" : (STATUS_LABEL[p.status] ?? p.status)}: ${offerTitle(o).toLowerCase()}${how}`;
  return (
    <Stub
      id={primary}
      row={rowsById.get(primary)}
      fanId={p.fanId}
      line={line}
      tone={item.kind === "offer" ? (parked ? "waiting" : "review") : proposalTone(p)}
      covered={others(p.cartIds, primary)}
      flag={item.kind === "offer" ? (due ? "due" : changed ? "changed" : null) : null}
      on={on}
      onPick={onPick}
    />
  );
}

/** The dot means one thing everywhere: where the cart stands, never the offer type. */
function proposalTone(p: Proposal): string {
  if (p.outcome || p.status === "sent" || p.status === "closed") return "done";
  if (p.status === "holdout") return "skip";
  return p.status === "pending_review" ? "review" : "stopped";
}
function cartTone(c: Extract<Item, { kind: "cart" }>, now: number): string {
  if (c.otherTeam) return "skip";
  if (c.d.cartIds.length > 1 && c.cartId !== c.d.primaryCartId) return "covered";
  if (c.p) return c.p.status === "pending_review" && c.p.watch && now < new Date(c.p.watch.until).getTime() ? "waiting" : proposalTone(c.p);
  return c.d.outcome === "defer" ? "waiting" : c.d.outcome;
}

/** Run warnings about AI copy falling back to the template: shown on the message itself instead. */
const COPY_NOTE = /^[^:]+: Writer/;

const OUTCOME_HEAD: Record<string, string> = {
  hold: "Held: needs a fix before anything goes out.",
  defer: "Waiting: rechecked on the next run.",
  skip: "No message for this cart.",
};

function DecisionDetail({ d, rows, stageRules }: { d: Decision; rows: RawCartRow[]; stageRules: AppStateTeamRules }) {
  const cart = rows.find((r) => r.cartId === d.primaryCartId);
  const preview = d.preview ?? d.offer;
  return (
    <article className="detail">
      <header className="who-block">
        <h2>{OUTCOME_HEAD[d.outcome] ?? d.outcome}</h2>
        <p className="why-line">{d.reason?.detail}</p>
        <p className="sub">
          {d.fanId ?? "No fan ID"}
          {preview && <>, <FanType stage={preview.stage} why={preview.stageWhy} rules={stageRules} /></>}
          {cart ? `, ${cart.section}, ${shortMatch(cart.match)}` : `, ${d.cartIds.join(", ")}`}
        </p>
      </header>
      {preview && d.outcome === "defer" && (
        <p className="verdict">
          Next run, if nothing changes: <OfferPill type={preview.offerType}>{offerTitle(preview)}</OfferPill> <span className="by">by {channelLabel(preview.channel)}</span>
        </p>
      )}
      {preview?.reason && d.outcome === "defer" && <p className="hint-line">{preview.reason}</p>}
      <Scenario cart={cart} />
      {cart && (
        <details className="proof">
          <summary>Where this lands in the rules, and the cart data</summary>
          <WhyPanel decision={d} rows={rows} drivers={preview?.drivers ?? []} actual={preview} />
        </details>
      )}
    </article>
  );
}

function CartDetail({ c, rows, onOpen }: { c: Extract<Item, { kind: "cart" }>; rows: RawCartRow[]; onOpen: () => void }) {
  const r = c.row;
  const facts: [string, string | undefined][] = r
    ? [
        ["Fan", r.fanId],
        ["Started on", cartSource(r)],
        ["Match", r.match],
        ["Section", r.section],
        ["Seats", r.seats],
        ["Cart value", r.cartValue],
        ["Section sold", r.sectionSoldPct],
        ["Left the cart", r.abandoned],
      ]
    : [];
  return (
    <article className="detail">
      <header className="who-block">
        <h2>{c.cartId}: {c.where}</h2>
        <p className="why-line">
          {c.otherTeam
            ? "This cart belongs to another team. It is listed so every cart in the export is accounted for, and never shows up in this team's work."
            : c.d.cartIds.length > 1 && c.cartId !== c.d.primaryCartId
              ? `${isGuest(r) ? "A guest checkout, matched to the fan's account by email." : "Same fan, same match."} One fan gets one message per match, so this cart is covered by the offer on ${c.d.primaryCartId}.`
              : (c.p?.decision.offer?.reason ?? c.d.reason?.detail ?? "")}
        </p>
      </header>
      {!c.otherTeam && (
        <div className="action-row">
          <button className="btn" onClick={onOpen}>Open {c.p ? "the offer" : "this cart"} in its tab</button>
        </div>
      )}
      <dl className="cart-facts">
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <Scenario cart={rows.find((x) => x.cartId === c.cartId)} />
    </article>
  );
}

function ReviewedDetail({
  p,
  msg,
  rows,
  stageRules,
  teamName,
  onDone,
}: {
  p: Proposal;
  msg?: OutboxMessage;
  rows: RawCartRow[];
  stageRules: AppStateTeamRules;
  teamName: string;
  onDone: () => void;
}) {
  const [followOpen, setFollowOpen] = useState(false);
  const [followNote, setFollowNote] = useState("");
  const [err, setErr] = useState("");
  const cart = rows.find((r) => r.cartId === p.decision.primaryCartId);
  const o = p.final;
  const followUp = async () => {
    const res = await fetch(`/api/proposals/${p.id}/followup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: followNote }) });
    const json = await res.json();
    if (json.ok) {
      setFollowOpen(false);
      setFollowNote("");
      onDone();
    } else setErr(json.errors?.join(" ") ?? "Could not create the follow up.");
  };
  const status = p.outcome ? "Fan bought" : (STATUS_LABEL[p.status] ?? p.status);
  const how = o.channel === "sales_rep" ? "" : ` by ${o.channel}`;

  return (
    <article className="detail">
      <header className="who-block">
        <h2>{status}: {offerTitle(o).toLowerCase()}{how}.</h2>
        {p.outcome && (
          <p className="why-line">
            Bought {p.outcome.via === "code" ? "with the code" : "at full price"}, {p.outcome.hoursAfterSend} hrs after the message.
            {p.outcome.via === "purchase" && " They may have bought anyway. A holdout group is how we would know."}
          </p>
        )}
        {p.status === "rejected" && (
          <p className="why-line">
            Rejected: {p.review?.rejectReason}
            {p.review?.note ? `. ${p.review.note}` : ""}
          </p>
        )}
        {p.status === "sent" && p.review?.note && <p className="why-line">Note: {p.review.note}</p>}
        {p.blockedReason && <p className="why-line">{p.blockedReason}</p>}
        <p className="sub">
          {p.fanId}, <FanType stage={o.stage} why={o.stageWhy} rules={stageRules} />, {cart?.section ? `${cart.section}, ` : ""}
          {shortMatch(p.matchLabel)}
          {p.review?.edited && <span className="changed"> Edited from {offerTitle(p.proposed).toLowerCase()}.</span>}
        </p>
      </header>
      <Scenario cart={cart} />

      <div className="work">
        <div className="work-main">
          {msg ? (
            <MessagePreview channel={msg.channel} team={teamName} to={p.fanId} subject={msg.subject ?? ""} body={msg.body} label={p.code ? `Code ${p.code.code}` : "Sent"} />
          ) : (
            <MessagePreview channel={o.channel} team={teamName} to={p.fanId} subject={p.copy.subject ?? ""} body={p.copy.body} label="Not sent" />
          )}
          {!!p.followUps?.length && (
            <ul className="followups">
              {p.followUps.map((f, i) => (
                <li key={i}>
                  Sales follow up, {new Date(f.at).toLocaleDateString([], { month: "short", day: "numeric" })}: {f.note}
                </li>
              ))}
            </ul>
          )}
          {followOpen && (
            <div className="confirm-box">
              <input value={followNote} onChange={(e) => setFollowNote(e.target.value)} placeholder="What should the salesperson do?" autoFocus />
              <p className="hint-line">Goes to the sales queue. The fan never gets a second automated message.</p>
              <div className="action-row">
                <button className="btn btn-primary" disabled={!followNote.trim()} onClick={followUp}>Create follow up</button>
                <button className="btn btn-quiet" onClick={() => setFollowOpen(false)}>Back</button>
              </div>
            </div>
          )}
          {err && <p className="error">{err}</p>}
        </div>
        <aside className="side">
          {p.status === "sent" && !p.outcome && !followOpen && (
            <button className="act" onClick={() => setFollowOpen(true)}>Follow up with a salesperson</button>
          )}
          <dl className="facts">
            <div><dt>Status</dt><dd>{status}</dd></div>
            {p.code && <div><dt>Code expires</dt><dd>{new Date(p.code.expiresAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric" })}</dd></div>}
            {cart?.cartValue && <div><dt>Cart value</dt><dd>{cart.cartValue}</dd></div>}
          </dl>
        </aside>
      </div>

      <details className="proof">
        <summary>Where this lands in the rules, and the cart data</summary>
        <WhyPanel decision={p.decision} rows={rows} drivers={p.proposed.drivers} actual={p.proposed} />
      </details>
    </article>
  );
}
