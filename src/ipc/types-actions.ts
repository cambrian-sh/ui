/* An action's decision records (ADR-0169 D9; ENG-2697) and the action
 * approvals waiting for you with their decision part (ENG-2721), mirroring
 * src-tauri/src/actions.rs field for field. Times are Unix milliseconds; 0 = absent.
 */

export interface DecisionOption {
  id: string;
  summary: string;
  /** What the option points at: an action type <id>@<version> or a study candidate id. */
  ref: string;
}

/** The expected outcome with its check date and where it is read. */
export interface ExpectedOutcome {
  measure: string;
  statement: string;
  /** Absent when the expectation is not a number. */
  value: number | null;
  unit: string;
  check_at_unix_ms: number;
  entity: string;
  property: string;
  /** "higher", "lower" or "" (read from the value against the forecast). */
  better: string;
}

export interface ForecastResult {
  name: string;
  value_json: string;
  has_estimate: boolean;
  kind: string;
  interval: string;
  coverage: number;
  lower: number;
  upper: number;
}

/** The do-nothing forecast as frozen at approval. */
export interface FrozenForecast {
  method: string;
  citation_id: string;
  computation_id: string;
  generation: string;
  validation_report: string;
  results: ForecastResult[];
  computed_at_unix_ms: number;
}

/** One decision: an action approved under one authority. */
export interface DecisionRecord {
  id: string;
  action_key: string;
  namespace: string;
  action_type: string;
  approval_id: string;
  standing_id: string;
  decided_by: string;
  decided_at_unix_ms: number;
  objective: string;
  options: DecisionOption[];
  choice: string;
  evidence: string[];
  expected: ExpectedOutcome;
  /** Absent when no forecast could be admitted; `no_forecast` says why. */
  forecast: FrozenForecast | null;
  no_forecast: string;
  learning_excluded: boolean;
  missing: string[];
}

/** One action as its page shows it (ENG-2729); mirrors src-tauri/src/actions.rs Action. */
export interface Action {
  key: string;
  namespace: string;
  action_type: string;
  operation: string;
  subject: string;
  target_system: string;
  target_kind: string;
  target_record: string;
  target_version: string;
  payload_json: string;
  evidence: string[];
  decision_objective: string;
  proposed_by: string;
  agent_id: string;
  beneficiary: string;
  cost: number;
  currency: string;
  state: string;
  detail: string;
  approval_id: string;
  standing_id: string;
  second_channel_id: string;
  claim: string;
  risk_level: string;
  risk_reasons: string[];
  attempts: number;
  created_at_unix_ms: number;
  updated_at_unix_ms: number;
  /** Absent when the proposal stated no decision part. */
  decision: DecisionPart | null;
}

/** A proposal's decision part, as the approver reads it before approving. */
export interface DecisionPart {
  /** Alternatives considered besides the action and doing nothing. */
  options: DecisionOption[];
  expected: ExpectedOutcome;
  /** Citation id of the do-nothing forecast; "" when none was stated. */
  do_nothing_forecast: string;
}

/** One action approval you may answer (the kernel lists only those its approval fence admits you to). */
export interface ActionToApprove {
  approval_id: string;
  /** The per-action approval or the second-channel check. */
  class: string;
  action_key: string;
  action_type: string;
  preview: string;
  claim: string;
  reasons: string[];
  raised_at_unix_ms: number;
  expires_at_unix_ms: number;
  /** Absent when the proposal stated none, and on a second-channel check. */
  decision: DecisionPart | null;
}
