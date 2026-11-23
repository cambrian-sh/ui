import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { StateOfRecord } from '@/ipc/types';
import type { TodayItem } from '@/ipc/types-today';
import { projectionStore } from '@/store/projection';
import { queryClient } from '@/lib/queryClient';
import { createTodayMock } from '@/ipc/today-mock';
import { createActionsMock, MOCK_ACTION_KEY, MOCK_APPROVAL_ID, MOCK_PENDING_ACTION_KEY } from '@/ipc/actions-mock';
import type { ActionToApprove, DecisionRecord } from '@/ipc/types-actions';

const listTodayItems = vi.fn();
const closeTodayItem = vi.fn();
const listMonitorPrecision = vi.fn();
const answerApproval = vi.fn();
const listDecisionRecords = vi.fn();
const listActionsToApprove = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    listTodayItems: (...a: unknown[]) => listTodayItems(...a),
    closeTodayItem: (...a: unknown[]) => closeTodayItem(...a),
    listMonitorPrecision: (...a: unknown[]) => listMonitorPrecision(...a),
    answerApproval: (...a: unknown[]) => answerApproval(...a),
    listDecisionRecords: (...a: unknown[]) => listDecisionRecords(...a),
    listActionsToApprove: (...a: unknown[]) => listActionsToApprove(...a),
  },
}));

// The object link is a router Link; render it as an anchor carrying its target.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children, className }: { to: string; search?: { entity?: string }; children: ReactNode; className?: string }) => (
    <a href={`${to}?entity=${search?.entity ?? ''}`} className={className}>
      {children}
    </a>
  ),
}));

import { TodayConsole, orderItems, splitItems } from './TodayConsole';
import { forecastPoint, normalizeActionKey } from './DecisionRecords';

function makeState(role: string, capabilities: string[]): StateOfRecord {
  return {
    connection: { status: 'live', endpoint: 'mock://localhost', last_known_state_at: new Date().toISOString(), reason: null },
    role,
    kernel_version: '0.6.9-alpha',
    contract_version: '0120',
    capabilities,
    contract_skew: 0,
    plugins: [],
    cursor: 0,
    plans: [],
    sessions: [],
    audit_tail: [],
    pending_hitl: [],
    agents: [],
    tools: [],
    scope: {},
    watch_configs: [],
  } as unknown as StateOfRecord;
}

function item(o: Partial<TodayItem>): TodayItem {
  return {
    id: 'monitor_episode:mep_1', kind: 'monitor_episode', ref_id: 'mep_1', person: 'user:alice', title: 'Late orders',
    object_id: 'sale_order/SO-1', class: 'other',
    rank: { deadline_unix_ms: 2_000, loss: null, loss_status: 'not_estimated', confidence: null, actionability: '' },
    evidence: ['ev_1'], rule: 'order.late@1', monitor_id: 'late-orders', monitor_version: 2, state: 'open',
    cannot_check: false, reasons: [], opened_at_unix_ms: 1_000, updated_at_unix_ms: 1_000, closed_at_unix_ms: 0,
    closed_by: '', close_reason: '', loss_citation: '', loss_cause: '', incident_id: '', ...o,
  };
}

const REASON = 'Checked the order with the customer';

