import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { StateOfRecord } from '@/ipc/types';
import type { Action, DecisionRecord } from '@/ipc/types-actions';
import { projectionStore } from '@/store/projection';
import { queryClient } from '@/lib/queryClient';
import { createActionsMock, MOCK_ACTION_KEY } from '@/ipc/actions-mock';

const getAction = vi.fn();
const listDecisionRecords = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    getAction: (...a: unknown[]) => getAction(...a),
    listDecisionRecords: (...a: unknown[]) => listDecisionRecords(...a),
  },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, className }: { to: string; params?: Record<string, string>; children: ReactNode; className?: string }) => (
    <a href={Object.entries(params ?? {}).reduce((p, [k, v]) => p.replace(`$${k}`, v), to)} className={className}>
      {children}
    </a>
  ),
}));

import { ActionPage } from './ActionPage';
import { actionPath } from './DecisionRecords';

function makeState(capabilities: string[]): StateOfRecord {
  return {
    connection: { status: 'live', endpoint: 'mock://localhost', last_known_state_at: new Date().toISOString(), reason: null },
    role: 'member', kernel_version: '0.6.9-alpha', contract_version: '0120', capabilities, contract_skew: 0, plugins: [], cursor: 0,
    plans: [], sessions: [], audit_tail: [], pending_hitl: [], agents: [], tools: [], scope: {}, watch_configs: [],
  } as unknown as StateOfRecord;
}

function action(o: Partial<Action>): Action {
  return {
    key: 'action:abc', namespace: 'default', action_type: 'expedite_order@1', operation: 'expedite', subject: 'sale_order/SO-1',
    target_system: 'erp:odoo', target_kind: 'sale.order', target_record: 'sale.order/1', target_version: 'ev_1',
    payload_json: '{"priority":"urgent"}', evidence: ['ev_1'], decision_objective: 'objective/otd', proposed_by: 'agent:planner',
    agent_id: 'planner', beneficiary: 'user:alice', cost: 120, currency: 'EUR', state: 'confirmed', detail: '', approval_id: 'appr-1',
    standing_id: '', second_channel_id: '', claim: 'duplicates prevented', risk_level: 'medium', risk_reasons: ['outside content'],
    attempts: 1, created_at_unix_ms: 1_000, updated_at_unix_ms: 2_000,
    decision: {
      options: [{ id: 'reroute', summary: 'move to machine M9', ref: '' }],
      expected: { measure: 'on_time_delivery', statement: 'back to 95%', value: 95, unit: '%', check_at_unix_ms: 3_000, entity: '',
        property: '', better: 'higher' },
      do_nothing_forecast: 'cit-1',
    },
    ...o,
  };
}

function record(): DecisionRecord {
  return {
    id: 'decision:1', action_key: 'action:abc', namespace: 'default', action_type: 'expedite_order@1', approval_id: 'appr-1',
    standing_id: '', decided_by: 'ops-lead', decided_at_unix_ms: 1_500, objective: 'objective/otd',
    options: [{ id: 'action', summary: 'expedite SO-1', ref: '' }], choice: 'action', evidence: ['ev_1'],
    expected: { measure: 'on_time_delivery', statement: 'back to 95%', value: 95, unit: '%', check_at_unix_ms: 3_000, entity: '',
      property: '', better: 'higher' },
    forecast: null, no_forecast: 'no admissible forecast', learning_excluded: true, missing: [],
  };
}

describe('An action\'s page (ADR-0169 D9, A1 — ENG-2729)', () => {
  beforeEach(() => {
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState(['today-queue', 'proposed-actions']));
    queryClient.clear();
    getAction.mockReset();
    listDecisionRecords.mockReset();
  });

  it('shows the action, its approval, what the proposer expected and its decision records', async () => {
    getAction.mockResolvedValue(action({}));
    listDecisionRecords.mockResolvedValue([record()]);
    render(<ActionPage actionKey="action:abc" />);
    const card = await screen.findByRole('article', { name: 'The action' });
    expect(getAction).toHaveBeenCalledWith('action:abc');
    expect(within(card).getByText('confirmed')).toBeTruthy();
    expect(within(card).getByText('Risk medium')).toBeTruthy();
    expect(within(card).getByText('sale_order/SO-1')).toBeTruthy();
    expect(within(card).getByText(/expedite \{"priority":"urgent"\}/)).toBeTruthy();
    expect(within(card).getByText('120 EUR')).toBeTruthy();
    expect(within(card).getByText('approval appr-1')).toBeTruthy();
    expect(within(card).getByText('outside content')).toBeTruthy();
    const expects = within(card).getByRole('region', { name: 'What the proposer expects' });
    expect(within(expects).getByText('Forecast citation cit-1, frozen at approval')).toBeTruthy();
    const records = await screen.findByRole('region', { name: 'Decision records' });
    expect(await within(records).findByRole('article', { name: 'Decision decision:1' })).toBeTruthy();
    expect(listDecisionRecords).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Back to Today' }).getAttribute('href')).toBe('/today');
  });

  it('answers a hidden or unknown action with one sentence and reads no records', async () => {
    getAction.mockRejectedValue(new Error('NotFound: no action action:hidden'));
    render(<ActionPage actionKey="action:hidden" />);
    // The shared client retries a failed read once before it shows the error.
    expect(
      await screen.findByText(/No action action:hidden you may read\. It does not exist, or its payload holds data you may not see\./, undefined, {
        timeout: 4000,
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('article', { name: 'The action' })).toBeNull();
    expect(listDecisionRecords).not.toHaveBeenCalled();
  });

  it('says an action not yet approved has no decision record', async () => {
    getAction.mockResolvedValue(action({ state: 'proposed', decision: null }));
    listDecisionRecords.mockResolvedValue([]);
    render(<ActionPage actionKey="action:abc" />);
    expect(await screen.findByText('No decision record yet. An action has one once it is approved.')).toBeTruthy();
    expect(screen.getByText('The proposer stated no expected outcome, alternatives or do-nothing forecast.')).toBeTruthy();
  });

  it('is absent where the kernel serves no actions', () => {
    projectionStore.getState().hydrate(makeState(['today-queue']));
    render(<ActionPage actionKey="action:abc" />);
    expect(screen.getByText('This kernel serves no actions')).toBeTruthy();
    expect(getAction).not.toHaveBeenCalled();
  });

  it('builds the page path from a key or a hub object; the mock twin answers by key', async () => {
    expect(actionPath('action/action:1')).toBe('/today/action/action%3A1');
    const m = createActionsMock();
    expect((await m.getAction(MOCK_ACTION_KEY)).key).toBe(MOCK_ACTION_KEY);
    await expect(m.getAction('action:none')).rejects.toThrow(/NotFound/);
    await expect(m.getAction(' ')).rejects.toThrow(/required/);
  });
});
