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
