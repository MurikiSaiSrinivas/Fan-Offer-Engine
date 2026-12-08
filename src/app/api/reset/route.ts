import { NextResponse } from "next/server";
import { emptyStore } from "@/store/types";
import { DATASETS, dayZero, seedHistory, store } from "@/server/context";

/** Demo only: wipe everything and start the clock at day 0, 9 am. Body { dataset } switches the input data. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { dataset?: string };
  const start = dayZero();
  store.update((d) => {
    const dataset = body.dataset && DATASETS[body.dataset] ? body.dataset : d.dataset;
    Object.assign(d, emptyStore(), { dataset, clockStart: start.toISOString() });
    seedHistory(d, DATASETS[dataset]?.history, start);
  });
  return NextResponse.json({ ok: true });
}
