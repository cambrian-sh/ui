import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { axe } from 'vitest-axe';
import { projectionStore } from '@/store/projection';
import type { HITLIntervention, OntologyDraftView, Role, StateOfRecord } from '@/ipc/types';
import { ONTOLOGY_DRAFT } from '@/ipc/mock-fixtures';

// The approver's full view of an agent-drafted ontology change
// (T-20261113-approvers-of-an-ontology-change-see-only-a-200).

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));

vi.mock('@/ipc', () => ({
  ipc: {
    resolveHITL: vi.fn().mockResolvedValue({ deduped: false }),
    answerApproval: vi
      .fn()
      .mockResolvedValue({ ok: true, deduped: false, state: 'approved', refusal: '', standing_id: '' }),
    listStandingApprovals: vi.fn().mockResolvedValue([]),
    listSkillProposals: vi.fn().mockResolvedValue([]),
    listSkillGrants: vi.fn().mockResolvedValue({ grants: [], requests: [] }),
    getOntologyDraft: vi.fn(),
  },
}));

import { ipc } from '@/ipc';
import { InboxConsole } from './InboxConsole';
import { joinProbeOf } from './OntologyDraftPanel';

const approval: HITLIntervention = {
  intervention_id: 'apr-o1',
  plan_id: '',
  step_id: '',
  agent_id: 'planner',
  nature: 'approval_request',
  kind: 'ontology_change',
  proposed_action: {
    tool_name: 'ontology_change',
    object: 'od_mock1',
    args_preview: 'tightening change to ontology "default" (v3)…',
  },
  intended_action: null,
  reason: 'ontology_change',
  raised_at: new Date(Date.now() - 30_000).toISOString(),
};

function seed(role: Role, capabilities: string[]) {
  projectionStore.getState().hydrate({
    connection: { status: 'live', endpoint: 'mock://t', last_known_state_at: '', reason: null },
    role,
    capabilities,
    pending_hitl: [approval],
    audit_tail: [],
    plans: [],
    sessions: [],
  } as unknown as StateOfRecord);
}

const REASON = 'read every spec and the dry run';
const OPEN = { name: 'Read the full draft' };

async function openDraft() {
  fireEvent.click(await screen.findByRole('button', OPEN));
  const dialog = await screen.findByRole('dialog', { name: 'Ontology change draft' });
  const d = within(dialog);
  await d.findByText('agent:cognitive-analyst');
  return d;
}

