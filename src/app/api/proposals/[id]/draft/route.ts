import { NextResponse } from "next/server";
import { z } from "zod";
import { fanFacts } from "@/adapters/copy/copyWriter";
import { templateCopyWriter } from "@/adapters/copy/template";
import { getTeamConfig } from "@/engine/config";
import { applyEdits } from "@/engine/review";
import { currentDataset, store } from "@/server/context";

const Body = z.object({
  offerType: z.enum(["promo_code", "reminder", "merch_addon", "loyalty_perk", "sales_task"]),
  discountPct: z.number().int().optional(),
  channel: z.enum(["email", "push"]).optional(),
});

/** Fresh template copy for an edited offer type, so the marketer starts from text that matches. Nothing is saved. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, errors: ["Bad offer type."] }, { status: 400 });
  const data = store.read();
  const p = data.proposals.find((x) => x.id === id);
  if (!p) return NextResponse.json({ ok: false, errors: ["Proposal not found."] }, { status: 404 });
  const profile = data.profiles[`${p.teamId}|${p.fanId}`];
  const consent = profile?.consent ?? { email: null, push: null };
  const applied = applyEdits(p, parsed.data, consent);
  if ("errors" in applied) return NextResponse.json({ ok: false, errors: applied.errors }, { status: 422 });
  const cart = currentDataset().days.flatMap((d) => d.rows).find((r) => r.cartId === p.decision.primaryCartId);
  const copy = await templateCopyWriter.write({
    team: getTeamConfig(p.teamId)!,
    offer: applied.final,
    matchLabel: p.matchLabel,
    section: cart?.section ?? "your section",
    seats: cart ? Number(cart.seats) || null : null,
    daysUntilMatch: Number(/in (\d+) day/.exec(p.matchLabel)?.[1] ?? NaN) || null,
    fan: fanFacts(profile, applied.final.stage, /app/i.test(cart?.source ?? "") ? "app" : "web"),
  });
  return NextResponse.json({ ok: true, final: applied.final, copy, consent });
}
