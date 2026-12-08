"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Decision, RawCartRow } from "@/engine/model/types";
import type { OutboxMessage, Proposal } from "@/store/types";
import { OfferDetail } from "./components/OfferDetail";
import { channelLabel, expiresIn, FanType, OFFER_LABEL, OfferPill, offerTitle, RULE_SHORT, Scenario, shortMatch, STAGE_LABEL } from "./components/shared";
import { WhyPanel } from "./components/WhyPanel";
import type { AppState, Item, Tab } from "./types";

type OfferFilter = "all" | Proposal["proposed"]["offerType"];
type StageFilter = "all" | keyof typeof STAGE_LABEL;
type NotSentFilter = "all" | "hold" | "defer" | "skip";

export default function Page() {
  const [state, setState] = useState<AppState | null>(null);
  const [teamId, setTeamId] = useState("seawolves");
  const [tab, setTab] = useState<Tab>("review");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [offerFilter, setOfferFilter] = useState<OfferFilter>("all");
  const [stageFilter, setStageFilter] = useState<StageFilter>("all");
  const [outcomeFilter, setOutcomeFilter] = useState<NotSentFilter>("all");
  const [query, setQuery] = useState("");
  const [logOpen, setLogOpen] = useState(false);
  const [cartsOpen, setCartsOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    setState(await res.json());
  }, []);
  useEffect(() => void load(), [load]);

  const action = async (url: string, body?: unknown) => {
    setBusy(true);
    await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    await load();
    setBusy(false);
  };

  const team = state?.teams.find((t) => t.teamId === teamId);
  const now = state ? new Date(state.now).getTime() : 0;

  const lists = useMemo(() => {
    if (!state) return null;
    const proposals = state.proposals.filter((p) => p.teamId === teamId);
    const decisions = (state.latestRun?.decisions ?? []).filter((d) => d.teamId === teamId && d.outcome !== "offer" && d.reason?.ruleId !== "already_proposed");
    const review: Item[] = proposals
      .filter((p) => p.status === "pending_review")
      .sort(
        (a, b) =>
          Number(!!b.watch) - Number(!!a.watch) ||
          Number(!!b.recheck?.changes.length) - Number(!!a.recheck?.changes.length) ||
          a.expiresAt.localeCompare(b.expiresAt),
      )
      .map((p) => ({ kind: "offer", id: p.id, p }));
    const order: Record<string, number> = { hold: 0, defer: 1, skip: 2 };
    const notsent: Item[] = [...decisions].sort((a, b) => (order[a.outcome] ?? 3) - (order[b.outcome] ?? 3)).map((d) => ({ kind: "decision", id: d.candidateKey, d }));
    const reviewed: Item[] = proposals
      .filter((p) => p.status !== "pending_review" && p.status !== "holdout")
      .sort((a, b) => (b.review?.at ?? b.createdAt).localeCompare(a.review?.at ?? a.createdAt))
      .map((p) => ({ kind: "reviewed", id: p.id, p }));
    return { review, notsent, reviewed };
  }, [state, teamId]);

  const visible = useMemo(() => {
    if (!lists) return [];
    const q = query.trim().toLowerCase();
    return lists[tab].filter((it) => {
      const offer = it.kind === "decision" ? (it.d.offer ?? it.d.preview) : it.p.final;
      const haystack = it.kind === "decision" ? `${it.d.fanId ?? ""} ${it.d.cartIds.join(" ")}` : `${it.p.fanId} ${it.p.cartIds.join(" ")} ${it.p.matchLabel}`;
      if (offerFilter !== "all" && tab !== "notsent" && offer?.offerType !== offerFilter) return false;
      if (stageFilter !== "all" && offer?.stage !== stageFilter) return false;
      if (tab === "notsent" && outcomeFilter !== "all" && it.kind === "decision" && it.d.outcome !== outcomeFilter) return false;
      if (q && !haystack.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lists, tab, offerFilter, stageFilter, outcomeFilter, query]);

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

  const themeVars = team ? ({ "--team": team.theme.primary, "--team-accent": team.theme.accent } as React.CSSProperties) : undefined;
  const run = state?.latestRun;
  const todayLog = state?.dayLog.filter((l) => l.day === state.day).flatMap((l) => l.lines) ?? [];
  // "Already waiting" is not a real skip: the offer from an earlier run is still in review.
  const waiting = run?.decisions.filter((d) => d.reason?.ruleId === "already_proposed").length ?? 0;
  // Every cart in the export, traced to the fan it belongs to and what happened to it.
  const ledger = useMemo(() => {
    if (!run || !state) return null;
    const rowsById = new Map(state.rawRows.map((r) => [r.cartId, r]));
    const lines = run.decisions.map((d) => {
        const carts = d.cartIds.map((id) => rowsById.get(id));
        const guest = carts.some((r) => r && /^guest/i.test(r.fanId));
        const merged = d.cartIds.length > 1 ? (guest ? "guest checkout matched to the account by email" : "same fan and match, merged") : null;
        const proposal = state.proposals.find((p) => p.idempotencyKey === d.candidateKey);
        const where =
          d.outcome === "offer" || d.reason?.ruleId === "already_proposed"
            ? proposal
              ? proposal.status === "pending_review"
                ? `To review: ${offerTitle(proposal.proposed)}`
                : `Reviewed: ${proposal.status.replace("_", " ")}`
              : "Offer"
            : `Not sent: ${d.outcome === "hold" ? "held" : d.outcome === "defer" ? "deferred" : "skipped"}, ${(RULE_SHORT[d.reason?.ruleId ?? ""] ?? d.reason?.ruleId ?? "").toLowerCase()}`;
        const otherTeam = d.teamId !== teamId ? (state.teams.find((t) => t.teamId === d.teamId)?.displayName ?? "no team set up") : null;
        return { d, merged, where, proposal, otherTeam };
      });
    const carts = lines.reduce((n, l) => n + l.d.cartIds.length, 0);
    return { lines, carts, fans: lines.length };
  }, [run, state, teamId]);
  const jumpTo = (l: NonNullable<typeof ledger>["lines"][number]) => {
    if (l.otherTeam && state?.teams.some((t) => t.teamId === l.d.teamId)) setTeamId(l.d.teamId);
    if (l.proposal) {
      switchTab(l.proposal.status === "pending_review" ? "review" : "reviewed");
      setSelected(l.proposal.id);
    } else {
      switchTab("notsent");
      setSelected(l.d.candidateKey);
    }
  };
  const sentCount = state?.proposals.filter((p) => p.status === "sent").length ?? 0;
  const boughtCount = state?.proposals.filter((p) => p.outcome).length ?? 0;

  return (
    <div className="app" style={themeVars}>
      <header className="masthead">
        <div className="brand">
          <h1>{team?.displayName ?? "Fan offers"}</h1>
          <span>Offer review</span>
        </div>
        {state && state.totalDays > 1 && (
          <div className="clock">
            <b>Day {state.day}</b>
            <span>of {state.totalDays - 1}</span>
            <span className="when">{new Date(state.now).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
          </div>
        )}
        <div className="controls">
          <button className="btn btn-primary" disabled={busy} onClick={() => action("/api/run")}>{busy ? "Working" : "Run engine"}</button>
          {state && state.totalDays > 1 && (
            <button className="btn btn-on-dark" disabled={busy || state.day >= state.totalDays - 1 || !run} onClick={() => action("/api/run", { nextDay: true })} title="Apply what fans did overnight, then run the 9 am pull">
              Next day
            </button>
          )}
          <details className="menu">
            <summary className="btn btn-on-dark">More</summary>
            <div className="menu-pop">
              <a href="/matrix">Rules matrix</a>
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
              {state && state.teams.length > 1 && (
                <label>
                  Team
                  <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                    {state.teams.map((t) => (
                      <option key={t.teamId} value={t.teamId}>{t.displayName}{t.enabled ? "" : " (sends off)"}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </details>
        </div>
      </header>

      {!state || !lists ? (
        <p className="empty">Loading</p>
      ) : (
        <>
          <section className="ticker">
            {run ? (
              <p>
                <button className="btn-link" onClick={() => setCartsOpen(!cartsOpen)} aria-expanded={cartsOpen}>
                  {run.inputRows} carts in the export{ledger && ledger.fans !== run.inputRows ? `, ${ledger.fans} fans after merging` : ""}
                </button>
                <span>{run.counts.offer ?? 0} new offers</span>
                <span>{run.counts.defer ?? 0} deferred</span>
                <span>{run.counts.hold ?? 0} held</span>
                <span>{(run.counts.skip ?? 0) - waiting} skipped</span>
                {waiting > 0 && <span className="soft">{waiting} already waiting for review</span>}
                <span className="soft">{sentCount} sent so far, {boughtCount} bought after</span>
                <span className="soft">{state.aiCopy ? "AI copy" : "Template copy"}</span>
              </p>
            ) : (
              <p>No run yet. Run engine reads the 9 am stale cart export.</p>
            )}
            {(state.story.length > 0 || todayLog.length > 0) && (
              <button className="btn-link" onClick={() => setLogOpen(!logOpen)} aria-expanded={logOpen}>
                {logOpen ? "Hide what happened today" : "What happened today"}
              </button>
            )}
          </section>
          {cartsOpen && ledger && (
            <section className="daylog cartlog">
              <p className="story">
                Where every cart went. Carts for the same fan and match become one offer, so a fan never gets two messages for one match.
                {ledger.carts !== run!.inputRows && ` ${run!.inputRows - ledger.carts} cart(s) could not be traced: check the export.`}
              </p>
              <table>
                <tbody>
                  {ledger.lines.map((l) => (
                    <tr key={l.d.candidateKey} onClick={() => jumpTo(l)}>
                      <td className="ids">{l.d.cartIds.join(" + ")}</td>
                      <td>{l.d.fanId ?? "No fan"}{l.merged && <span className="soft"> ({l.merged})</span>}</td>
                      <td>
                        {l.where}
                        {l.otherTeam && <span className="soft"> ({l.otherTeam})</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {logOpen && (
            <section className="daylog">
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
          {run?.warnings.map((w, i) => (
            <p className="banner" key={i}>{w}</p>
          ))}
          {team && !team.enabled && <p className="banner">Sends are off for {team.displayName}. Carts are held until onboarding is verified.</p>}

          <div className="desk">
            <aside className="queue">
              <nav className="tabs" role="tablist">
                {(
                  [
                    ["review", "To review"],
                    ["notsent", "Not sent"],
                    ["reviewed", "Reviewed"],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => switchTab(id)}>
                    {label} <span className="n">{lists[id].length}</span>
                  </button>
                ))}
              </nav>

              <div className="filters">
                <input type="search" placeholder="Search fan, cart or match" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
                <div className="filter-row">
                  {tab === "notsent" ? (
                    <select value={outcomeFilter} onChange={(e) => setOutcomeFilter(e.target.value as NotSentFilter)} aria-label="Why not sent">
                      <option value="all">All reasons</option>
                      <option value="hold">Held: needs a fix</option>
                      <option value="defer">Deferred: next run</option>
                      <option value="skip">Skipped: no message</option>
                    </select>
                  ) : (
                    <select value={offerFilter} onChange={(e) => setOfferFilter(e.target.value as OfferFilter)} aria-label="Offer type">
                      <option value="all">All offers</option>
                      {Object.entries(OFFER_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  )}
                  <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value as StageFilter)} aria-label="Fan type">
                    <option value="all">All fans</option>
                    {Object.entries(STAGE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
              </div>

              <ol className="rows">
                {visible.map((it) => (
                  <li key={it.id}>
                    <QueueRow item={it} on={current?.id === it.id} now={now} onPick={() => setSelected(it.id)} />
                  </li>
                ))}
              </ol>
              {!visible.length && (
                <p className="empty">
                  {lists[tab].length
                    ? "Nothing matches these filters."
                    : tab === "review"
                      ? run
                        ? "All caught up. New offers show up after the next run."
                        : "Run engine to read today's carts."
                      : tab === "notsent"
                        ? "Every cart in the last run became an offer."
                        : "Nothing reviewed yet."}
                </p>
              )}
              <p className="keys">Arrow keys, or j and k, move through the list.</p>
            </aside>

            <section className="pane">
              {!current ? (
                <p className="empty">Pick something from the list.</p>
              ) : current.kind === "offer" ? (
                <OfferDetail
                  key={current.p.id + (current.p.recheck?.at ?? "") + current.p.decision.primaryCartId}
                  proposal={current.p}
                  rows={state.rawRows}
                  rejectReasons={state.rejectReasons}
                  maxDiscountPct={state.maxDiscountPct}
                  codeExpiryHours={team?.codeExpiryHours ?? 72}
                  now={now}
                  stageRules={team?.stageRules ?? []}
                  onDone={afterAction}
                />
              ) : current.kind === "decision" ? (
                <DecisionDetail key={current.id} d={current.d} rows={state.rawRows} stageRules={team?.stageRules ?? []} />
              ) : (
                <ReviewedDetail
                  key={current.id}
                  p={current.p}
                  rows={state.rawRows}
                  stageRules={team?.stageRules ?? []}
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

function QueueRow({ item, on, now, onPick }: { item: Item; on: boolean; now: number; onPick: () => void }) {
  if (item.kind === "decision") {
    const d = item.d;
    return (
      <button className={`row ${on ? "on" : ""}`} onClick={onPick} aria-current={on}>
        <span className={`mark m-${d.outcome}`} aria-hidden />
        <span className="who">{d.fanId ?? d.cartIds[0]}</span>
        <span className="what">{RULE_SHORT[d.reason?.ruleId ?? ""] ?? d.reason?.ruleId}</span>
        <span className="side">{d.outcome === "hold" ? "Held" : d.outcome === "defer" ? "Deferred" : "Skipped"}</span>
      </button>
    );
  }
  const p = item.p;
  const o = item.kind === "offer" ? p.proposed : p.final;
  const due = !!p.watch && now >= new Date(p.watch.until).getTime();
  const changed = !!p.recheck?.changes.length;
  return (
    <button className={`row ${on ? "on" : ""}`} onClick={onPick} aria-current={on}>
      <span className={`mark m-${o.offerType}`} aria-hidden />
      <span className="who">
        {p.fanId}
        {item.kind === "offer" && (p.watch || changed) ? (
          <i className={`flag ${due ? "due" : changed ? "changed" : ""}`} title={due ? "Follow up due" : changed ? "Changed since proposed" : "Watching"} />
        ) : null}
      </span>
      <span className="what">
        <OfferPill type={o.offerType}>{offerTitle(o)}</OfferPill>
        <span className="match">{p.cartIds.length > 1 && <b className="ncarts">{p.cartIds.length} carts</b>}{shortMatch(p.matchLabel)}</span>
      </span>
      <span className="side">{item.kind === "offer" ? expiresIn(p.expiresAt, now) : p.outcome ? "Bought" : (STATUS_LABEL[p.status] ?? p.status)}</span>
    </button>
  );
}

function DecisionDetail({ d, rows, stageRules }: { d: Decision; rows: RawCartRow[]; stageRules: AppStateTeamRules }) {
  const cart = rows.find((r) => r.cartId === d.primaryCartId);
  const preview = d.preview ?? d.offer;
  const title = d.outcome === "hold" ? "Held" : d.outcome === "defer" ? "Deferred" : "Skipped";
  const what =
    d.outcome === "hold" ? "Needs a person to fix the data or setup. Nothing goes to the fan until then." : d.outcome === "defer" ? "Rechecked on the next run." : "No message should go out.";
  return (
    <article className="detail">
      <header className="detail-head">
        <div>
          <h2>{d.fanId ?? "Unknown fan"}</h2>
          <div className="sub">
            {preview && <><FanType stage={preview.stage} why={preview.stageWhy} rules={stageRules} />, </>}
            {cart ? shortMatch(cart.match) : d.cartIds.join(", ")}
            {d.cartIds.length > 1 ? `, ${d.cartIds.length} carts merged` : ""}
          </div>
        </div>
        <span className={`state s-${d.outcome}`}>{title}</span>
      </header>
      <p className="lede">{d.reason?.detail}</p>
      <p className="hint-line">{what}</p>
      {preview && d.outcome === "defer" && (
        <p className="verdict">
          Next run, if nothing changes: <OfferPill type={preview.offerType}>{offerTitle(preview)}</OfferPill> <span className="by">by {channelLabel(preview.channel)}</span>
        </p>
      )}
      <Scenario cart={cart} />
      {cart ? <WhyPanel decision={d} rows={rows} drivers={preview?.drivers ?? []} actual={preview} /> : null}
    </article>
  );
}

function ReviewedDetail({ p, msg, rows, stageRules, onDone }: { p: Proposal; msg?: OutboxMessage; rows: RawCartRow[]; stageRules: AppStateTeamRules; onDone: () => void }) {
  const [showMessage, setShowMessage] = useState(false);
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

  return (
    <article className="detail">
      <header className="detail-head">
        <div>
          <h2>{p.fanId}</h2>
          <div className="sub">
            <FanType stage={o.stage} why={o.stageWhy} rules={stageRules} />, {shortMatch(p.matchLabel)}
          </div>
        </div>
        <span className={`state s-${p.outcome ? "bought" : p.status}`}>{p.outcome ? "Bought" : (STATUS_LABEL[p.status] ?? p.status)}</span>
      </header>

      <p className="verdict">
        <OfferPill type={o.offerType}>{offerTitle(o)}</OfferPill>
        <span className="by">by {channelLabel(o.channel)}</span>
        {p.review?.edited && <span className="changed">edited from {offerTitle(p.proposed).toLowerCase()}</span>}
      </p>

      {p.outcome && (
        <p className="result">
          Bought {p.outcome.via === "code" ? "with the code" : "at full price"}, {p.outcome.hoursAfterSend} hrs after the message.
          {p.outcome.via === "purchase" && " They may have bought anyway. A holdout group is how we would know."}
        </p>
      )}
      {p.status === "rejected" && (
        <p className="lede">
          Rejected: {p.review?.rejectReason}
          {p.review?.note ? `. ${p.review.note}` : ""}
        </p>
      )}
      {p.status === "sent" && p.review?.note && <p className="lede">Note: {p.review.note}</p>}
      {p.blockedReason && <p className="lede">{p.blockedReason}</p>}
      {p.code && <p className="hint-line">Code {p.code.code}, expires {new Date(p.code.expiresAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric" })}</p>}
      <Scenario cart={cart} />

      {msg && (
        <section className="message-block">
          <div className="message-bar">
            <button className="disclose" aria-expanded={showMessage} onClick={() => setShowMessage(!showMessage)}>
              {msg.channel === "sales_rep" ? "Task in the sales queue" : `What the fan got by ${msg.channel}`}
              {!showMessage && <span className="preview">{msg.subject ?? msg.body.slice(0, 70)}</span>}
            </button>
          </div>
          {showMessage && (
            <div className="message">
              {msg.subject && <p className="subject">{msg.subject}</p>}
              <p className="body">{msg.body}</p>
            </div>
          )}
        </section>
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
      {p.status === "sent" && !p.outcome && (
        <div className="actions">
          {followOpen ? (
            <div className="confirm-box">
              <input value={followNote} onChange={(e) => setFollowNote(e.target.value)} placeholder="What should the salesperson do?" />
              <p className="hint-line">Goes to the sales queue. The fan never gets a second automated message.</p>
              <div className="action-row">
                <button className="btn btn-primary" disabled={!followNote.trim()} onClick={followUp}>Create follow up</button>
                <button className="btn btn-quiet" onClick={() => setFollowOpen(false)}>Back</button>
              </div>
            </div>
          ) : (
            <div className="action-row">
              <button className="btn" onClick={() => setFollowOpen(true)}>Follow up with a salesperson</button>
            </div>
          )}
          {err && <p className="error">{err}</p>}
        </div>
      )}

      <WhyPanel decision={p.decision} rows={rows} drivers={p.proposed.drivers} actual={p.proposed} />
    </article>
  );
}
