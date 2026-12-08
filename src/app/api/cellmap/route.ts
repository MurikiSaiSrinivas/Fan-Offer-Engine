import { NextResponse } from "next/server";
import { cellMap } from "@/engine/matrix";
import { currentDataset, currentDay, store } from "@/server/context";

/** GET ?cartId=&fanId= : the rules grid for one cart, with the fan's account profile. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cartId = url.searchParams.get("cartId");
  const fanId = url.searchParams.get("fanId");
  const data = store.read();
  const ds = currentDataset();
  const today = currentDay(data.simulatedHours, ds).day;
  const rows = ds.days.filter((d) => d.day <= today).flatMap((d) => d.rows);
  const cart = [...rows].reverse().find((r) => r.cartId === cartId);
  if (!cart) return NextResponse.json({ error: "Cart not found" }, { status: 404 });
  // Guest carts carry no profile: take history and shop spend from the fan's account row.
  const account = fanId ? [...rows].reverse().find((r) => r.fanId === fanId) : undefined;
  const base = account && cart.fanId !== fanId
    ? { ...cart, lifetimeTickets: account.lifetimeTickets, lastPurchase: account.lastPurchase, seasonPass: account.seasonPass, shopSpend12mo: account.shopSpend12mo }
    : cart;
  return NextResponse.json(cellMap(base));
}
