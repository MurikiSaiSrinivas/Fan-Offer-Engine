// The ordered list of gates. Order matters: holds, then skips, then defer.
// Add a gate: import it and place it in the list. Remove a gate: delete its line.
// The golden tests show exactly which outcomes a change affects.

import type { Candidate, NonOfferOutcome, TraceStep } from "../model/types";
import type { Gate, RuleContext } from "./gate";
import {
  alreadyBought,
  alreadyProposed,
  consentGate,
  criticalData,
  frequencyCap,
  intentFaded,
  matchTiming,
  teamEnabled,
  tooFresh,
} from "./rules";

export const GATES: readonly Gate[] = [
  teamEnabled,
  criticalData,
  matchTiming,
  alreadyBought,
  consentGate,
  alreadyProposed,
  frequencyCap,
  intentFaded,
  tooFresh,
];

export interface GateVerdict {
  stoppedBy: { gate: Gate; outcome: NonOfferOutcome; detail: string } | null;
  trace: TraceStep[];
}

export function runGates(c: Candidate, ctx: RuleContext, gates: readonly Gate[] = GATES): GateVerdict {
  const trace: TraceStep[] = [];
  let stoppedBy: GateVerdict["stoppedBy"] = null;
  for (const gate of gates) {
    const base = { stage: "gate" as const, ruleId: gate.id, label: gate.label };
    if (stoppedBy) {
      trace.push({ ...base, status: "skipped", detail: "Not evaluated.", fieldsUsed: [] });
      continue;
    }
    const r = gate.check(c, ctx);
    trace.push({ ...base, status: r.status, detail: r.detail, fieldsUsed: gate.fieldsUsed });
    if (r.status === "stop") stoppedBy = { gate, outcome: gate.outcome, detail: r.detail };
  }
  return { stoppedBy, trace };
}
