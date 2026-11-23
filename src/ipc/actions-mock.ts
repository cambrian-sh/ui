/* Mock twin of ipc/actions-client.ts (dev mock mode, VITE_USE_MOCK_IPC=1, tests
 * and screenshots): one approved action with a full decision record.
 */

import type * as d from './types-actions';

const DAY = 86_400_000;

export const MOCK_ACTION_KEY = 'action:0d4c1f2e9a7b6c5d4e3f2a1b0c9d8e7f';
/** The proposed action the Today mock's approval is for, and that approval's id (today-mock.ts). */
export const MOCK_PENDING_ACTION_KEY = 'act-so7';
export const MOCK_APPROVAL_ID = 'appr-move-so7';

export function createActionsMock() {
  const now = Date.now();
  const records: d.DecisionRecord[] = [
    {
      id: 'decision:5b6386987d35c858ddcfaf715cd90d30', action_key: MOCK_ACTION_KEY, namespace: 'default',
      action_type: 'expedite_order@1', approval_id: 'appr-move-so7', standing_id: '', decided_by: 'alice',
      decided_at_unix_ms: now - DAY, objective: 'objective/on-time-delivery',
      options: [
        { id: 'action', summary: 'expedite_order@1 on erp:odoo record sale.order/7', ref: 'expedite_order@1' },
        { id: 'reroute', summary: 'move the order to machine M9', ref: 'reroute_order@1' },
        { id: 'do_nothing', summary: 'leave things as they are', ref: '' },
      ],
      choice: 'action', evidence: ['ev_0b6f6f2e-41c4-4f6e-9a1e-2f3d4c5b6a71'],
      expected: { measure: 'on_time_delivery', statement: 'on-time delivery back to 95%', value: 95, unit: '%',
        check_at_unix_ms: now + 29 * DAY, entity: 'machine/M7', property: '', better: 'higher' },
      forecast: { method: 'trend_forecast@1', citation_id: 'cit-m7-donothing', computation_id: 'comp-m7', generation: 'gen-2026-11',
        validation_report: 'investigations/2026-11-22-trend-forecast-validation.md',
        results: [{ name: 'forecast', value_json: '82', has_estimate: true, kind: 'model', interval: 'prediction', coverage: 0.95, lower: 78, upper: 86 }],
        computed_at_unix_ms: now - 2 * DAY },
      no_forecast: '', learning_excluded: false, missing: [],
    },
  ];
  const toApprove: d.ActionToApprove[] = [
    {
      approval_id: MOCK_APPROVAL_ID, class: 'action_approval', action_key: MOCK_PENDING_ACTION_KEY, action_type: 'expedite_order@1',
      preview: 'Approve expedite_order@1 on erp:odoo record sale.order/7 (version ev_7): {"commitment_date":"2026-12-03"}. Cost 0 EUR.',
      claim: 'duplicates prevented: the integration module deduplicates by the action key in one target transaction',
      reasons: [], raised_at_unix_ms: now - DAY / 4, expires_at_unix_ms: now + 2 * DAY,
      decision: {
        options: [{ id: 'reroute', summary: 'move the order to machine M9', ref: 'reroute_order@1' }],
        expected: { measure: 'on_time_delivery', statement: 'on-time delivery back to 95%', value: 95, unit: '%',
          check_at_unix_ms: now + 30 * DAY, entity: 'machine/M7', property: '', better: 'higher' },
        do_nothing_forecast: 'cit-m7-donothing',
      },
    },
  ];
  const actions: d.Action[] = [
    {
      key: MOCK_ACTION_KEY, namespace: 'default', action_type: 'expedite_order@1', operation: 'expedite',
      subject: 'sale_order/SO-0007', target_system: 'erp:odoo', target_kind: 'sale.order', target_record: 'sale.order/7',
      target_version: 'ev_0b6f6f2e-41c4-4f6e-9a1e-2f3d4c5b6a71', payload_json: '{"priority":"urgent"}',
      evidence: ['ev_0b6f6f2e-41c4-4f6e-9a1e-2f3d4c5b6a71'], decision_objective: 'objective/on-time-delivery',
      proposed_by: 'agent:planner', agent_id: 'planner', beneficiary: 'user:alice', cost: 0, currency: 'EUR', state: 'confirmed',
      detail: '', approval_id: 'appr-move-so7', standing_id: '', second_channel_id: '',
      claim: 'duplicates prevented: the integration module deduplicates by the action key in one target transaction',
      risk_level: 'medium', risk_reasons: [], attempts: 1, created_at_unix_ms: now - 2 * DAY, updated_at_unix_ms: now - DAY,
      decision: toApprove[0].decision,
    },
  ];
  return {
    async getAction(actionKey: string): Promise<d.Action> {
      const key = actionKey.trim();
      if (!key) throw new Error('an action key is required');
      const a = actions.find((x) => x.key === key);
      if (!a) throw new Error(`NotFound: no action ${key}`);
      return structuredClone(a);
    },
    async listActionsToApprove(): Promise<d.ActionToApprove[]> {
      return toApprove.map((a) => structuredClone(a));
    },
    async listDecisionRecords(actionKey: string): Promise<d.DecisionRecord[]> {
      const key = actionKey.trim();
      if (!key) throw new Error('an action key is required');
      return records.filter((r) => r.action_key === key).map((r) => structuredClone(r));
    },
  };
}
