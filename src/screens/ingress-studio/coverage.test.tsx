import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { StudioCoverage, StudioCoverageEntry } from '@/ipc/types';
import { queryClient } from '@/lib/queryClient';

// The console's review-and-confirm of an ingress's source history coverage
// (ADR-0161 D7; T-20261120-console-has-no-screen-to-review-and-confirm-an):
// list what the studio drafted per kind.property, let a person correct it, and
// confirm with a reason through IngressStudioAdmin.ConfirmCoverage — the
// confirmation Arm waits for.

const listCoverage = vi.fn();
const confirmCoverage = vi.fn();

vi.mock('@/ipc', () => ({
  ipc: {
    studioListCoverage: (...a: unknown[]) => listCoverage(...a),
    studioConfirmCoverage: (...a: unknown[]) => confirmCoverage(...a),
    studioLifecycle: vi.fn(),
    studioArm: vi.fn(),
    studioRollback: vi.fn(),
    studioSetCredential: vi.fn(),
    studioClearCredential: vi.fn(),
    listOrgAccounts: vi.fn().mockResolvedValue([]),
    listAccountBindings: vi.fn().mockResolvedValue([]),
  },
}));

import { CoverageSection, coverageCorrections, joinCoverage, splitCoverage } from './CoverageSection';
import { LifecyclePane } from './LifecyclePane';

function entry(over: Partial<StudioCoverageEntry>): StudioCoverageEntry {
  return {
    kind: 'order', property: 'state', coverage: 'unknown', connected_at: '2026-11-01T09:00:00Z', known_gaps: '',
    drafted_by: 'ingress-studio:mapping', drafted_at: '2026-11-01T09:05:00Z', confirmed_by: '', confirmed_at: '',
    ...over,
  };
}

function drafted(): StudioCoverage {
  return {
    ingress_id: 'odoo',
    all_confirmed: false,
    entries: [
      entry({ property: 'amount_total', coverage: 'kept (log-recorded changes)' }),
      entry({ property: 'state', coverage: 'unknown' }),
    ],
  };
}

const REASON = 'checked against the Odoo audit log';

