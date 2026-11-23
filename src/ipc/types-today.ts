/* The Today queue plane's types (ADR-0168 D9; ENG-2638), mirroring
 * src-tauri/src/today.rs field for field. Times are Unix milliseconds; 0 = absent.
 */

/** monitor_episode: a monitor item. approval: a hub approval waiting for you. */
export type TodayKind = 'monitor_episode' | 'approval' | (string & {});

/** The D7 priority classes; data_quality items are a list of their own. */
export type TodayClass = 'safety_legal' | 'verified_breach' | 'other' | 'data_quality' | (string & {});

export type CloseReason = 'fixed' | 'false_alarm' | 'cleared_by_itself';

export const CLOSE_REASONS: readonly { value: CloseReason; label: string }[] = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'false_alarm', label: 'False alarm' },
  { value: 'cleared_by_itself', label: 'Cleared by itself' },
];

export interface TodayEstimate {
  value: number;
  low: number;
  high: number;
  method: string;
}

/** What ranking reads within a class. Unstated inputs stay absent. */
export interface TodayRankInputs {
  deadline_unix_ms: number;
  loss: TodayEstimate | null;
  /** "not_estimated" unless a declared method estimated the loss. */
  loss_status: string;
  confidence: number | null;
  actionability: string;
}

export interface TodayReason {
  kind: string;
  input: string;
  detail: string;
}

export interface TodayItem {
  id: string;
  kind: TodayKind;
  /** The episode id or approval id the item refers to. */
  ref_id: string;
  person: string;
  title: string;
  object_id: string;
  class: TodayClass;
  rank: TodayRankInputs;
  evidence: string[];
  /** rule@version */
  rule: string;
  monitor_id: string;
  monitor_version: number;
  state: string;
  cannot_check: boolean;
  reasons: TodayReason[];
  opened_at_unix_ms: number;
  updated_at_unix_ms: number;
  closed_at_unix_ms: number;
  closed_by: string;
  close_reason: string;
  /** The method-run citation the loss estimate rests on; "" when no loss method ran or the loss is withheld (ENG-2718). */
  loss_citation: string;
  /** Why the loss method gave no estimate (a blocked run, an unknown input); "" otherwise. */
  loss_cause: string;
  /** The incident the item joined by its monitor's declared group (ADR-0168 D6); "" when none. */
  incident_id: string;
}

export interface TodayCloseResult {
  item: TodayItem | null;
  deduped: boolean;
}

export interface MonitorPrecision {
  monitor_id: string;
  owner: string;
  latest_version: number;
  closed: number;
  fixed: number;
  false_alarm: number;
  cleared_by_itself: number;
  /** false with nothing closed: the rates then mean nothing. */
  has_data: boolean;
  precision: number;
  false_alarm_rate: number;
}

/** What one item was grouped on (ADR-0168 D6). Details about a member you may not see are withheld; basis and gap stay. */
export interface GroupingEvidence {
  /** shared_object | linked_object | relationship */
  basis: string;
  with_item_id: string;
  objects: string[];
  link_id: string;
  link_relation: string;
  relationship: string;
  relationship_revision: number;
  gap_seconds: number;
  /** The two monitor versions whose declarations matched. */
  versions: string[];
}

export interface IncidentMember {
  item_id: string;
  monitor_id: string;
  /** "" when you may not see the object. */
  object_id: string;
  joined_at_unix_ms: number;
  evidence: GroupingEvidence | null;
  ungrouped: boolean;
  ungrouped_at_unix_ms: number;
  ungrouped_by: string;
  ungroup_reason: string;
}

/** Items of several monitors grouped as one problem, as you may see it (ENG-2749). */
export interface Incident {
  incident_id: string;
  group: string;
  opened_at_unix_ms: number;
  members: IncidentMember[];
  /** Member items you may not see. */
  hidden: number;
}

export interface UngroupResult {
  incident: Incident | null;
  deduped: boolean;
}