describe('TodayConsole (ADR-0168 D9 — the person\'s Today page)', () => {
  beforeEach(() => {
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState('member', ['today-queue']));
    queryClient.clear();
    for (const f of [listTodayItems, closeTodayItem, listMonitorPrecision, answerApproval, listDecisionRecords, listActionsToApprove]) f.mockReset();
    listMonitorPrecision.mockResolvedValue([]);
    listActionsToApprove.mockResolvedValue([]);
  });

  it('orders by class, then deadline, and keeps data-quality items in their own list', () => {
    const rows = [
      item({ id: 'c', class: 'other', rank: { ...item({}).rank, deadline_unix_ms: 5 } }),
      item({ id: 'dq', class: 'data_quality', rank: { ...item({}).rank, deadline_unix_ms: 1 } }),
      item({ id: 's', class: 'safety_legal', rank: { ...item({}).rank, deadline_unix_ms: 99 } }),
      item({ id: 'b', class: 'other', rank: { ...item({}).rank, deadline_unix_ms: 3 } }),
      item({ id: 'none', class: 'other', rank: { ...item({}).rank, deadline_unix_ms: 0 } }),
    ];
    expect(orderItems(rows).map((r) => r.id)).toEqual(['s', 'b', 'c', 'none', 'dq']);
    const { main, dataQuality } = splitItems(rows);
    expect(main.map((r) => r.id)).toEqual(['s', 'b', 'c', 'none']);
    expect(dataQuality.map((r) => r.id)).toEqual(['dq']);
  });

  it('says the queue is absent rather than drawing an empty list', () => {
    projectionStore.getState().hydrate(makeState('member', []));
    render(<TodayConsole />);
    expect(screen.getByText('This kernel has no Today queue')).toBeTruthy();
    expect(listTodayItems).not.toHaveBeenCalled();
  });

  it('shows each item with its class, rank inputs, evidence, versions and object link', async () => {
    listTodayItems.mockResolvedValue([
      item({}),
      item({ id: 'monitor_episode:mep_2', ref_id: 'mep_2', class: 'data_quality', cannot_check: true, object_id: 'sale_order/SO-2',
        reasons: [{ kind: 'stale', input: 'promised_date', detail: 'three days old' }] }),
    ]);
    render(<TodayConsole />);
    const main = await screen.findByRole('region', { name: 'Waiting for you' });
    const first = within(main).getByRole('article', { name: 'Late orders' });
    expect(within(first).getByText('Other')).toBeTruthy();
    expect(within(first).getByText('Not estimated')).toBeTruthy();
    expect(within(first).getByText('order.late@1 · monitor late-orders v2')).toBeTruthy();
    expect(within(first).getByText('ev_1')).toBeTruthy();
    expect(within(first).getByRole('link', { name: 'sale_order/SO-1' }).getAttribute('href')).toBe('/knowledge?entity=sale_order/SO-1');
    const cannot = screen.getByRole('region', { name: 'Cannot check' });
    expect(within(cannot).getByText(/stale \(promised_date\): three days old/)).toBeTruthy();
    expect(listTodayItems).toHaveBeenCalledWith(false);
  });

  it('says what the loss of an item rests on, or why it was not estimated (ENG-2718)', async () => {
    listTodayItems.mockResolvedValue([
      item({ title: 'Estimated', loss_citation: 'cit-7',
        rank: { deadline_unix_ms: 2_000, loss: { value: 420, low: 300, high: 540, method: 'line_loss@1' }, loss_status: 'estimated',
          confidence: 0.8, actionability: '' } }),
      item({ id: 'monitor_episode:mep_2', ref_id: 'mep_2', title: 'Blocked', loss_citation: 'cit-8',
        loss_cause: 'the method run was blocked: exposure is unknown' }),
      item({ id: 'monitor_episode:mep_3', ref_id: 'mep_3', title: 'No method' }),
    ]);
    render(<TodayConsole />);
    const est = await screen.findByRole('article', { name: 'Estimated' });
    expect(within(est).getByText('420 (300–540, line_loss@1)')).toBeTruthy();
    expect(within(est).getByText('· rests on run cit-7')).toBeTruthy();
    const blocked = screen.getByRole('article', { name: 'Blocked' });
    expect(within(blocked).getByText(/Not estimated: the method run was blocked: exposure is unknown/)).toBeTruthy();
    expect(within(blocked).getByText('(run cit-8)')).toBeTruthy();
    const none = screen.getByRole('article', { name: 'No method' });
    expect(within(none).getByText('Not estimated')).toBeTruthy();
    expect(within(none).queryByText(/rests on run/)).toBeNull();
  });

  it('closes a monitor item with a closing reason and re-reads the list', async () => {
    listTodayItems.mockResolvedValueOnce([item({})]).mockResolvedValue([]);
    closeTodayItem.mockResolvedValue({ item: item({ state: 'closed', close_reason: 'fixed' }), deduped: false });
    render(<TodayConsole />);
    const close = await screen.findByRole('button', { name: 'Close item' });
    expect((close as HTMLButtonElement).disabled).toBe(true); // no reason chosen yet
    fireEvent.change(screen.getByLabelText('Closing reason'), { target: { value: 'fixed' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'replaced the part' } });
    fireEvent.click(close);
    await waitFor(() => expect(closeTodayItem).toHaveBeenCalledWith('monitor_episode:mep_1', 'fixed', 'replaced the part'));
    await waitFor(() => expect(screen.getByText('Nothing waiting')).toBeTruthy());
  });

  it('answers an approval on the hub with a reason, never through the Today plane', async () => {
    listTodayItems.mockResolvedValue([
      item({ id: 'approval:appr-1', kind: 'approval', ref_id: 'appr-1', title: 'Move SO-1 delivery to 3 Dec', rule: '', monitor_id: '', evidence: [] }),
    ]);
    answerApproval.mockResolvedValue({ ok: false, deduped: false, state: 'pending', refusal: 'not an addressee', standing_id: '' });
    render(<TodayConsole />);
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect((approve as HTMLButtonElement).disabled).toBe(true); // the reason gate
    expect(screen.queryByRole('button', { name: 'Close item' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(answerApproval).toHaveBeenCalledWith({ id: 'appr-1', approve: true, standing: false, standing_ttl_seconds: 0, reason: REASON }),
    );
    expect(closeTodayItem).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('not an addressee')).toBeTruthy();
  });

  it('shows the owner\'s monitor precision, undefined rates as a dash', async () => {
    listTodayItems.mockResolvedValue([]);
    listMonitorPrecision.mockResolvedValue([
      { monitor_id: 'late-orders', owner: 'user:alice', latest_version: 2, closed: 4, fixed: 2, false_alarm: 1, cleared_by_itself: 1,
        has_data: true, precision: 0.5, false_alarm_rate: 0.25 },
    ]);
    render(<TodayConsole />);
    const table = await screen.findByRole('region', { name: 'Your monitors' });
    expect(within(table).getByText('late-orders v2')).toBeTruthy();
    expect(within(table).getByText('50%')).toBeTruthy();
    expect(within(table).getByText('25%')).toBeTruthy();
  });

  it('the mock twin refuses closing an approval and closes a monitor item once', async () => {
    const m = createTodayMock();
    const items = await m.listTodayItems();
    const approval = items.find((i) => i.kind === 'approval')!;
    const episode = items.find((i) => i.kind === 'monitor_episode')!;
    await expect(m.closeTodayItem(approval.id, 'fixed')).rejects.toThrow(/approval hub/);
    expect((await m.closeTodayItem(episode.id, 'fixed')).deduped).toBe(false);
    expect((await m.closeTodayItem(episode.id, 'fixed')).deduped).toBe(true);
    expect((await m.listTodayItems()).some((i) => i.id === episode.id)).toBe(false);
  });
});

