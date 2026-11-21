import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ipc } from '@/ipc';
import type { Characteristic, ObjectPage, StateOfRecord } from '@/ipc/types';
import { queryClient } from '@/lib/queryClient';
import { projectionStore } from '@/store/projection';
import { CharacteristicsPane } from './CharacteristicsPane';
import { ExplorePane } from './ExplorePane';

// ENG-2420 (ADR-0161 D3): the object page flags a value's characteristic
// verdict with the version that judged it and shows its stored unit; an
// operator lists and records characteristics over the substrate lane's
// ListCharacteristics / RecordCharacteristic.

vi.mock('@/ipc', () => ({
  ipc: {
    getObject: vi.fn(),
    knowledgeQuery: vi.fn(),
    listKnowledgeEntities: vi.fn(),
    listCharacteristics: vi.fn(),
    recordCharacteristic: vi.fn(),
  },
}));

function liveAs(role: string): StateOfRecord {
  return {
    connection: { status: 'live', endpoint: 'mock://localhost', last_known_state_at: new Date().toISOString(), reason: null },
    role,
    kernel_version: '0.6.9-alpha',
    contract_version: '0104',
    capabilities: ['substrate-query'],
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

const part: ObjectPage = {
  entity_id: 'part/P-1',
  kind: 'part',
  namespace: 'default',
  created_at: '2026-06-01T09:00:00Z',
  first_seen_evidence: 'ev-1',
  decl_version: 3,
  updated_at: '2026-06-12T09:00:00Z',
  properties: [
    {
      property: 'diameter',
      value: { type: 'decimal', display: '25.07' },
      at: '2026-06-12T09:00:00Z',
      source: 'qms',
      evidence_id: 'ev-2',
      conflict: false,
      alternatives: [],
      unit: 'mm',
      conformance: {
        verdict: 'out_of_spec',
        characteristic_id: 'ch1',
        characteristic_version: 2,
        characteristic_label: 'part.diameter rev C v2',
        candidates: [],
        inputs: { 'property:revision': 'C' },
        value: '25.07',
        evaluated_at: '2026-06-12T09:00:01Z',
      },
    },
    {
      property: 'length',
      value: { type: 'decimal', display: '100.0' },
      at: '2026-06-12T09:00:00Z',
      source: 'qms',
      evidence_id: 'ev-2',
      conflict: false,
      alternatives: [],
      unit: 'mm',
      conformance: {
        verdict: 'ambiguous',
        characteristic_id: '',
        characteristic_version: 0,
        characteristic_label: '',
        candidates: ['deviation D-7 v1', 'customer spec K v1'],
        inputs: {},
        value: '100.0',
        evaluated_at: '2026-06-12T09:00:01Z',
      },
    },
    {
      property: 'revision',
      value: { type: 'text', display: 'C' },
      at: '2026-06-02T09:00:00Z',
      source: 'plm',
      evidence_id: 'ev-3',
      conflict: false,
      alternatives: [],
    },
  ],
  lifecycle: null,
  aliases: [],
  links: [],
  timeline: [],
  evidence: ['ev-1', 'ev-2', 'ev-3'],
};

const revC: Characteristic = {
  id: 'ch1',
  version: 2,
  namespace: 'default',
  kind: 'part',
  property: 'diameter',
  name: 'part.diameter rev C',
  level: 'part_revision',
  selectors: [{ via: 'property', name: 'revision', value: 'C' }],
  target: '',
  lsl: '24.95',
  usl: '25.06',
  type: 'decimal',
  valid_from: '',
  valid_to: '',
  recorded_at: '2026-06-05T09:00:00Z',
  recorded_by: 'person:ana',
};

beforeEach(() => {
  queryClient.clear();
  projectionStore.getState().reset();
  projectionStore.getState().hydrate(liveAs('operator'));
  vi.mocked(ipc.listKnowledgeEntities).mockResolvedValue([]);
  vi.mocked(ipc.knowledgeQuery).mockReset().mockResolvedValue({ guarantee: 'g', rows: [] });
  vi.mocked(ipc.getObject).mockReset();
  vi.mocked(ipc.listCharacteristics).mockReset().mockResolvedValue([revC]);
  vi.mocked(ipc.recordCharacteristic).mockReset();
});

describe('characteristic verdicts on the object page', () => {
  it('flags out of spec with the judging version and unit, names ambiguous candidates, and says nothing for an unjudged value', async () => {
    vi.mocked(ipc.getObject).mockResolvedValue(part);
    const { container } = render(
      <ExplorePane selectedEntity="part/P-1" onSelectEntity={vi.fn()} onOpenReceipt={vi.fn()} />,
    );
    const table = await screen.findByRole('table', { name: 'Properties' });
    const rows = table.querySelectorAll('tbody tr');
    expect(rows[0].textContent).toContain('25.07');
    expect(rows[0].textContent).toContain('mm');
    expect(rows[0].textContent).toContain('out of spec');
    expect(rows[0].textContent).toContain('by part.diameter rev C v2');
    expect(rows[0].textContent).toContain('property:revision = C');
    expect(rows[1].textContent).toContain('ambiguous');
    expect(rows[1].textContent).toContain('between deviation D-7 v1, customer spec K v1');
    expect(rows[2].querySelector('[data-verdict]')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('Characteristics pane', () => {
  it('lists the versions and records a new one for an operator', async () => {
    const recorded = { ...revC, version: 3, usl: '25.08' };
    vi.mocked(ipc.recordCharacteristic).mockResolvedValue(recorded);
    const { container } = render(<CharacteristicsPane />);
    const list = await screen.findByRole('table', { name: 'Characteristic versions' });
    expect(list.textContent).toContain('part.diameter rev C');
    expect(list.textContent).toContain('v2');
    expect(list.textContent).toContain('revision = C');
    expect(list.textContent).toContain('LSL 24.95');
    expect(list.textContent).toContain('person:ana');

    const record = screen.getByRole('button', { name: 'Record' });
    expect(record).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'part' } });
    fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'diameter' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'part.diameter rev C' } });
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'part_revision' } });
    expect(screen.getByText('Give at least one limit or a target.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('LSL'), { target: { value: '24.95' } });
    fireEvent.change(screen.getByLabelText('USL'), { target: { value: '25.08' } });
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'revision' } });
    fireEvent.change(screen.getByLabelText('Property value'), { target: { value: 'C' } });
    // ENG-2440: a reason is required, and it travels with the record.
    expect(record).toBeDisabled();
    expect(screen.getByText('A reason is required.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Why record this characteristic'), {
      target: { value: 'drawing rev C released by quality' },
    });
    expect(record).toBeEnabled();
    fireEvent.click(record);

    await waitFor(() => expect(ipc.recordCharacteristic).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ipc.recordCharacteristic).mock.calls[0][1]).toBe('drawing rev C released by quality');
    const sent = vi.mocked(ipc.recordCharacteristic).mock.calls[0][0];
    expect(sent).toMatchObject({
      kind: 'part',
      property: 'diameter',
      name: 'part.diameter rev C',
      level: 'part_revision',
      lsl: '24.95',
      usl: '25.08',
      selectors: [{ via: 'property', name: 'revision', value: 'C' }],
      valid_from: '',
      recorded_by: '',
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Recorded part.diameter rev C v3.');
    await waitFor(() => expect(vi.mocked(ipc.listCharacteristics).mock.calls.length).toBeGreaterThan(1));
    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps recording for operators: a viewer reads but cannot record', async () => {
    projectionStore.getState().hydrate(liveAs('viewer'));
    render(<CharacteristicsPane />);
    await screen.findByRole('table', { name: 'Characteristic versions' });
    expect(screen.getByRole('button', { name: 'Record' })).toBeDisabled();
    expect(screen.getByText(/Operator role required to record a characteristic/)).toBeInTheDocument();
  });

  it('shows a refusal as the kernel said it', async () => {
    vi.mocked(ipc.recordCharacteristic).mockRejectedValue(new Error('characteristic invalid: LSL above USL'));
    render(<CharacteristicsPane />);
    await screen.findByRole('table', { name: 'Characteristic versions' });
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'part' } });
    fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'diameter' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('LSL'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('USL'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Why record this characteristic'), {
      target: { value: 'a spec that the kernel refuses' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    expect(await screen.findByText(/LSL above USL/)).toBeInTheDocument();
  });

  it('shows a read failure as a failure, not as an empty list', async () => {
    vi.mocked(ipc.listCharacteristics).mockRejectedValue(new Error('unavailable'));
    render(<CharacteristicsPane />);
    // One retry (the shared query client) before the error state.
    expect(
      await screen.findByText(/Characteristics could not be read: unavailable/, undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/recorded yet/)).toBeNull();
  });
});
