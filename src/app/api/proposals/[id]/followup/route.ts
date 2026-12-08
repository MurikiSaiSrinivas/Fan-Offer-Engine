import { NextResponse } from "next/server";
import { z } from "zod";
import { followUpProposal } from "@/engine/review";
import { demoNow, store } from "@/server/context";

const Body = z.object({ note: z.string().max(500) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, errors: ["Add a note for the salesperson."] }, { status: 400 });
  const result = followUpProposal(store, id, parsed.data.note, demoNow());
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
