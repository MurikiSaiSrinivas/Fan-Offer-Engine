import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectProposal } from "@/engine/review";
import { demoNow, store } from "@/server/context";

const Body = z.object({ reason: z.string(), note: z.string().max(500).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, errors: ["Pick a reject reason."] }, { status: 400 });
  const result = rejectProposal(store, id, parsed.data.reason, demoNow(), parsed.data.note);
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
