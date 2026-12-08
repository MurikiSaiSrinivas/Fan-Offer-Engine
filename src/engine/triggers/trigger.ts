import type { Candidate, IngestIssue, TriggerId } from "../model/types";

export interface TriggerOutput {
  candidates: Candidate[];
  issues: IngestIssue[];
  inputRows: number;
}

/**
 * A trigger turns a source signal into Candidates. It owns detection only;
 * gates, offer rules, review, and delivery are shared. A second trigger
 * (season pass not renewed, shop only fan) is one more implementation of this.
 */
export interface Trigger<Input> {
  id: TriggerId;
  detect(input: Input): TriggerOutput;
}
