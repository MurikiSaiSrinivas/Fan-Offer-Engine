"use client";

import { useEffect, useMemo, useState } from "react";
import type { MATRIX_DIMENSIONS, MatrixCell } from "@/engine/matrix";

type Dims = typeof MATRIX_DIMENSIONS;


export default function MatrixPage() {
  const [data, setData] = useState<{ dimensions: Dims; cells: MatrixCell[] } | null>(null);
  const [cart, setCart] = useState("$90");
  const [shop, setShop] = useState("$80");
  const [picked, setPicked] = useState<MatrixCell | null>(null);
  useEffect(() => void fetch("/api/matrix").then((r) => r.json()).then(setData), []);

  const shown = useMemo(() => data?.cells.filter((c) => c.cart === cart && c.shop === shop) ?? [], [data, cart, shop]);
  const totals = useMemo(() => {
    const t = new Map<string, number>();
    for (const c of data?.cells ?? []) t.set(c.label, (t.get(c.label) ?? 0) + 1);
    return [...t.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  if (!data) return <p className="empty">Loading</p>;
  const D = data.dimensions;
  const cell = (stage: string, sold: string, days: number) => shown.find((c) => c.stage === stage && c.sold === sold && c.days === days)!;

  return (
    <div className="app">
      <header className="masthead">
        <div className="brand">
          <h1>Rules matrix</h1>
          <span>Every combination of fan, section, timing, cart and shop spend, run through the real engine</span>
        </div>
        <div className="controls">
          <a className="btn btn-on-dark" href="/" style={{ textDecoration: "none" }}>Back to review</a>
        </div>
      </header>
      <main className="matrix-page">
        <p className="hint-line">
          {data.cells.length} combinations: {D.stage.length} fan types, {D.sold.length} sold levels, {D.days.length} timings, {D.cart.length} cart values and {D.shop.length} shop spends. All with email consent, a cart 10 hrs old and no past offers.
        </p>
        <p className="totals">
          {totals.map(([label, n]) => (
            <span key={label}><b>{n}</b>{label}</span>
          ))}
        </p>
        <div className="controls-row">
          <label>Cart value <select value={cart} onChange={(e) => setCart(e.target.value)}>{D.cart.map((v) => <option key={v}>{v}</option>)}</select></label>
          <label>Shop spend, 12 mo <select value={shop} onChange={(e) => setShop(e.target.value)}>{D.shop.map((v) => <option key={v}>{v}</option>)}</select></label>
          <span className="hint-line">Click a cell for the reason.</span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="matrix-grid">
            <thead>
              <tr>
                <th rowSpan={2} />
                {D.sold.map((s) => (
                  <th key={s} colSpan={D.days.length} className="grp">{s === "N/A" ? "Sold % missing" : `${s} sold`}</th>
                ))}
              </tr>
              <tr>
                {D.sold.map((s) => D.days.map((d) => <th key={`${s}${d}`}>{d} days</th>))}
              </tr>
            </thead>
            <tbody>
              {D.stage.map((st) => (
                <tr key={st.id}>
                  <th>{st.label}</th>
                  {D.sold.map((s) =>
                    D.days.map((d) => {
                      const c = cell(st.id, s, d);
                      return (
                        <td key={`${s}${d}`} className={`m-${c.offerType ?? "skip"} ${picked === c ? "picked" : ""}`} onClick={() => setPicked(c)}>
                          {c.label}
                        </td>
                      );
                    }),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {picked && (
          <section className="matrix-pick">
            <h3>{D.stage.find((s) => s.id === picked.stage)?.label}: {picked.label}</h3>
            <p className="hint-line">{picked.sold} sold, {picked.days} days out, {picked.cart} cart, {picked.shop} shop spend</p>
            <p>{picked.reason}</p>
          </section>
        )}
      </main>
    </div>
  );
}
