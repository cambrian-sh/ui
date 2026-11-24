import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UnknownToolCallsPanel } from '@/screens/inbox/UnknownToolCallsPanel';
import { projectionStore } from '@/store/projection';
import type { StateOfRecord, UnknownToolCall } from '@/ipc/types';

// ENG-2822 (contract 0121): the Inbox lists tool calls whose outcome is unknown
// (never their arguments) and resolves one with a reason: took effect, not done,
// or retry once.

const { listUnknownToolCalls, resolveUnknownToolCall } = vi.hoisted(() => ({
  listUnknownToolCalls: vi.fn(),
  resolveUnknownToolCall: vi.fn(),
}));
vi.mock('@/ipc', () => ({ ipc: { listUnknownToolCalls, resolveUnknownToolCall } }));

const timedOut: UnknownToolCall = {
  key: 'k1', tool: 'mcp:odoo/create_purchase_order', run_id: 'run-41', step_index: 2, principal: 'ayse',
  session_id: 's1', args_hash: '9b1e40c2aa7f00112233', state: 'ambiguous',
  error: 'outcome unknown: mcp:odoo/create_purchase_order was sent but no answer came back',
  created_at_unix_ms: Date.now() - 60_000, updated_at_unix_ms: Date.now() - 60_000,
};
const crashed: UnknownToolCall = { ...timedOut, key: 'k2', tool: 'mcp:mail/send', state: 'dispatched', error: '' };

function state(role: 'operator' | 'viewer'): StateOfRecord {
  return {
    connection: { status: 'live', endpoint: 'mock://k', last_known_state_at: new Date().toISOString(), reason: null },
    role, kernel_version: 'x', contract_version: '0121', capabilities: ['unknown-tool-calls'], contract_skew: 0,
    plugins: [], cursor: 0, plans: [], sessions: [], audit_tail: [], pending_hitl: [], agents: [], tools: [],
    scope: {}, watch_configs: [],
  } as StateOfRecord;
}

describe('UnknownToolCallsPanel (ENG-2822)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectionStore.getState().reset();
    listUnknownToolCalls.mockResolvedValueOnce([timedOut, crashed]).mockResolvedValue([crashed]);
    resolveUnknownToolCall.mockResolvedValue({ deduped: false });
  });

  it('resolves a call with a reason and drops it from the list', async () => {
    projectionStore.getState().hydrate(state('operator'));
    render(<UnknownToolCallsPanel />);
    expect(await screen.findByText(/was sent but no answer came back/)).toBeInTheDocument();
    expect(screen.getByText('in flight when the kernel stopped')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retry once' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Not done' })[0]).toBeDisabled(); // no reason yet
    fireEvent.change(screen.getByPlaceholderText(/checked the order list/), { target: { value: 'no PO in Odoo' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry once' })[0]);
    await waitFor(() => expect(resolveUnknownToolCall).toHaveBeenCalledWith('k1', 'retry', 'no PO in Odoo'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Retry once' })).toHaveLength(1));
    expect(listUnknownToolCalls).toHaveBeenCalledWith(100);
  });

  it('never shows the arguments, only a short hash', async () => {
    projectionStore.getState().hydrate(state('operator'));
    render(<UnknownToolCallsPanel />);
    await screen.findByText(/was sent but no answer came back/);
    expect(screen.getAllByText('9b1e40c2aa7f')).toHaveLength(2);
  });

  it('a viewer sees them but cannot resolve', async () => {
    projectionStore.getState().hydrate(state('viewer'));
    render(<UnknownToolCallsPanel />);
    await screen.findByText(/was sent but no answer came back/);
    fireEvent.change(screen.getByPlaceholderText(/checked the order list/), { target: { value: 'x' } });
    expect(screen.getAllByRole('button', { name: 'Took effect' })[0]).toBeDisabled();
  });

  it('renders nothing when nothing needs a person', async () => {
    listUnknownToolCalls.mockReset().mockResolvedValue([]);
    projectionStore.getState().hydrate(state('operator'));
    const { container } = render(<UnknownToolCallsPanel />);
    await waitFor(() => expect(listUnknownToolCalls).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
