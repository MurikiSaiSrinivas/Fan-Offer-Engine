import { NextResponse } from "next/server";
import { advanceAndRun } from "@/engine/timeline";
import { copyWriter, currentDataset, store } from "@/server/context";

/** The daily run. Body { nextDay: true } jumps to the next 9 am pull. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { nextDay?: boolean };
  const result = await advanceAndRun(store, currentDataset(), { nextDay: body.nextDay, copyWriter });
  if (!result.ok) return NextResponse.json(result, { status: 422 });
  const { run, day } = result;
  return NextResponse.json({ ok: true, day, run: { id: run.id, status: run.status, counts: run.counts, warnings: run.warnings, haltReason: run.haltReason } });
}