function record(o: Partial<DecisionRecord>): DecisionRecord {
  return {
    id: 'decision:1', action_key: 'action:abc', namespace: 'default', action_type: 'expedite_order@1', approval_id: 'appr-1',
    standing_id: '', decided_by: 'ops-lead', decided_at_unix_ms: 1_000, objective: 'objective/otd',
    options: [
      { id: 'action', summary: 'expedite SO-1', ref: 'expedite_order@1' },
      { id: 'reroute', summary: 'move to machine M9', ref: '' },
      { id: 'do_nothing', summary: 'leave things as they are', ref: '' },
    ],
    choice: 'action', evidence: ['ev_1'],
    expected: { measure: 'on_time_delivery', statement: 'on-time delivery back to 95%', value: 95, unit: '%', check_at_unix_ms: 2_000,
      entity: 'machine/M7', property: '', better: 'higher' },
    forecast: { method: 'trend_forecast@1', citation_id: 'cit-1', computation_id: 'comp-1', generation: 'gen', validation_report: 'r.md',
      results: [{ name: 'forecast', value_json: '82', has_estimate: true, kind: 'model', interval: 'prediction', coverage: 0.95, lower: 78, upper: 86 }],
      computed_at_unix_ms: 500 },
    no_forecast: '', learning_excluded: false, missing: [], ...o,
  };
}

