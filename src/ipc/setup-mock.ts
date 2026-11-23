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
  };
}
