/* The setup checklist's IPC (ADR-0172 D8; ENG-2753). Spread into `ipc` in
 * client.ts; the mock twin is ipc/setup-mock.ts.
 *
 * Every method invokes a Tauri command in src-tauri/src/setup.rs (+ lib.rs):
 * domain-knowledge review (capability `knowledge-review`), soft-cost
 * confirmation (`soft-costs`), change-log connection (`ingress-studio`), and
 * response times and role review (`org-directory`, ENG-2754), and the
 * metrics go-live gate (`metrics-setup`, ENG-2907, src-tauri/src/metrics_setup.rs).
 * `command_id` is generated in the Rust core; `reason` is the audit reason.
 */

import { invoke } from '@tauri-apps/api/core';
import type * as s from './types-setup';

export const setupClient = {
  /** The knowledge sets you may read, with their open counts. */
  listKnowledgeSets: (namespace = ''): Promise<s.KnowledgeSet[]> =>
    invoke<s.KnowledgeSet[]>('op_setup_list_knowledge_sets', { namespace }),
  /** One set's candidates as you may read them. */
  getKnowledgeReview: (setId: string, namespace = ''): Promise<s.KnowledgeSetReview> =>
    invoke<s.KnowledgeSetReview>('op_setup_get_knowledge_review', { namespace, set_id: setId }),
  /** One review of a set, raised as one approval for its area owner. */
  submitKnowledgeReview: (
    setId: string,
    candidateIds: string[],
    decisions: s.KnowledgeDecision[],
    reason: string,
    namespace = '',
  ): Promise<s.SubmittedReview> =>
    invoke<s.SubmittedReview>('op_setup_submit_knowledge_review', {
      namespace,
      set_id: setId,
      candidate_ids: candidateIds,
      decisions,
      reason,
    }),
  /** Soft costs no person has confirmed. */
  listSoftCosts: (): Promise<s.UnconfirmedCost[]> => invoke<s.UnconfirmedCost[]>('op_setup_list_soft_costs'),
  /** Confirm a drafted cost as it is (`fix` null) or with your figure. */
  confirmSoftCost: (
    ruleId: string,
    version: number,
    fix: s.CostFix | null,
    expiryHours: number,
    backtest: s.CostBacktest,
    reason: string,
  ): Promise<s.ConfirmedCost> =>
    invoke<s.ConfirmedCost>('op_setup_confirm_soft_cost', {
      rule_id: ruleId,
      version,
      fix,
      expiry_hours: expiryHours,
      backtest,
      reason,
    }),
  /** Every installed metric version and where it stands on the go-live gate (ENG-2907). */
  listMetricVersions: (): Promise<s.MetricVersion[]> => invoke<s.MetricVersion[]>('op_setup_list_metric_versions'),
  /** Check periods of a version against its source report; uploads when the connector does not read it. */
  checkMetricPeriods: (
    metricId: string,
    version: number,
    periodStarts: string[],
    uploads: s.MetricUpload[],
  ): Promise<s.MetricChecks> =>
    invoke<s.MetricChecks>('op_setup_check_metric_periods', {
      metric_id: metricId,
      version,
      period_starts: periodStarts,
      uploads,
    }),
  /** Ask a finance-role approver to accept a mismatched period, with your reason. */
  requestMetricAcceptance: (checkId: string, reason: string, expiryHours: number): Promise<s.MetricApproval> =>
    invoke<s.MetricApproval>('op_setup_request_metric_acceptance', { check_id: checkId, reason, expiry_hours: expiryHours }),
  /** Ask the holders of the metric's owner role to put the version live. */
  requestMetricGoLive: (metricId: string, version: number, checkIds: string[], expiryHours: number): Promise<s.MetricApproval> =>
    invoke<s.MetricApproval>('op_setup_request_metric_golive', {
      metric_id: metricId,
      version,
      check_ids: checkIds,
      expiry_hours: expiryHours,
    }),
  /** Every ingress's change-log state. */
  listChangeLogs: (ingressId = ''): Promise<s.ChangeLogState[]> =>
    invoke<s.ChangeLogState[]>('op_setup_list_change_logs', { ingress_id: ingressId }),
  /** Connect (or change) an ingress's change log as a new mapping revision. */
  connectChangeLog: (
    ingressId: string,
    baseRevision: number,
    changeLogJson: string,
    reason: string,
  ): Promise<s.ConnectedChangeLog> =>
    invoke<s.ConnectedChangeLog>('op_setup_connect_change_log', {
      ingress_id: ingressId,
      base_revision: baseRevision,
      change_log_json: changeLogJson,
      reason,
    }),
  /** Every person and role response time, drafts and confirmed. */
  listResponseTimes: (): Promise<s.ResponseTimes> => invoke<s.ResponseTimes>('op_setup_list_response_times'),
  /** Enter a draft time for a role or a person: hours ("4") or a duration ("90m"). */
  draftResponseTime: (subjectKind: string, subject: string, value: string, reason: string): Promise<s.ResponseTime> =>
    invoke<s.ResponseTime>('op_setup_draft_response_time', { subject_kind: subjectKind, subject, value, reason }),
  /** Confirm the waiting draft; `seconds` is the value you saw. */
  confirmResponseTime: (subjectKind: string, subject: string, seconds: number, reason: string): Promise<s.ResponseTime> =>
    invoke<s.ResponseTime>('op_setup_confirm_response_time', { subject_kind: subjectKind, subject, seconds, reason }),
  /** Drop the waiting draft; a confirmed time stays. */
  rejectResponseTime: (subjectKind: string, subject: string, reason: string): Promise<s.ResponseTime> =>
    invoke<s.ResponseTime>('op_setup_reject_response_time', { subject_kind: subjectKind, subject, reason }),
  /** Every role a mapping rule granted, with its review. */
  listRoleGrants: (): Promise<s.RoleGrant[]> => invoke<s.RoleGrant[]>('op_setup_list_role_grants'),
  /** Record that you reviewed a rule-derived role; the grant is unchanged. */
  reviewRoleGrant: (principalId: string, role: string, reason: string): Promise<s.RoleGrant> =>
    invoke<s.RoleGrant>('op_setup_review_role_grant', { principal_id: principalId, role, reason }),
};
