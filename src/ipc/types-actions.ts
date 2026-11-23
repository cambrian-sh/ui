/* An action's decision records (ADR-0169 D9; ENG-2697), mirroring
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
