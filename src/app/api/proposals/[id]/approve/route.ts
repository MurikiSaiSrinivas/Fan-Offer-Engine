import { NextResponse } from "next/server";
import { z } from "zod";
import { approveProposal } from "@/engine/review";
import { delivery, demoNow, store } from "@/server/context";

const Body = z.object({
  offerType: z.enum(["promo_code", "reminder", "merch_addon", "loyalty_perk", "sales_task"]).optional(),
  discountPct: z.number().int().optional(),
  channel: z.enum(["email", "push"]).optional(),
  subject: z.string().max(200).nullable().optional(),
  body: z.string().max(2000).optional(),
  note: z.string().max(500).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  const { note, ...edits } = parsed.data;
  const result = await approveProposal(store, delivery, id, edits, demoNow(), note);
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
