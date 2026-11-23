import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { LinkPair, StateOfRecord } from '@/ipc/types';
import type { KnowledgeCandidate } from '@/ipc/types-setup';
import { projectionStore } from '@/store/projection';
import { queryClient } from '@/lib/queryClient';
import { createSetupMock } from '@/ipc/setup-mock';

// ADR-0172 D8 (ENG-2753): the setup checklist over the existing setup calls.

let mock = createSetupMock();
const studioListIngresses = vi.fn();
const listLinkPairs = vi.fn();
const confirmLinkPair = vi.fn();
const rejectLinkPair = vi.fn();
const submitKnowledgeReview = vi.fn();
const confirmSoftCost = vi.fn();
const connectChangeLog = vi.fn();
const draftResponseTime = vi.fn();
const confirmResponseTime = vi.fn();
const rejectResponseTime = vi.fn();
const reviewRoleGrant = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    studioListIngresses: (...a: unknown[]) => studioListIngresses(...a),
    studioListCoverage: async (id: string) => ({ ingress_id: id, entries: [], all_confirmed: false }),
    studioConfirmCoverage: vi.fn(),
    listLinkPairs: (...a: unknown[]) => listLinkPairs(...a),
    confirmLinkPair: (...a: unknown[]) => confirmLinkPair(...a),
    rejectLinkPair: (...a: unknown[]) => rejectLinkPair(...a),
    listKnowledgeSets: () => mock.listKnowledgeSets(),
    getKnowledgeReview: (id: string) => mock.getKnowledgeReview(id),
    submitKnowledgeReview: (...a: Parameters<ReturnType<typeof createSetupMock>['submitKnowledgeReview']>) => {
      submitKnowledgeReview(...a);
      return mock.submitKnowledgeReview(...a);
    },
    listSoftCosts: () => mock.listSoftCosts(),
    confirmSoftCost: (...a: Parameters<ReturnType<typeof createSetupMock>['confirmSoftCost']>) => {
      confirmSoftCost(...a);
      return mock.confirmSoftCost(...a);
    },
    listChangeLogs: () => mock.listChangeLogs(),
    connectChangeLog: (...a: Parameters<ReturnType<typeof createSetupMock>['connectChangeLog']>) => {
      connectChangeLog(...a);
      return mock.connectChangeLog(...a);
    },
    listResponseTimes: () => mock.listResponseTimes(),
    draftResponseTime: (...a: Parameters<ReturnType<typeof createSetupMock>['draftResponseTime']>) => {
      draftResponseTime(...a);
      return mock.draftResponseTime(...a);
    },
    confirmResponseTime: (...a: Parameters<ReturnType<typeof createSetupMock>['confirmResponseTime']>) => {
      confirmResponseTime(...a);
      return mock.confirmResponseTime(...a);
    },
    rejectResponseTime: (...a: Parameters<ReturnType<typeof createSetupMock>['rejectResponseTime']>) => {
      rejectResponseTime(...a);
      return mock.rejectResponseTime(...a);
    },
    listRoleGrants: () => mock.listRoleGrants(),
    reviewRoleGrant: (...a: Parameters<ReturnType<typeof createSetupMock>['reviewRoleGrant']>) => {
      reviewRoleGrant(...a);
      return mock.reviewRoleGrant(...a);
    },
  },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children }: { to: string; search?: { ingress?: string }; children: ReactNode }) => (
    <a href={`${to}?ingress=${search?.ingress ?? ''}`}>{children}</a>
  ),
}));

import { SetupConsole, amendValue, backtestOf, buildDecisions, formatSeconds } from './SetupConsole';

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

const ALL = ['ingress-studio', 'links', 'knowledge-review', 'soft-costs', 'org-directory'];
const REASON = 'Checked against the customer sheet';

const pair: LinkPair = {
  pair: { namespace_id: 'default', family: 'identity', from_ref: 'person/ada', to_ref: 'employee/E-7', relation: 'same_as' },
  confidence: 0.92,
  candidates: [],
  confirmations: [],
  already_confirmed: false,
};

function section(name: string) {
  return screen.getByRole('region', { name });
}