describe('Decision records on Today (ADR-0169 D9 — why an action was chosen)', () => {
  const approval = item({ id: 'approval:appr-1', kind: 'approval', ref_id: 'appr-1', title: 'Expedite SO-1', object_id: 'action/action:abc',
    rule: '', monitor_id: '', evidence: [] });

  beforeEach(() => {
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState('member', ['today-queue', 'proposed-actions']));
    queryClient.clear();
    for (const f of [listTodayItems, closeTodayItem, listMonitorPrecision, answerApproval, listDecisionRecords, listActionsToApprove]) f.mockReset();
    listMonitorPrecision.mockResolvedValue([]);
    listActionsToApprove.mockResolvedValue([]);
  });

  it('is absent, with no action button, where the kernel serves no actions', async () => {
    projectionStore.getState().hydrate(makeState('member', ['today-queue']));
    listTodayItems.mockResolvedValue([approval]);
    render(<TodayConsole />);
    await screen.findByRole('article', { name: 'Expedite SO-1' });
    expect(screen.queryByRole('region', { name: 'Decision records' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decision record' })).toBeNull();
    expect(listDecisionRecords).not.toHaveBeenCalled();
    expect(listActionsToApprove).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'What the proposer expects' })).toBeNull();
  });

  it('opens the record of the action an approval is for, with every part on the card', async () => {
    listTodayItems.mockResolvedValue([approval]);
    listDecisionRecords.mockResolvedValue([record({})]);
    render(<TodayConsole />);
    const card = await screen.findByRole('article', { name: 'Expedite SO-1' });
    expect(within(card).getByText('action:abc')).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Open the action' })).toBeTruthy(); // the action's page (ENG-2729)
    fireEvent.click(within(card).getByRole('button', { name: 'Decision record' }));
    await waitFor(() => expect(listDecisionRecords).toHaveBeenCalledWith('action:abc'));
    const rec = await screen.findByRole('article', { name: 'Decision decision:1' });
    expect(within(rec).getByText(/Decided by ops-lead/)).toBeTruthy();
    expect(within(rec).getByText('objective/otd')).toBeTruthy();
    const options = within(rec).getByRole('list', { name: 'Options considered' });
    expect(within(options).getByText('Chosen:')).toBeTruthy();
    expect(within(options).getByText('move to machine M9')).toBeTruthy();
    expect(within(rec).getByText('on-time delivery back to 95% · on_time_delivery 95 % · higher is better')).toBeTruthy();
    expect(within(rec).getByText(/read from machine\/M7\.on_time_delivery/)).toBeTruthy();
    expect(within(rec).getByText('Forecast 82 (78–86, 95% prediction)')).toBeTruthy();
    expect(within(rec).getByText(/trend_forecast@1, citation cit-1/)).toBeTruthy();
    expect(within(rec).queryByText('Not used for learning')).toBeNull();
    expect((screen.getByLabelText('Action key') as HTMLInputElement).value).toBe('action:abc');
  });

  it('says a record without a forecast is not used for learning, and names what was not stated', async () => {
    listTodayItems.mockResolvedValue([]);
    listDecisionRecords.mockResolvedValue([
      record({ forecast: null, no_forecast: 'the proposal named no do-nothing forecast', learning_excluded: true,
        missing: ['do-nothing forecast', 'check date'], expected: { ...record({}).expected, value: null, statement: '', better: '' } }),
    ]);
    render(<TodayConsole />);
    fireEvent.change(await screen.findByLabelText('Action key'), { target: { value: '  action/action:abc ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(listDecisionRecords).toHaveBeenCalledWith('action:abc'));
    const rec = await screen.findByRole('article', { name: 'Decision decision:1' });
    expect(within(rec).getByText('Not used for learning')).toBeTruthy();
    expect(within(rec).getByText('No forecast: the proposal named no do-nothing forecast')).toBeTruthy();
    expect(within(rec).getByText('Not stated by the proposer: do-nothing forecast, check date.')).toBeTruthy();
    expect(within(rec).getByText('Not stated')).toBeTruthy(); // the expectation
  });

  it('answers a hidden or missing record with one sentence, and shows a failed read as an error', async () => {
    listTodayItems.mockResolvedValue([]);
    listDecisionRecords.mockResolvedValueOnce([]).mockRejectedValue(new Error('Unavailable: kernel down'));
    render(<TodayConsole />);
    const input = await screen.findByLabelText('Action key');
    expect((screen.getByRole('button', { name: 'Show' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'action:hidden' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText(/No decision record you may read for action:hidden/)).toBeTruthy();
    fireEvent.change(input, { target: { value: 'action:other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    // The shared client retries a failed read once before it shows the error.
    expect(await screen.findByText('Unavailable: kernel down', undefined, { timeout: 4000 })).toBeTruthy();
  });

  it('normalises the key and reads the forecast point; the mock twin answers by key', async () => {
    expect(normalizeActionKey(' action/action:1 ')).toBe('action:1');
    expect(normalizeActionKey('action:1')).toBe('action:1');
    expect(forecastPoint([{ name: 'other', value_json: '1', has_estimate: false, kind: '', interval: '', coverage: 0, lower: 0, upper: 0 }])).toBeNull();
    expect(forecastPoint(record({}).forecast!.results)?.value).toBe(82);
    const m = createActionsMock();
    expect((await m.listDecisionRecords(MOCK_ACTION_KEY)).length).toBe(1);
    expect(await m.listDecisionRecords('action:none')).toEqual([]);
    await expect(m.listDecisionRecords(' ')).rejects.toThrow(/required/);
  });
});

function toApprove(o: Partial<ActionToApprove>): ActionToApprove {
  return {
    approval_id: 'appr-1', class: 'action_approval', action_key: 'action:abc', action_type: 'expedite_order@1',
    preview: 'Approve expedite_order@1', claim: '', reasons: [], raised_at_unix_ms: 1_000, expires_at_unix_ms: 9_000,
    decision: {
      options: [{ id: 'reroute', summary: 'move to machine M9', ref: 'reroute_order@1' }],
      expected: { measure: 'on_time_delivery', statement: 'on-time delivery back to 95%', value: 95, unit: '%', check_at_unix_ms: 2_000,
        entity: 'machine/M7', property: '', better: 'higher' },
      do_nothing_forecast: 'cit-1',
    },
    ...o,
  };
}

describe('What the proposer expects, before approving (ADR-0169 D9, A1 — ENG-2721)', () => {
  const approval = item({ id: 'approval:appr-1', kind: 'approval', ref_id: 'appr-1', title: 'Expedite SO-1', object_id: 'action/action:abc',
    rule: '', monitor_id: '', evidence: [] });

  beforeEach(() => {
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState('member', ['today-queue', 'proposed-actions']));
    queryClient.clear();
    for (const f of [listTodayItems, closeTodayItem, listMonitorPrecision, answerApproval, listDecisionRecords, listActionsToApprove]) f.mockReset();
    listMonitorPrecision.mockResolvedValue([]);
  });

  it('shows the expected outcome, check date, alternatives and do-nothing forecast on the approval', async () => {
    listTodayItems.mockResolvedValue([approval]);
    listActionsToApprove.mockResolvedValue([toApprove({})]);
    render(<TodayConsole />);
    const card = await screen.findByRole('article', { name: 'Expedite SO-1' });
    const part = await within(card).findByRole('region', { name: 'What the proposer expects' });
    expect(within(part).getByText('on-time delivery back to 95% · on_time_delivery 95 % · higher is better')).toBeTruthy();
    const alts = within(part).getByRole('list', { name: 'Alternatives considered' });
    expect(within(alts).getByText('move to machine M9')).toBeTruthy();
    expect(within(alts).getByText('(reroute_order@1)')).toBeTruthy();
    expect(within(part).getByText('Forecast citation cit-1, frozen at approval')).toBeTruthy();
    expect(within(part).queryByText('Not stated')).toBeNull();
    // The approval is still answered on the hub, unchanged.
    expect(within(card).getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('says what the proposer left out, and that a proposal stated no decision part', async () => {
    const other = item({ id: 'approval:appr-2', kind: 'approval', ref_id: 'appr-2', title: 'Expedite SO-2', object_id: 'action/action:def',
      rule: '', monitor_id: '', evidence: [] });
    listTodayItems.mockResolvedValue([approval, other]);
    listActionsToApprove.mockResolvedValue([
      toApprove({ decision: { options: [], do_nothing_forecast: '',
        expected: { measure: '', statement: '', value: null, unit: '', check_at_unix_ms: 0, entity: '', property: '', better: '' } } }),
      toApprove({ approval_id: 'appr-2', action_key: 'action:def', decision: null }),
    ]);
    render(<TodayConsole />);
    const card = await screen.findByRole('article', { name: 'Expedite SO-1' });
    const part = await within(card).findByRole('region', { name: 'What the proposer expects' });
    expect(within(part).getAllByText('Not stated').length).toBe(2); // the expectation and the check date
    expect(within(part).getByText('None besides doing nothing')).toBeTruthy();
    expect(within(part).getByText('No do-nothing forecast stated')).toBeTruthy();
    const card2 = screen.getByRole('article', { name: 'Expedite SO-2' });
    expect(
      await within(card2).findByText('The proposer stated no expected outcome, alternatives or do-nothing forecast.'),
    ).toBeTruthy();
  });

  it('shows nothing for an approval the actions plane does not list, and a failed read as an error', async () => {
    listTodayItems.mockResolvedValue([approval]);
    listActionsToApprove.mockResolvedValueOnce([]);
    const { unmount } = render(<TodayConsole />);
    const card = await screen.findByRole('article', { name: 'Expedite SO-1' });
    await waitFor(() => expect(listActionsToApprove).toHaveBeenCalled());
    expect(within(card).queryByRole('region', { name: 'What the proposer expects' })).toBeNull();
    unmount();

    queryClient.clear();
    listActionsToApprove.mockRejectedValue(new Error('Unavailable: kernel down'));
    render(<TodayConsole />);
    const again = await screen.findByRole('article', { name: 'Expedite SO-1' });
    // The shared client retries a failed read once before it shows the error.
    expect(
      await within(again).findByText('Could not read what the proposer expects: Unavailable: kernel down', undefined, { timeout: 4000 }),
    ).toBeTruthy();
  });

  it('re-reads the approvals after an answer; the mock twin pairs with the Today mock approval', async () => {
    listTodayItems.mockResolvedValue([approval]);
    listActionsToApprove.mockResolvedValue([toApprove({})]);
    answerApproval.mockResolvedValue({ ok: true, refusal: '' });
    render(<TodayConsole />);
    const card = await screen.findByRole('article', { name: 'Expedite SO-1' });
    await within(card).findByRole('region', { name: 'What the proposer expects' });
    fireEvent.change(within(card).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(card).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(listActionsToApprove).toHaveBeenCalledTimes(2));

    const list = await createActionsMock().listActionsToApprove();
    const today = await createTodayMock().listTodayItems();
    const pending = today.find((i) => i.kind === 'approval');
    expect(list[0].approval_id).toBe(MOCK_APPROVAL_ID);
    expect(pending?.ref_id).toBe(MOCK_APPROVAL_ID);
    expect(pending?.object_id).toBe(`action/${MOCK_PENDING_ACTION_KEY}`);
    expect(list[0].decision?.do_nothing_forecast).toBeTruthy();
  });
});