describe('history coverage review', () => {
  beforeEach(() => {
    queryClient.clear();
    listCoverage.mockReset();
    confirmCoverage.mockReset();
  });

  it('lists the drafted coverage with the connection date and says Arm waits', async () => {
    listCoverage.mockResolvedValue(drafted());
    render(<CoverageSection ingressId="odoo" readOnly={false} />);

    const rows = await screen.findAllByTestId('coverage-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('order.amount_total')).toBeTruthy();
    expect(within(rows[0]).getByText(/observed since 2026-11-01/)).toBeTruthy();
    expect(within(rows[0]).getByText(/drafted by ingress-studio:mapping/)).toBeTruthy();
    expect(screen.getByTestId('coverage-verdict').textContent).toMatch(/2 of 2 unconfirmed — Arm is refused/);
    expect(listCoverage).toHaveBeenCalledWith('odoo');
  });

  it('confirms with a reason and the corrections a person made, then shows who confirmed', async () => {
    listCoverage.mockResolvedValue(drafted());
    confirmCoverage.mockResolvedValue({
      ingress_id: 'odoo',
      all_confirmed: true,
      entries: [
        entry({ property: 'amount_total', coverage: 'kept (log-recorded changes)', confirmed_by: 'user:ayse', confirmed_at: '2026-11-20T11:00:00Z' }),
        entry({ property: 'state', coverage: 'partial_from 2025-01-01', known_gaps: 'archived orders', confirmed_by: 'user:ayse', confirmed_at: '2026-11-20T11:00:00Z' }),
      ],
    });
    render(<CoverageSection ingressId="odoo" readOnly={false} />);
    await screen.findAllByTestId('coverage-row');

    const confirm = screen.getByRole('button', { name: /Confirm coverage/ });
    expect((confirm as HTMLButtonElement).disabled).toBe(true); // no reason yet

    fireEvent.change(screen.getByLabelText('Coverage of order.state'), { target: { value: 'partial_from' } });
    // partial_from without its date is incomplete: the confirm stays disabled.
    expect(screen.getByText(/needs the date from which the source keeps values/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Earliest kept date of order.state'), { target: { value: '2025-01-01' } });
    fireEvent.change(screen.getByLabelText('Known gaps of order.state'), { target: { value: 'archived orders' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: REASON } });

    const withFix = screen.getByRole('button', { name: 'Confirm with 1 correction' });
    expect((withFix as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(withFix);

    await waitFor(() => expect(confirmCoverage).toHaveBeenCalledTimes(1));
    expect(confirmCoverage).toHaveBeenCalledWith(
      'odoo',
      [{ kind: 'order', property: 'state', coverage: 'partial_from 2025-01-01', connected_at: '', known_gaps: 'archived orders' }],
      REASON,
    );
    expect(await screen.findByText('Coverage confirmed — Arm may proceed.')).toBeTruthy();
    expect(screen.getAllByTestId('coverage-confirmed-by')[0].textContent).toMatch(/confirmed by user:ayse · 2026-11-20/);
    expect(screen.getByTestId('coverage-verdict').textContent).toBe('All coverage is confirmed.');
  });

  it("renders the kernel's refusal of a non-person verbatim", async () => {
    listCoverage.mockResolvedValue(drafted());
    confirmCoverage.mockRejectedValue(new Error('source coverage: only a person confirms coverage, not agent:drafter'));
    render(<CoverageSection ingressId="odoo" readOnly={false} />);
    await screen.findAllByTestId('coverage-row');
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm coverage' }));
    expect(await screen.findByText(/only a person confirms coverage/)).toBeTruthy();
  });

  it('a viewer reads the coverage but has nothing to confirm with', async () => {
    listCoverage.mockResolvedValue(drafted());
    render(<CoverageSection ingressId="odoo" readOnly />);
    await screen.findAllByTestId('coverage-row');
    expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull();
    expect(screen.queryByLabelText('Reason')).toBeNull();
    expect(screen.getByText('kept (log-recorded changes)')).toBeTruthy();
  });

  it('says honestly when nothing is drafted yet', async () => {
    listCoverage.mockResolvedValue({ ingress_id: 'odoo', entries: [], all_confirmed: false });
    render(<CoverageSection ingressId="odoo" readOnly={false} />);
    expect(await screen.findByTestId('coverage-empty')).toBeTruthy();
  });

  it('sits in the overview before Arm, and not on an armed ingress', async () => {
    listCoverage.mockResolvedValue(drafted());
    const { unmount } = render(
      <LifecyclePane ingressId="odoo" state="DRY_RUN" status={null} readOnly={false} onChanged={() => {}} />,
    );
    expect(await screen.findByText('History coverage')).toBeTruthy();
    unmount();
    render(<LifecyclePane ingressId="odoo" state="ARMED" status={null} readOnly={false} onChanged={() => {}} />);
    expect(screen.queryByText('History coverage')).toBeNull();
  });
});

describe('coverage values', () => {
  it('splits and joins partial_from', () => {
    expect(splitCoverage('partial_from 2025-01-01')).toEqual({ choice: 'partial_from', date: '2025-01-01' });
    expect(splitCoverage('kept')).toEqual({ choice: 'kept', date: '' });
    expect(joinCoverage('partial_from', '2025-01-01')).toBe('partial_from 2025-01-01');
    expect(joinCoverage('partial_from', '')).toBe('');
    expect(joinCoverage('overwritten', '2025-01-01')).toBe('overwritten');
  });

  it('sends only what changed', () => {
    const entries = drafted().entries;
    const k = (p: string) => `order\u0000${p}`;
    expect(coverageCorrections(entries, {})).toEqual([]);
    expect(
      coverageCorrections(entries, { [k('amount_total')]: { choice: 'kept (log-recorded changes)', date: '', knownGaps: '' } }),
    ).toEqual([]);
    expect(coverageCorrections(entries, { [k('state')]: { choice: 'overwritten', date: '', knownGaps: '' } })).toEqual([
      { kind: 'order', property: 'state', coverage: 'overwritten', connected_at: '', known_gaps: '' },
    ]);
    expect(coverageCorrections(entries, { [k('state')]: { choice: 'partial_from', date: '', knownGaps: '' } })).toBeNull();
  });
});
