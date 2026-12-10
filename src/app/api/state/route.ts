import { stageLadder } from "@/engine/offers/segment";
import { NextResponse } from "next/server";
import { teamConfigs } from "@/engine/config";
import { REJECT_REASONS } from "@/engine/review";
import { currentDataset, currentDay, DATASETS, demoNow, store } from "@/server/context";

export const dynamic = "force-dynamic";

export async function GET() {
  const data = store.read();
  const teams = [...teamConfigs().values()].map((t) => ({
    teamId: t.teamId,
    displayName: t.displayName,
    enabled: t.enabled,
    theme: t.theme,
    autoMaxPct: t.discounts.autoMaxPct,
    codeExpiryHours: t.antiGaming.codeExpiryHours,
    maxDiscountCents: t.discounts.maxDiscountCents,
    stageRules: stageLadder(t),
  }));
  return NextResponse.json({
    teams,
    rejectReasons: REJECT_REASONS,
    maxDiscountPct: 15,
    latestRun: data.runs.at(-1) ?? null,
    proposals: data.proposals,
    outbox: data.outbox,
    // Each cart as last seen up to today (never future days), so cards show the latest export values.
    rawRows: [
      ...new Map(
        currentDataset()
          .days.filter((d) => d.day <= currentDay(data.simulatedHours, currentDataset()).day)
          .flatMap((d) => d.rows)
          .map((r) => [r.cartId, r]),
      ).values(),
    ],
    todayRows: currentDay(data.simulatedHours, currentDataset()).rows,
    day: currentDay(data.simulatedHours, currentDataset()).day,
    totalDays: currentDataset().days.length,
    story: currentDay(data.simulatedHours, currentDataset()).story,
    dayLog: data.dayLog,
    now: demoNow().toISOString(),
    dataset: data.dataset,
    datasets: Object.entries(DATASETS).map(([id, d]) => ({ id, label: d.label })),
    simulatedHours: data.simulatedHours,
    aiCopy: Boolean(process.env.OPENAI_API_KEY),
  });
}
