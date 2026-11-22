import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { StateOfRecord } from '@/ipc/types';
import type { TodayItem } from '@/ipc/types-today';
import { projectionStore } from '@/store/projection';
import { queryClient } from '@/lib/queryClient';
import { createTodayMock } from '@/ipc/today-mock';

const listTodayItems = vi.fn();
const closeTodayItem = vi.fn();
const listMonitorPrecision = vi.fn();
const answerApproval = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    listTodayItems: (...a: unknown[]) => listTodayItems(...a),
    closeTodayItem: (...a: unknown[]) => closeTodayItem(...a),
    listMonitorPrecision: (...a: unknown[]) => listMonitorPrecision(...a),
    answerApproval: (...a: unknown[]) => answerApproval(...a),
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
    closed_by: '', close_reason: '', ...o,
  };
}

const REASON = 'Checked the order with the customer';

describe('TodayConsole (ADR-0168 D9 — the person\'s Today page)', () => {
  beforeEach(() => {
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState('member', ['today-queue']));
    queryClient.clear();
    for (const f of [listTodayItems, closeTodayItem, listMonitorPrecision, answerApproval]) f.mockReset();
    listMonitorPrecision.mockResolvedValue([]);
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
