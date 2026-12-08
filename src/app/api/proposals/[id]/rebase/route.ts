import { NextResponse } from "next/server";
import { z } from "zod";
import { rebaseProposal } from "@/engine/rebase";
import { copyWriter, currentDataset, currentDay, demoNow, store } from "@/server/context";

const Body = z.object({ cartId: z.string().min(1) });

/** Move a pending offer onto another of the fan's merged carts; the rules rerun on it. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, errors: ["Pick a cart."] }, { status: 400 });
  const data = store.read();
  const ds = currentDataset();
  const today = currentDay(data.simulatedHours, ds);
  const result = await rebaseProposal(store, id, parsed.data.cartId, {
    rows: today.rows,
    identities: ds.identities,
    now: demoNow(),
    hoursSinceExport: data.simulatedHours - today.day * 24,
    copyWriter,
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
