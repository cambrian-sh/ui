/* Mock twin of ipc/setup-client.ts (dev mock mode, VITE_USE_MOCK_IPC=1, tests
 * and screenshots): one drafted knowledge set, one drafted soft cost and two
 * sources, one with its change log connected.
 */

import type * as s from './types-setup';

export function createSetupMock() {
  const now = Date.now();
  const sets: s.KnowledgeSet[] = [
    {
      set_id: 'fmea-press-line', title: 'Press line FMEA', scope: 'press line', revision: 1, area_owner: 'user:quality-lead',
      drafting: 'drafted from the preserved FMEA spreadsheet', open: 2, hidden: 0,
    },
  ];
  const candidates: s.KnowledgeCandidate[] = [
    {
      candidate_id: 'ki_cand_1', kind: 'dk.failure_mode', entity_id: 'dk.failure_mode/die-wear',
      values: [{ predicate: 'severity', type: 'number', text: '', number: 7, date_unix_ms: 0, entity_ref: '', decimal: '' }],
      evidence_id: 'ev_5d1c3a4b-2e6f-4a7b-8c9d-0e1f2a3b4c5d', citations: [{ evidence_id: 'ev_5d1c3a4b-2e6f-4a7b-8c9d-0e1f2a3b4c5d', span: 'Sheet1!B4' }],
      asserted_by: 'agent:knowledge-drafter', asserted_at_unix_ms: now - 3_600_000, decided: '', classification: [],
    },
    {
      candidate_id: 'ki_cand_2', kind: 'dk.cause', entity_id: 'dk.cause/lubrication',
      values: [{ predicate: 'label', type: 'text', text: 'Insufficient lubrication', number: 0, date_unix_ms: 0, entity_ref: '', decimal: '' }],
      evidence_id: 'ev_5d1c3a4b-2e6f-4a7b-8c9d-0e1f2a3b4c5d', citations: [], asserted_by: 'agent:knowledge-drafter',
      asserted_at_unix_ms: now - 3_600_000, decided: '', classification: [],
    },
  ];
  let costs: s.UnconfirmedCost[] = [
    {
      rule_id: 'overtime', version: 1, owner: 'user:plant-manager', expression: 'overtime_hours <= 8', amount: '12.25',
      currency: 'EUR', unit: 'h', source: 'drafted from data: wage × premium', classification: [], evidence_refs: [],
    },
  ];
  const metricVersions: s.MetricVersion[] = [
    {
      ref: 'sales.gross_margin@2', metric_id: 'sales.gross_margin', version: 2, name: 'gross_margin', label: 'Gross margin',
      description: 'Invoice Analysis margin: untaxed amount less quantity times standard cost', metric_type: 'derived',
      owner_role: 'finance_controller', package: 'sales-metrics@1.0.0',
      reconciliation: { source: 'connector', connector: 'erp', report: 'invoice_analysis.margin', grain: 'month', tolerance_abs: '0.01',
        tolerance_rel: 0, currency_rounding: 2, connector_reads_report: false },
      state: 'not_checked', checks: [], pending_approval_id: '',
    },
    {
      ref: 'sales.cogs@1', metric_id: 'sales.cogs', version: 1, name: 'cogs', label: '', description: '', metric_type: 'simple',
      owner_role: 'finance_controller', package: 'sales-metrics@1.0.0', reconciliation: null, state: 'no_reconciliation', checks: [],
      pending_approval_id: '',
    },
  ];
  const changeLogs: s.ChangeLogState[] = [
    {
      ingress_id: 'odoo', display_name: 'Odoo', state: 'ARMED', mapping_revision: 3, declared: true,
      match_path: 'model', match_equals: 'mail.tracking.value', fields: { record: 'res_id', at: 'create_date' }, known_gaps: '',
      delivered: '2 hours ago', adapter_models: ['sale.order'], coverage: [
        { kind: 'sale_order', property: 'state', coverage: 'full', known_gaps: '', confirmed: true },
      ],
      change_log_json: '{"match":{"path":"model","equals":"mail.tracking.value"}}',
    },
    {
      ingress_id: 'mes', display_name: 'MES export', state: 'MAPPED', mapping_revision: 1, declared: false, match_path: '',
      match_equals: '', fields: {}, known_gaps: '', delivered: '', adapter_models: [], coverage: [], change_log_json: '',
    },
  ];
  const day = 86_400_000;
  const rts: s.ResponseTime[] = [
    {
      subject_kind: 'role', subject: 'maintenance_planner', display_name: '', version: 1, confirmed: null,
      draft: { seconds: 4 * 3600, source: 'setup', by: 'user:ops-admin', at_unix_ms: now - day, reason: 'agreed with the plant' },
    },
    {
      subject_kind: 'person', subject: 'ana', display_name: 'Ana Planner', version: 1, confirmed: null,
      draft: { seconds: 2 * 3600, source: 'directory', by: 'scim:entra', at_unix_ms: now - day, reason: '' },
    },
  ];
  const grants: s.RoleGrant[] = [
    { principal_id: 'ana', display_name: 'Ana Planner', role: 'maintenance_planner', reviewed: false, reviewed_by: '', reviewed_at_unix_ms: 0, note: '' },
  ];
  const parseTime = (v: string): number => {
    const t = v.trim();
    if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 3600);
    const m = /^(\d+)(h|m)$/.exec(t);
    if (!m) throw new Error(`response time "${v}" is neither hours nor a duration such as 4h`);
    return Number(m[1]) * (m[2] === 'h' ? 3600 : 60);
  };
  const findRt = (kind: string, subject: string) =>
    rts.find((x) => x.subject_kind === kind && x.subject === (kind === 'role' ? subject.trim().toLowerCase() : subject.trim()));
  return {
    async listKnowledgeSets(_namespace = ''): Promise<s.KnowledgeSet[]> {
      return sets.map((x) => ({ ...x }));
    },
    async getKnowledgeReview(setId: string, _namespace = ''): Promise<s.KnowledgeSetReview> {
      const set = sets.find((x) => x.set_id === setId) ?? null;
      return { set, candidates: set ? candidates.map((c) => ({ ...c })) : [] };
    },
    async submitKnowledgeReview(
      setId: string,
      candidateIds: string[],
      decisions: s.KnowledgeDecision[],
      reason: string,
      _namespace = '',
    ): Promise<s.SubmittedReview> {
      if (!reason.trim()) throw new Error('a reason is required');
      for (const d of decisions) {
        const c = candidates.find((x) => x.candidate_id === d.candidate_id);
        if (c) c.decided = d.action;
      }
      const set = sets.find((x) => x.set_id === setId);
      if (set) set.open = candidates.filter((c) => !c.decided).length;
      return {
        approval_id: `apr-review-${setId}`, state: 'pending', beneficiary: set?.area_owner ?? '',
        preview: `review of ${candidateIds.length} candidates`, deduped: false,
      };
    },
    async listSoftCosts(): Promise<s.UnconfirmedCost[]> {
      return costs.map((c) => ({ ...c }));
    },
    async confirmSoftCost(
      ruleId: string,
      version: number,
      fix: s.CostFix | null,
      expiryHours: number,
      _backtest: s.CostBacktest,
      reason: string,
    ): Promise<s.ConfirmedCost> {
      if (!reason.trim()) throw new Error('a reason is required');
      if (!(expiryHours > 0)) throw new Error('expiry_hours must be positive');
      const c = costs.find((x) => x.rule_id === ruleId && x.version === version);
      if (!c) throw new Error(`no unconfirmed cost on ${ruleId}@${version}`);
      costs = costs.filter((x) => x !== c);
      return {
        rule: `${ruleId}@${version + 1}`, approval_id: `apr-cost-${ruleId}`, state: 'pending', beneficiary: c.owner,
        preview: fix ? `fixed to ${fix.amount}` : 'confirmed as drafted', joined: false, deduped: false,
      };
    },
    async listMetricVersions(): Promise<s.MetricVersion[]> {
      return metricVersions.map((v) => ({ ...v, checks: v.checks.map((c) => ({ ...c })) }));
    },
    async checkMetricPeriods(metricId: string, version: number, periodStarts: string[], uploads: s.MetricUpload[]): Promise<s.MetricChecks> {
      const v = metricVersions.find((x) => x.metric_id === metricId && x.version === version);
      if (!v || !v.reconciliation) throw new Error(`${metricId}@${version} cannot be checked`);
      const checks = periodStarts.map((start, i): s.MetricPeriodCheck => {
        const up = uploads.find((u) => u.period_start === start);
        if (!v.reconciliation?.connector_reads_report && !up) throw new Error(`period ${start} needs an uploaded figure`);
        const source = up ? up.value : '120.25';
        const matched = source === '120.25';
        return {
          check_id: `mchk_mock_${metricId}_${start}_${i}`, period_start_unix_ms: Date.parse(start),
          period_end_unix_ms: Date.parse(start) + 2_592_000_000, run_id: 'mrun_mock', cambrian_value: '120.25', source_value: source,
          source_kind: up ? 'upload' : 'connector', difference: matched ? '0' : 'x', matched,
          reason: matched ? '' : 'differs, outside the tolerance', checked_by: 'user:you', checked_at_unix_ms: Date.now(),
          accepted_by: '', accepted_reason: '', acceptance_pending: false,
        };
      });
      v.checks = checks;
      v.state = checks.every((c) => c.matched) ? 'ready' : 'mismatched';
      return { checks, deduped: false };
    },
    async requestMetricAcceptance(checkId: string, reason: string, expiryHours: number): Promise<s.MetricApproval> {
      if (!reason.trim()) throw new Error('a written reason is required');
      if (!(expiryHours > 0)) throw new Error('expiry_hours must be positive');
      for (const v of metricVersions) {
        const c = v.checks.find((x) => x.check_id === checkId);
        if (c) {
          c.acceptance_pending = true;
          v.state = 'waiting_for_finance';
          return { approval_id: `apr-accept-${checkId}`, state: 'pending', preview: reason, deduped: false };
        }
      }
      throw new Error(`no check ${checkId}`);
    },
    async requestMetricGoLive(metricId: string, version: number, checkIds: string[], expiryHours: number): Promise<s.MetricApproval> {
      if (!(expiryHours > 0)) throw new Error('expiry_hours must be positive');
      const v = metricVersions.find((x) => x.metric_id === metricId && x.version === version);
      if (!v) throw new Error(`no metric ${metricId}@${version}`);
      if (checkIds.length === 0 || v.state !== 'ready') throw new Error('every period must match or be accepted first');
      v.state = 'waiting_for_go_live';
      v.pending_approval_id = `apr-golive-${metricId}`;
      return { approval_id: v.pending_approval_id, state: 'pending', preview: `put ${v.ref} live`, deduped: false };
    },
    async listChangeLogs(ingressId = ''): Promise<s.ChangeLogState[]> {
      return changeLogs.filter((x) => !ingressId || x.ingress_id === ingressId).map((x) => ({ ...x }));
    },
    async connectChangeLog(ingressId: string, baseRevision: number, changeLogJson: string, reason: string): Promise<s.ConnectedChangeLog> {
      if (!reason.trim()) throw new Error('a reason is required');
      const st = changeLogs.find((x) => x.ingress_id === ingressId);
      if (!st) throw new Error(`no ingress ${ingressId}`);
      if (st.mapping_revision !== baseRevision) throw new Error(`the mapping moved to revision ${st.mapping_revision}`);
      JSON.parse(changeLogJson);
      st.mapping_revision += 1;
      st.declared = true;
      st.change_log_json = changeLogJson;
      return { mapping_revision: st.mapping_revision, state: { ...st }, deduped: false };
    },
    async listResponseTimes(): Promise<s.ResponseTimes> {
      return { attribute: 'sla_hours', times: rts.map((x) => ({ ...x })) };
    },
    async draftResponseTime(kind: string, subject: string, value: string, reason: string): Promise<s.ResponseTime> {
      if (!reason.trim()) throw new Error('a reason is required');
      const seconds = parseTime(value);
      let r = findRt(kind, subject);
      if (!r) {
        r = { subject_kind: kind, subject: kind === 'role' ? subject.trim().toLowerCase() : subject.trim(), display_name: '', version: 0, draft: null, confirmed: null };
        rts.push(r);
      }
      r.draft = { seconds, source: 'setup', by: 'user:you', at_unix_ms: Date.now(), reason };
      r.version += 1;
      return { ...r };
    },
    async confirmResponseTime(kind: string, subject: string, seconds: number, reason: string): Promise<s.ResponseTime> {
      if (!reason.trim()) throw new Error('a reason is required');
      const r = findRt(kind, subject);
      if (!r?.draft) throw new Error(`no draft waits for ${kind} ${subject}`);
      if (r.draft.seconds !== seconds) throw new Error('the draft changed since you saw it');
      r.confirmed = { ...r.draft, by: 'user:you', at_unix_ms: Date.now(), reason };
      r.draft = null;
      r.version += 1;
      return { ...r };
    },
    async rejectResponseTime(kind: string, subject: string, reason: string): Promise<s.ResponseTime> {
      if (!reason.trim()) throw new Error('a reason is required');
      const r = findRt(kind, subject);
      if (!r) throw new Error(`no ${kind} ${subject}`);
      r.draft = null;
      r.version += 1;
      return { ...r };
    },
    async listRoleGrants(): Promise<s.RoleGrant[]> {
      return grants.map((g) => ({ ...g }));
    },
    async reviewRoleGrant(principalId: string, role: string, reason: string): Promise<s.RoleGrant> {
      if (!reason.trim()) throw new Error('a reason is required');
      const g = grants.find((x) => x.principal_id === principalId && x.role === role);
      if (!g) throw new Error(`no mapping rule grants ${principalId} the role ${role}`);
      Object.assign(g, { reviewed: true, reviewed_by: 'user:you', reviewed_at_unix_ms: Date.now(), note: reason });
      return { ...g };
    },
  };
}
