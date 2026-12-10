"use client";

import { useEffect, useMemo, useState } from "react";
import type { MATRIX_DIMENSIONS, MatrixCell, matrixRanges } from "@/engine/matrix";

type Dims = typeof MATRIX_DIMENSIONS;
type Ranges = ReturnType<typeof matrixRanges>;


export default function MatrixPage() {
  const [data, setData] = useState<{ dimensions: Dims; ranges: Ranges; cells: MatrixCell[] } | null>(null);
  const [cart, setCart] = useState("$90");
  const [shop, setShop] = useState("$80");
  const [picked, setPicked] = useState<MatrixCell | null>(null);
  useEffect(() => void fetch("/api/matrix").then((r) => r.json()).then(setData), []);

  const shown = useMemo(() => data?.cells.filter((c) => c.cart === cart && c.shop === shop) ?? [], [data, cart, shop]);

  if (!data) return <p className="empty">Loading</p>;
  const D = data.dimensions;
  const R = data.ranges;
  const cartRange = R.cart.find((r) => r.value === cart)!;
  const shopRange = R.shop.find((r) => r.value === shop)!;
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
        <div className="ranges">
          <Seg label="Cart value" options={R.cart} value={cart} onChange={setCart} />
          <Seg label="Shop spend, last 12 months" options={R.shop} value={shop} onChange={setShop} />
        </div>
        <p className="range-note">
          {cartRange.hint} {shopRange.hint} Click any box for the full reason.
        </p>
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
            <p className="hint-line">{picked.sold} sold, {picked.days} days out, {R.cart.find((r) => r.value === picked.cart)?.label.toLowerCase()} cart, shop spend {R.shop.find((r) => r.value === picked.shop)?.label.toLowerCase()}</p>
            <p>{picked.reason}</p>
          </section>
        )}
      </main>
    </div>
  );
}

function Seg({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="seg-group" role="radiogroup" aria-label={label}>
      <span className="seg-label">{label}</span>
      <div className="seg">
        {options.map((o) => (
          <button key={o.value} role="radio" aria-checked={o.value === value} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
