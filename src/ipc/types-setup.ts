/* The setup checklist's types (ADR-0172 D8; ENG-2753): the wire shapes of
 * src-tauri/src/setup.rs, which maps the premium KnowledgeReview,
 * SoftCosts and ChangeLogSetup planes, and the OrgDirectoryAdmin response
 * times and role review (ENG-2754). Times are unix milliseconds (0 = none).
 */

/** The capabilities the setup procedures' planes are advertised under. */
export const KNOWLEDGE_REVIEW_CAPABILITY = 'knowledge-review';
export const SOFT_COSTS_CAPABILITY = 'soft-costs';

// ---- Domain knowledge (ENG-2750) ----

export interface KnowledgeSet {
  set_id: string;
  title: string;
  scope: string;
  revision: number;
  area_owner: string;
  drafting: string;
  /** Candidates no decision covers yet. */
  open: number;
  /** Candidates you may not read. */
  hidden: number;
}

export interface KnowledgeValue {
  predicate: string;
  /** text | number | decimal | date | entity */
  type: string;
  text: string;
  number: number;
  date_unix_ms: number;
  entity_ref: string;
  decimal: string;
}

export interface KnowledgeCitation {
  evidence_id: string;
  span: string;
}

export interface KnowledgeCandidate {
  candidate_id: string;
  kind: string;
  entity_id: string;
  values: KnowledgeValue[];
  evidence_id: string;
  citations: KnowledgeCitation[];
  asserted_by: string;
  asserted_at_unix_ms: number;
  /** '' while open; the decision once one covers it. */
  decided: string;
  classification: string[];
}

export interface KnowledgeSetReview {
  set: KnowledgeSet | null;
  candidates: KnowledgeCandidate[];
}

export const KNOWLEDGE_ACTIONS = ['keep', 'fix', 'reject'] as const;
export type KnowledgeAction = (typeof KNOWLEDGE_ACTIONS)[number];

export interface KnowledgeDecision {
  candidate_id: string;
  action: KnowledgeAction;
  /** The corrected values of a fix. */
  amend: KnowledgeValue[];
  citations: KnowledgeCitation[];
}

/** The approval a review raised for the area owner. */
export interface SubmittedReview {
  approval_id: string;
  state: string;
  beneficiary: string;
  preview: string;
  deduped: boolean;
}

// ---- Soft costs (ENG-2751) ----

export interface UnconfirmedCost {
  rule_id: string;
  version: number;
  owner: string;
  expression: string;
  amount: string;
  currency: string;
  unit: string;
  source: string;
  classification: string[];
  evidence_refs: string[];
}

export interface CostFix {
  amount: string;
  currency: string;
  unit: string;
  note: string;
}

/** The bounded rule backtest every rule activation carries (ADR-0163 D6). */
export interface CostBacktest {
  entities: string[];
  from_unix_ms: number;
  to_unix_ms: number;
  step: string;
  max_evaluations: number;
}

/** The activation a confirmation raised; the rule owner's approval confirms. */
export interface ConfirmedCost {
  rule: string;
  approval_id: string;
  state: string;
  beneficiary: string;
  preview: string;
  joined: boolean;
  deduped: boolean;
}

// ---- Change log (ENG-2752) ----

export interface ChangeLogCoverage {
  kind: string;
  property: string;
  coverage: string;
  known_gaps: string;
  confirmed: boolean;
}

export interface ChangeLogState {
  ingress_id: string;
  display_name: string;
  state: string;
  mapping_revision: number;
  /** A change log is declared in the mapping. */
  declared: boolean;
  match_path: string;
  match_equals: string;
  fields: Record<string, string>;
  known_gaps: string;
  delivered: string;
  adapter_models: string[];
  coverage: ChangeLogCoverage[];
  /** The declared change log as JSON ('' when none). */
  change_log_json: string;
}

export interface ConnectedChangeLog {
  mapping_revision: number;
  state: ChangeLogState | null;
  deduped: boolean;
}

// ---- Response times and role review (ADR-0168 D3; ENG-2754) ----

export interface ResponseTimeValue {
  seconds: number;
  /** directory (imported) | setup (entered on this screen) */
  source: string;
  by: string;
  at_unix_ms: number;
  reason: string;
}

/** A person's or a role's response time: the waiting draft and the time in force. */
export interface ResponseTime {
  /** person | role */
  subject_kind: string;
  subject: string;
  display_name: string;
  draft: ResponseTimeValue | null;
  confirmed: ResponseTimeValue | null;
  version: number;
}

export interface ResponseTimes {
  /** The directory attribute person drafts are imported from; '' when none. */
  attribute: string;
  times: ResponseTime[];
}

/** A role a mapping rule granted a person, and its review (a record only). */
export interface RoleGrant {
  principal_id: string;
  display_name: string;
  role: string;
  reviewed: boolean;
  reviewed_by: string;
  reviewed_at_unix_ms: number;
  note: string;
}

// ---- Metrics go-live (ADR-0179 D6, D7; ENG-2907) ----

/** The capability the Metrics procedure's plane is advertised under. */
export const METRICS_SETUP_CAPABILITY = 'metrics-setup';

/** Where a metric version stands on the go-live gate. */
export type MetricState =
  | 'not_checked'
  | 'mismatched'
  | 'waiting_for_finance'
  | 'ready'
  | 'waiting_for_go_live'
  | 'live'
  | 'no_reconciliation';

export interface MetricReconciliation {
  /** connector | upload */
  source: string;
  connector: string;
  report: string;
  /** day | week | month | quarter | year */
  grain: string;
  tolerance_abs: string;
  tolerance_rel: number;
  currency_rounding: number;
  /** The deployment reads the connector's report; otherwise figures are uploaded. */
  connector_reads_report: boolean;
}

export interface MetricPeriodCheck {
  check_id: string;
  period_start_unix_ms: number;
  period_end_unix_ms: number;
  run_id: string;
  cambrian_value: string;
  source_value: string;
  source_kind: string;
  difference: string;
  matched: boolean;
  reason: string;
  checked_by: string;
  checked_at_unix_ms: number;
  accepted_by: string;
  accepted_reason: string;
  acceptance_pending: boolean;
}

export interface MetricVersion {
  ref: string;
  metric_id: string;
  version: number;
  name: string;
  label: string;
  description: string;
  metric_type: string;
  owner_role: string;
  package: string;
  reconciliation: MetricReconciliation | null;
  state: MetricState;
  checks: MetricPeriodCheck[];
  pending_approval_id: string;
}

export interface MetricUpload {
  /** YYYY-MM-DD */
  period_start: string;
  value: string;
  /** Where the figure comes from (required). */
  evidence: string;
}

export interface MetricChecks {
  checks: MetricPeriodCheck[];
  deduped: boolean;
}

export interface MetricApproval {
  approval_id: string;
  state: string;
  preview: string;
  deduped: boolean;
}