describe('ontology_change approvals: the full draft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectionStore.getState().reset();
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue(structuredClone(ONTOLOGY_DRAFT));
  });

  it('shows every spec current vs drafted, classification, versions, proposer and the dry run', async () => {
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    expect(ipc.getOntologyDraft).toHaveBeenCalledWith('od_mock1');
    expect(d.getAllByText('v3')).toHaveLength(2); // base and current
    expect(d.getByText(/"lost" is not a status/)).toBeInTheDocument();
    // The modified kind shows both sides; the new relation says it is new.
    expect(d.getByLabelText('kind order: Declared now').textContent).toContain('"lost"');
    expect(d.getByLabelText('kind order: As drafted').textContent).not.toContain('"lost"');
    expect(d.getByLabelText('relation ships_to: As drafted')).toBeInTheDocument();
    expect(d.queryByLabelText('relation ships_to: Declared now')).not.toBeInTheDocument();
    expect(d.getByText(/new — nothing is declared under this name yet/)).toBeInTheDocument();
    expect(d.getByText(/Approving now would apply it as drafted/)).toBeInTheDocument();
    expect(d.getAllByText('kind order.status').length).toBeGreaterThan(0);
  });

  it('decides from the draft with the mandatory reason', async () => {
    seed('operator', ['substrate-query', 'addressed-approvals']);
    render(<InboxConsole />);
    const d = await openDraft();
    const approve = d.getByRole('button', { name: 'Approve and apply' });
    expect(approve).toBeDisabled();
    fireEvent.change(d.getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(approve);
    await waitFor(() =>
      expect(ipc.answerApproval).toHaveBeenCalledWith({
        id: 'apr-o1',
        approve: true,
        standing: false,
        standing_ttl_seconds: 0,
        reason: REASON,
      }),
    );
  });

  it('says why approving now would apply nothing', async () => {
    const moved: OntologyDraftView = {
      ...structuredClone(ONTOLOGY_DRAFT),
      current_version: 4,
      dry_run_refusal: 'namespace "default" moved from version 3 to 4 since it was drafted',
    };
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue(moved);
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    expect(d.getByRole('alert')).toHaveTextContent('moved from version 3 to 4');
    expect(d.getByText('The declarations moved since this was drafted.')).toBeInTheDocument();
  });

  it('blocks deciding a draft that is no longer pending', async () => {
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue({
      ...structuredClone(ONTOLOGY_DRAFT),
      state: 'superseded',
      dry_run_ran: false,
    });
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    fireEvent.change(d.getByLabelText('Reason'), { target: { value: REASON } });
    expect(d.getByRole('button', { name: 'Approve and apply' })).toBeDisabled();
    expect(d.getByText(/No dry run/)).toBeInTheDocument();
  });

  it('is not offered to a Viewer or a member (the kernel read is Operator-only)', async () => {
    for (const role of ['viewer', 'member'] as Role[]) {
      projectionStore.getState().reset();
      seed(role, ['substrate-query']);
      const { unmount } = render(<InboxConsole />);
      await screen.findByText('1 decision waiting · longest waiting first');
      expect(screen.queryByRole('button', OPEN)).not.toBeInTheDocument();
      unmount();
    }
    expect(ipc.getOntologyDraft).not.toHaveBeenCalled();
  });

  it('is not offered when the kernel does not advertise the substrate plane', async () => {
    seed('operator', []);
    render(<InboxConsole />);
    await screen.findByText('1 decision waiting · longest waiting first');
    expect(screen.queryByRole('button', OPEN)).not.toBeInTheDocument();
    expect(ipc.getOntologyDraft).not.toHaveBeenCalled();
  });

  it('says so when the draft cannot be read', async () => {
    vi.mocked(ipc.getOntologyDraft).mockRejectedValue(
      new Error('PermissionDenied: reading an ontology draft needs the Operator role'),
    );
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    fireEvent.click(await screen.findByRole('button', OPEN));
    expect(await screen.findByText(/The draft could not be read\. PermissionDenied/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and apply' })).not.toBeInTheDocument();
  });

  it('shows each recorded check: the join, both sides, null keys, fan-out and cardinality', async () => {
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    const checks = d.getByRole('region', { name: 'Checks run when it was drafted' });
    const c = within(checks);
    const item = within(c.getByRole('listitem', { name: 'relation ships_to' }));
    expect(item.getByText('source_join')).toBeInTheDocument();
    expect(item.getByText(/^180 of 200 rows join/)).toBeInTheDocument();
    expect(item.getByText('shipments joined to addresses on address_id = id')).toBeInTheDocument();
    const table = within(item.getByRole('table', { name: 'relation ships_to: join probe' }));
    const rows = table.getAllByRole('row');
    // header, then the from side and the to side: rows read, matched, unmatched, null keys
    expect(rows[1]).toHaveTextContent(/shipments\s*200\s*180\s*20\s*4/);
    expect(rows[2]).toHaveTextContent(/addresses\s*160\s*150\s*10\s*0/);
    expect(item.getByText('0% of 150 matched keys meet several rows (0; up to 1 per key)')).toBeInTheDocument();
    expect(item.getByText('observed one, declared one')).toBeInTheDocument();
    expect(item.getByText("Show the check's record as JSON")).toBeInTheDocument();
  });

  it('shows a check that could not run as not checked, with its reason', async () => {
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue({
      ...structuredClone(ONTOLOGY_DRAFT),
      findings: [
        {
          check: 'source_join',
          subject: 'relation ships_to',
          summary: '',
          refusal: 'the probe did not finish within 15s: context deadline exceeded',
          detail_json: '',
        },
      ],
    });
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    const item = within(d.getByRole('listitem', { name: 'relation ships_to' }));
    expect(
      item.getByText('Not checked: the probe did not finish within 15s: context deadline exceeded'),
    ).toBeInTheDocument();
    expect(item.queryByRole('table')).not.toBeInTheDocument();
    expect(item.queryByText("Show the check's record as JSON")).not.toBeInTheDocument();
  });

  it('marks a join declared one whose keys meet several rows, and a capped probe', async () => {
    const detail = {
      ...JSON.parse(ONTOLOGY_DRAFT.findings[0].detail_json),
      row_cap: 200,
      from_capped: true,
      fan_out_keys: 30,
      fan_out_share: 0.2,
      max_to_per_key: 3,
      observed_cardinality: 'many',
      declared_cardinality: 'one',
    };
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue({
      ...structuredClone(ONTOLOGY_DRAFT),
      findings: [{ ...ONTOLOGY_DRAFT.findings[0], detail_json: JSON.stringify(detail) }],
    });
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    const item = within(d.getByRole('listitem', { name: 'relation ships_to' }));
    expect(item.getByText('observed many, declared one').className).toContain('status-warn');
    expect(item.getByText('20% of 150 matched keys meet several rows (30; up to 3 per key)')).toBeInTheDocument();
    expect(item.getByText(/first 200 rows of a side that had more/)).toBeInTheDocument();
  });

  it('shows no checks section when nothing was checked', async () => {
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue({ ...structuredClone(ONTOLOGY_DRAFT), findings: [] });
    seed('operator', ['substrate-query']);
    render(<InboxConsole />);
    const d = await openDraft();
    expect(d.queryByRole('region', { name: 'Checks run when it was drafted' })).not.toBeInTheDocument();
  });

  it('has no axe violations with the draft open', async () => {
    seed('operator', ['substrate-query']);
    const { container } = render(<InboxConsole />);
    await openDraft();
    expect(await axe(container)).toHaveNoViolations();
  });
});

// ENG-2687: ok=true with a refusal means the answer landed but its effect failed.
describe('approval answers whose effect failed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectionStore.getState().reset();
    vi.mocked(ipc.getOntologyDraft).mockResolvedValue(structuredClone(ONTOLOGY_DRAFT));
  });

  it('shows "approved, but applying it failed" with the kernel text', async () => {
    vi.mocked(ipc.answerApproval).mockResolvedValueOnce({
      ok: true,
      deduped: false,
      state: 'approved',
      refusal: 'batch commit refused: namespace moved',
      standing_id: '',
    });
    seed('operator', ['substrate-query', 'addressed-approvals']);
    render(<InboxConsole />);
    const d = await openDraft();
    fireEvent.change(d.getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(d.getByRole('button', { name: 'Approve and apply' }));
    expect(
      await screen.findByText('Approved, but applying it failed: batch commit refused: namespace moved'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing was decided/)).not.toBeInTheDocument();
  });

  it('shows nothing extra when the approval applied', async () => {
    seed('operator', ['substrate-query', 'addressed-approvals']);
    render(<InboxConsole />);
    const d = await openDraft();
    fireEvent.change(d.getByLabelText('Reason'), { target: { value: REASON } });
    fireEvent.click(d.getByRole('button', { name: 'Approve and apply' }));
    await waitFor(() => expect(ipc.answerApproval).toHaveBeenCalled());
    expect(screen.queryByText(/applying it failed/)).not.toBeInTheDocument();
  });
});

describe('joinProbeOf', () => {
  it("reads a record with both sides' counts and defaults what is missing", () => {
    const p = joinProbeOf(
      JSON.stringify({
        from_rows: 3, from_matched: 2, from_unmatched: 1, from_null_keys: 1,
        to_rows: 2, to_matched: 2, to_unmatched: 0, to_null_keys: 0,
      }),
    );
    expect(p).not.toBeNull();
    expect(p?.declared_cardinality).toBe('many');
    expect(p?.observed_cardinality).toBe('');
    expect(p?.on).toEqual([]);
    expect(p?.fan_out_share).toBe(0);
  });

  it('leaves any other record raw', () => {
    expect(joinProbeOf('')).toBeNull();
    expect(joinProbeOf('not json')).toBeNull();
    expect(joinProbeOf('[1,2]')).toBeNull();
    expect(joinProbeOf(JSON.stringify({ from_rows: 3 }))).toBeNull();
    expect(joinProbeOf(JSON.stringify({ rows: 3, limit: 10 }))).toBeNull();
  });
});
