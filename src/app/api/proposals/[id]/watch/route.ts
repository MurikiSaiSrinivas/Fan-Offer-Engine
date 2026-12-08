import { NextResponse } from "next/server";
import { z } from "zod";
import { watchProposal } from "@/engine/review";
import { demoNow, store } from "@/server/context";

const Body = z.object({ until: z.string().nullable(), note: z.string().max(300).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, errors: ["Pick a follow up date."] }, { status: 400 });
  const result = watchProposal(store, id, parsed.data.until, demoNow(), parsed.data.note);
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
