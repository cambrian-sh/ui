import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { StateOfRecord } from '@/ipc/types';
import { projectionStore } from '@/store/projection';
import { queryClient } from '@/lib/queryClient';
import { createSetupMock } from '@/ipc/setup-mock';

// ADR-0179 D6, D7 / ADR-0172 D8 (ENG-2907): the setup checklist's Metrics
// go-live procedure over the MetricsSetup plane.

type Mock = ReturnType<typeof createSetupMock>;
let mock: Mock = createSetupMock();
const checkMetricPeriods = vi.fn();
const requestMetricAcceptance = vi.fn();
const requestMetricGoLive = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    listMetricVersions: () => mock.listMetricVersions(),
    checkMetricPeriods: (...a: Parameters<Mock['checkMetricPeriods']>) => {
      checkMetricPeriods(...a);
      return mock.checkMetricPeriods(...a);
    },
    requestMetricAcceptance: (...a: Parameters<Mock['requestMetricAcceptance']>) => {
      requestMetricAcceptance(...a);
      return mock.requestMetricAcceptance(...a);
    },
    requestMetricGoLive: (...a: Parameters<Mock['requestMetricGoLive']>) => {
      requestMetricGoLive(...a);
      return mock.requestMetricGoLive(...a);
    },
  },
}));

vi.mock('@tanstack/react-router', () => ({ Link: () => null }));

import { SetupConsole } from './SetupConsole';
import { METRIC_STATE_TEXT, periodStartsOf } from './MetricsProcedure';

function makeState(capabilities: string[]): StateOfRecord {
  return {
    connection: { status: 'live', endpoint: 'mock://localhost', last_known_state_at: new Date().toISOString(), reason: null },
    role: 'operator',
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

const REASON = 'The uploaded figure was taken from a draft report';

function metricsSection() {
  return screen.getByRole('region', { name: 'Metrics go-live' });
}

function row(ref: string) {
  return within(metricsSection()).getByLabelText(ref);
}

describe('Metrics go-live procedure (ADR-0179 D7)', () => {
  beforeEach(() => {
    mock = createSetupMock();
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState(['metrics-setup']));
    queryClient.clear();
    for (const f of [checkMetricPeriods, requestMetricAcceptance, requestMetricGoLive]) f.mockClear();
  });

  it('reads period starts as dates only', () => {
    expect(periodStartsOf('2026-01-01, 2026-02-01')).toEqual(['2026-01-01', '2026-02-01']);
    expect(periodStartsOf('')).toBeNull();
    expect(periodStartsOf('January')).toBeNull();
  });

  it('is not available without the metrics-setup capability', () => {
    projectionStore.getState().hydrate(makeState([]));
    render(<SetupConsole />);
    expect(within(metricsSection()).getByText('Not available')).toBeTruthy();
  });

  it('lists each version with its state; one without a source report cannot go live', async () => {
    render(<SetupConsole />);
    await within(metricsSection()).findByText('Gross margin');
    expect(within(row('sales.gross_margin@2')).getByText(METRIC_STATE_TEXT.not_checked)).toBeTruthy();
    expect(within(row('sales.gross_margin@2')).getByText(/whoever holds the role finance_controller/)).toBeTruthy();
    expect(within(row('sales.cogs@1')).getByText(METRIC_STATE_TEXT.no_reconciliation)).toBeTruthy();
    expect(within(row('sales.cogs@1')).queryByRole('button', { name: 'Check against the source report' })).toBeNull();
  });

  it('checks a period against an uploaded figure and asks finance to accept a mismatch', async () => {
    render(<SetupConsole />);
    await within(metricsSection()).findByText('Gross margin');
    const gm = row('sales.gross_margin@2');
    const check = within(gm).getByRole('button', { name: 'Check against the source report' });
    expect((check as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(gm).getByLabelText('Period start (YYYY-MM-DD)'), { target: { value: '2026-01-01' } });
    fireEvent.change(within(gm).getByLabelText('Figure in the source report'), { target: { value: '999' } });
    expect((check as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(gm).getByLabelText('Where the figure comes from'), { target: { value: 'January P&L, page 2' } });
    fireEvent.click(check);
    await waitFor(() =>
      expect(checkMetricPeriods).toHaveBeenCalledWith('sales.gross_margin', 2, ['2026-01-01'], [
        { period_start: '2026-01-01', value: '999', evidence: 'January P&L, page 2' },
      ]),
    );
    const ask = await within(metricsSection()).findByRole('button', { name: 'Ask finance to accept' });
    expect((ask as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(row('sales.gross_margin@2')).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(ask);
    await waitFor(() => expect(requestMetricAcceptance).toHaveBeenCalledWith(expect.stringContaining('mchk_mock_'), REASON, 72));
    await within(metricsSection()).findByText(METRIC_STATE_TEXT.waiting_for_finance);
  });

  it('asks the owner role for go-live once every period matches', async () => {
    render(<SetupConsole />);
    await within(metricsSection()).findByText('Gross margin');
    const gm = row('sales.gross_margin@2');
    expect(within(gm).queryByRole('button', { name: 'Ask for go-live' })).toBeNull();
    fireEvent.change(within(gm).getByLabelText('Period start (YYYY-MM-DD)'), { target: { value: '2026-01-01' } });
    fireEvent.change(within(gm).getByLabelText('Figure in the source report'), { target: { value: '120.25' } });
    fireEvent.change(within(gm).getByLabelText('Where the figure comes from'), { target: { value: 'January P&L' } });
    fireEvent.click(within(gm).getByRole('button', { name: 'Check against the source report' }));
    const goLive = await within(metricsSection()).findByRole('button', { name: 'Ask for go-live' });
    fireEvent.click(goLive);
    await waitFor(() =>
      expect(requestMetricGoLive).toHaveBeenCalledWith('sales.gross_margin', 2, [expect.stringContaining('mchk_mock_')], 72),
    );
    await within(metricsSection()).findByText(METRIC_STATE_TEXT.waiting_for_go_live);
    await within(metricsSection()).findByText(/apr-golive-sales.gross_margin is waiting in the inbox/);
  });
});