describe('SetupConsole (ADR-0172 D8 setup checklist)', () => {
  beforeEach(() => {
    mock = createSetupMock();
    projectionStore.getState().reset();
    projectionStore.getState().hydrate(makeState('operator', ALL));
    queryClient.clear();
    for (const f of [
      studioListIngresses, listLinkPairs, confirmLinkPair, rejectLinkPair, submitKnowledgeReview, confirmSoftCost, connectChangeLog,
      draftResponseTime, confirmResponseTime, rejectResponseTime, reviewRoleGrant,
    ]) {
      f.mockReset();
    }
    studioListIngresses.mockResolvedValue([
      { ingress_id: 'odoo', display_name: 'Odoo', state: 'ARMED', health: 'ok', pinned_release: '' },
    ]);
    listLinkPairs.mockResolvedValue([pair]);
    confirmLinkPair.mockResolvedValue({ command_id: 'c1', deduped: false, confirmations: [] });
    rejectLinkPair.mockResolvedValue({ command_id: 'c2', deduped: false, retracted: 1 });
  });

  it('lists every procedure and says which have no call', async () => {
    projectionStore.getState().hydrate(makeState('operator', ['links']));
    render(<SetupConsole />);
    for (const name of ['Field mappings', 'History coverage', 'Change log', 'Domain knowledge', 'Soft costs', 'Organisation roles and response times']) {
      expect(within(section(name)).getByText('Not available')).toBeTruthy();
    }
    expect(within(section('Identity links')).queryByText('Not available')).toBeNull();
    expect(studioListIngresses).not.toHaveBeenCalled();
    await screen.findByText('person/ada');
  });

  it('confirms and rejects a drafted identity link with a reason', async () => {
    render(<SetupConsole />);
    const links = section('Identity links');
    await within(links).findByText('person/ada');
    const confirm = within(links).getByRole('button', { name: 'Confirm' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(links).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirmLinkPair).toHaveBeenCalledWith(pair.pair, REASON));
    fireEvent.change(within(links).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(links).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(rejectLinkPair).toHaveBeenCalledWith(pair.pair, REASON));
  });

  it('sends a knowledge review with a fix and a rejection', async () => {
    render(<SetupConsole />);
    const dk = section('Domain knowledge');
    fireEvent.click(await within(dk).findByText('Press line FMEA'));
    const first = await within(dk).findByLabelText('Decision on dk.failure_mode/die-wear');
    fireEvent.change(first, { target: { value: 'fix' } });
    fireEvent.change(within(dk).getByLabelText('severity of dk.failure_mode/die-wear'), { target: { value: '8' } });
    fireEvent.change(within(dk).getByLabelText('Decision on dk.cause/lubrication'), { target: { value: 'reject' } });
    fireEvent.change(within(dk).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(dk).getByRole('button', { name: 'Send the review' }));
    await waitFor(() => expect(submitKnowledgeReview).toHaveBeenCalled());
    const [setId, ids, decisions, reason] = submitKnowledgeReview.mock.calls[0];
    expect(setId).toBe('fmea-press-line');
    expect(ids).toEqual(['ki_cand_1', 'ki_cand_2']);
    expect(reason).toBe(REASON);
    expect(decisions).toEqual([
      { candidate_id: 'ki_cand_1', action: 'fix', amend: [expect.objectContaining({ predicate: 'severity', number: 8 })], citations: [] },
      { candidate_id: 'ki_cand_2', action: 'reject', amend: [], citations: [] },
    ]);
    await within(dk).findByText(/Sent for approval \(apr-review-fmea-press-line\) to user:quality-lead/);
  });

  it('confirms a drafted soft cost with its backtest, or fixes the figure', async () => {
    render(<SetupConsole />);
    const sc = section('Soft costs');
    await within(sc).findByText('overtime@1');
    fireEvent.click(within(sc).getByLabelText('Fix the figure'));
    fireEvent.change(within(sc).getByLabelText('Amount (EUR per h)'), { target: { value: '14' } });
    const send = within(sc).getByRole('button', { name: 'Fix and send' });
    fireEvent.change(within(sc).getByLabelText('Reason'), { target: { value: REASON } });
    expect((send as HTMLButtonElement).disabled).toBe(true); // no backtest yet
    fireEvent.change(within(sc).getByLabelText('Backtest objects (comma-separated ids)'), { target: { value: 'order/1, order/2' } });
    fireEvent.change(within(sc).getByLabelText('Backtest from'), { target: { value: '2026-11-01T00:00:00Z' } });
    fireEvent.change(within(sc).getByLabelText('Backtest to'), { target: { value: '2026-11-20T00:00:00Z' } });
    fireEvent.click(send);
    await waitFor(() => expect(confirmSoftCost).toHaveBeenCalled());
    const [rule, version, fix, hours, backtest, reason] = confirmSoftCost.mock.calls[0];
    expect([rule, version, hours, reason]).toEqual(['overtime', 1, 72, REASON]);
    expect(fix).toEqual({ amount: '14', currency: 'EUR', unit: 'h', note: REASON });
    expect(backtest).toEqual({
      entities: ['order/1', 'order/2'],
      from_unix_ms: Date.parse('2026-11-01T00:00:00Z'),
      to_unix_ms: Date.parse('2026-11-20T00:00:00Z'),
      step: '24h',
      max_evaluations: 100,
    });
    await within(sc).findByText('No drafted soft cost is waiting.');
  });

  it('connects a change log over the current mapping revision', async () => {
    render(<SetupConsole />);
    const cl = section('Change log');
    fireEvent.click(await within(cl).findByText('MES export'));
    const json = '{"match":{"path":"table","equals":"audit"}}';
    fireEvent.change(within(cl).getAllByLabelText(/Change log \(JSON\)/)[1], { target: { value: json } });
    fireEvent.change(within(cl).getAllByLabelText('Reason')[1], { target: { value: REASON } });
    fireEvent.click(within(cl).getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(connectChangeLog).toHaveBeenCalledWith('mes', 1, json, REASON));
  });

  it('confirms a drafted response time with the value shown, and rejects one', async () => {
    render(<SetupConsole />);
    const org = section('Organisation roles and response times');
    await within(org).findByText(/directory attribute "sla_hours"/);
    const role = await within(org).findByRole('group', { name: 'role maintenance_planner' });
    expect(within(role).getByText('none in force')).toBeTruthy();
    expect(within(role).getByText('Draft: 4h')).toBeTruthy();
    fireEvent.change(within(role).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(role).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(confirmResponseTime).toHaveBeenCalledWith('role', 'maintenance_planner', 14400, REASON));
    await within(org).findByText(/in force: 4h, confirmed by user:you/);
    const person = within(org).getByRole('group', { name: 'person ana' });
    expect(within(person).getByText('imported from the directory')).toBeTruthy();
    fireEvent.change(within(person).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(person).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(rejectResponseTime).toHaveBeenCalledWith('person', 'ana', REASON));
  });

  it('enters a role time as a draft and records a role review', async () => {
    render(<SetupConsole />);
    const org = section('Organisation roles and response times');
    const grant = await within(org).findByRole('group', { name: 'maintenance_planner of ana' });
    fireEvent.click(within(org).getByText('Enter a response time'));
    fireEvent.change(within(org).getByLabelText('Role name (as monitors name it)'), { target: { value: 'shift_lead' } });
    fireEvent.change(within(org).getByLabelText('Response time (hours, or 90m)'), { target: { value: '90m' } });
    const reasons = within(org).getAllByLabelText('Reason');
    fireEvent.change(reasons[reasons.length - 2], { target: { value: REASON } });
    fireEvent.click(within(org).getByRole('button', { name: 'Save as draft' }));
    await waitFor(() => expect(draftResponseTime).toHaveBeenCalledWith('role', 'shift_lead', '90m', REASON));
    const drafted = await within(org).findByRole('group', { name: 'role shift_lead' });
    expect(within(drafted).getByText('Draft: 1h30m')).toBeTruthy();

    expect(within(grant).getByText('not reviewed')).toBeTruthy();
    fireEvent.change(within(grant).getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(within(grant).getByRole('button', { name: 'Mark reviewed' }));
    await waitFor(() => expect(reviewRoleGrant).toHaveBeenCalledWith('ana', 'maintenance_planner', REASON));
    await within(org).findByText('reviewed by user:you');
  });

  it('keeps a viewer from acting', async () => {
    projectionStore.getState().hydrate(makeState('viewer', ALL));
    render(<SetupConsole />);
    const links = section('Identity links');
    await within(links).findByText('person/ada');
    fireEvent.change(within(links).getByLabelText('Reason'), { target: { value: REASON } });
    expect((within(links).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('setup form helpers', () => {
  const cand = (values: KnowledgeCandidate['values']): KnowledgeCandidate => ({
    candidate_id: 'c', kind: 'k', entity_id: 'e', values, evidence_id: '', citations: [], asserted_by: '', asserted_at_unix_ms: 0,
    decided: '', classification: [],
  });
  const num = { predicate: 'severity', type: 'number', text: '', number: 7, date_unix_ms: 0, entity_ref: '', decimal: '' };

  it('amends only a value that fits its type', () => {
    expect(amendValue(num, '9')).toMatchObject({ number: 9 });
    expect(amendValue(num, 'nine')).toBeNull();
    expect(amendValue({ ...num, type: 'decimal' }, '1.50')).toMatchObject({ decimal: '1.50' });
    expect(amendValue({ ...num, type: 'decimal' }, '1e3')).toBeNull();
    expect(amendValue({ ...num, type: 'text' }, ' ')).toBeNull();
  });

  it('refuses a fix that changes nothing or does not fit', () => {
    expect(buildDecisions([cand([num])], { c: 'fix' }, {})).toBeNull();
    expect(buildDecisions([cand([num])], { c: 'fix' }, { 'c#0': 'x' })).toBeNull();
    expect(buildDecisions([cand([num])], { c: 'keep' }, {})).toEqual([{ candidate_id: 'c', action: 'keep', amend: [], citations: [] }]);
    expect(buildDecisions([cand([num])], {}, {})).toEqual([]);
  });

  it('writes a response time as hours and minutes', () => {
    expect(formatSeconds(14400)).toBe('4h');
    expect(formatSeconds(5400)).toBe('1h30m');
    expect(formatSeconds(2700)).toBe('45m');
  });

  it('builds a backtest only from complete, ordered fields', () => {
    expect(backtestOf('a, b', '2026-11-01', '2026-11-02', '1h', '10')).toMatchObject({ entities: ['a', 'b'], max_evaluations: 10 });
    expect(backtestOf('', '2026-11-01', '2026-11-02', '1h', '10')).toBeNull();
    expect(backtestOf('a', '2026-11-02', '2026-11-01', '1h', '10')).toBeNull();
    expect(backtestOf('a', '2026-11-01', '2026-11-02', '1h', '0')).toBeNull();
  });
});
