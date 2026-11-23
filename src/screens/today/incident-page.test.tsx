import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { StateOfRecord } from '@/ipc/types';
import { projectionStore } from '@/store/projection';
import { queryClient } from '@/lib/queryClient';
import { createTodayMock } from '@/ipc/today-mock';

// ADR-0168 D6 (ENG-2749): an incident's page and taking an item out of it,
// driven through the Today mock twin (the same calls the Tauri commands make).

let mock = createTodayMock();
const getIncident = vi.fn();
const ungroupIncidentItem = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    getIncident: (id: string) => {
      getIncident(id);
      return mock.getIncident(id);
    },
    ungroupIncidentItem: (incidentId: string, itemId: string, reason: string) => {
      ungroupIncidentItem(incidentId, itemId, reason);
      return mock.ungroupIncidentItem(incidentId, itemId, reason);
    },
    listTodayItems: () => mock.listTodayItems(false),
    listMonitorPrecision: () => mock.listMonitorPrecision(),
    closeTodayItem: vi.fn(),
    answerApproval: vi.fn(),
    listActionsToApprove: async () => [],
    listDecisionRecords: async () => [],
  },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, className }: { to: string; params?: Record<string, string>; children: ReactNode; className?: string }) => (
    <a href={Object.entries(params ?? {}).reduce((p, [k, v]) => p.replace(`$${k}`, v), to)} className={className}>
      {children}
    </a>
  ),
}));

import { IncidentPage, evidenceText, formatGap } from './IncidentPage';
import { TodayConsole } from './TodayConsole';

function makeState(role: string, capabilities: string[]): StateOfRecord {
  return {
    connection: { status: 'live', endpoint: 'mock://localhost', last_known_state_at: new Date().toISOString(), reason: null },
    role, kernel_version: '0.6.9-alpha', contract_version: '0120', capabilities, contract_skew: 0, plugins: [], cursor: 0,
    plans: [], sessions: [], audit_tail: [], pending_hitl: [], agents: [], tools: [], scope: {}, watch_configs: [],
  } as unknown as StateOfRecord;
}

const REASON = 'The credit hold has a different cause';

describe('IncidentPage (ADR-0168 D6 incidents)', () => {
  beforeEach(() => {
    mock = createTodayMock();
    getIncident.mockReset();
    ungroupIncidentItem.mockReset();
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState('member', ['today-queue']));
    queryClient.clear();
  });

  it('links a Today card to its incident', async () => {
    render(<TodayConsole />);
    const links = await screen.findAllByText('Open the incident');
    // Only the late SO-0007 item joined an incident in the mock.
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/today/incident/inc_so7');
  });

  it('lists the visible members with their evidence and counts the hidden ones', async () => {
    render(<IncidentPage incidentId="inc_so7" />);
    await screen.findByText(/Group order-trouble/);
    const members = screen.getByRole('region', { name: 'Members' });
    const late = within(members).getByRole('article', { name: 'monitor_episode:mep_late_so7' });
    expect(within(late).getByText('sale_order/SO-0007')).toBeTruthy();
    expect(
      within(late).getByText('Grouped on the same object with monitor_episode:mep_credit_so7 (sale_order/SO-0007) 30 min apart'),
    ).toBeTruthy();
    expect(within(late).getByText('late-orders@1 and credit-hold@2')).toBeTruthy();
    expect(screen.getByText('1 more item in this incident you may not see.')).toBeTruthy();
  });

  it('takes an item out with a reason, and it shows as taken out', async () => {
    render(<IncidentPage incidentId="inc_so7" />);
    const credit = await screen.findByRole('article', { name: 'monitor_episode:mep_credit_so7' });
    const button = within(credit).getByRole('button', { name: 'Take out of the incident' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(credit).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(button);
    await waitFor(() => expect(ungroupIncidentItem).toHaveBeenCalledWith('inc_so7', 'monitor_episode:mep_credit_so7', REASON));
    const after = await screen.findByRole('article', { name: 'monitor_episode:mep_credit_so7' });
    await waitFor(() => expect(within(after).getAllByText('Taken out')).toHaveLength(2)); // the badge and the row
    expect(within(after).getByText(new RegExp(REASON))).toBeTruthy();
    expect(within(after).queryByRole('button', { name: 'Take out of the incident' })).toBeNull();
  });

  it('shows the kernel refusal when the person may not take the item out', async () => {
    mock.ungroupIncidentItem = async () => {
      throw new Error('PermissionDenied: only the person the item is addressed to, or an Operator, may take it out');
    };
    render(<IncidentPage incidentId="inc_so7" />);
    const late = await screen.findByRole('article', { name: 'monitor_episode:mep_late_so7' });
    fireEvent.change(within(late).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(late).getByRole('button', { name: 'Take out of the incident' }));
    expect(await within(late).findByRole('alert')).toBeTruthy();
  });

  it('says plainly when the incident is not there to see', async () => {
    render(<IncidentPage incidentId="inc_none" />);
    expect(await screen.findByText(/No incident inc_none you may see/)).toBeTruthy();
  });

  it('writes the evidence as one sentence', () => {
    expect(formatGap(90)).toBe('2 min');
    expect(formatGap(5400)).toBe('1.5 h');
    expect(
      evidenceText({
        basis: 'relationship', with_item_id: 'x', objects: [], link_id: '', link_relation: '', relationship: 'dk.relationship/r1',
        relationship_revision: 3, gap_seconds: 7200, versions: [],
      }),
    ).toBe('Grouped on a confirmed relationship with x through relationship dk.relationship/r1 (set revision 3) 2 h apart');
  });
});
