/* Mock twin of ipc/actions-client.ts (dev mock mode, VITE_USE_MOCK_IPC=1, tests
 * and screenshots): one approved action with a full decision record.
 */

import type * as d from './types-actions';

const DAY = 86_400_000;

export const MOCK_ACTION_KEY = 'action:0d4c1f2e9a7b6c5d4e3f2a1b0c9d8e7f';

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
  return {
    async listDecisionRecords(actionKey: string): Promise<d.DecisionRecord[]> {
      const key = actionKey.trim();
      if (!key) throw new Error('an action key is required');
      return records.filter((r) => r.action_key === key).map((r) => structuredClone(r));
    },
  };
}
