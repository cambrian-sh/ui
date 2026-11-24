import { useCallback, useEffect, useState } from 'react';
import { ipc } from '@/ipc';
import type { UnknownToolCall, UnknownToolCallAction } from '@/ipc/types';
import { useCommandGate, formatUnixMs } from '@/lib/useCommandGate';
import { errorMessage } from '@/lib/errorMessage';

/**
 * Unknown tool call outcomes (capability `unknown-tool-calls`; ENG-2822).
 *
 * A tool call that was sent and got no answer may have taken effect, so the kernel
 * never sends it again by itself (ENG-812). A call a stopped kernel left in flight is
 * treated the same. A person checks the target system, then says:
 *  - Took effect: it happened; a retry is answered with that.
 *  - Not done: it did not happen and must not be sent; a retry is refused.
 *  - Retry: it did not happen; the next identical call is sent once more, under the
 *    same key.
 * The call's arguments are never shown here, only their hash.
 */
export function UnknownToolCallsPanel() {
  const [calls, setCalls] = useState<UnknownToolCall[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const gate = useCommandGate('resolve a tool call');

  const load = useCallback(async () => {
    try {
      setCalls(await ipc.listUnknownToolCalls(100));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resolve = async (key: string, action: UnknownToolCallAction) => {
    setBusy(`${action}:${key}`);
    try {
      await ipc.resolveUnknownToolCall(key, action, reason.trim());
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (error && !calls) {
    return <p role="alert" className="pt-6 text-[12px] text-[var(--status-err)]">{error}</p>;
  }
  if (!calls || calls.length === 0) return null;

  const reasonMissing = reason.trim() === '';
  const blocked = Boolean(gate) || reasonMissing || busy !== null;
  const title = gate ?? (reasonMissing ? 'Give a reason first' : undefined);
  const actions: { action: UnknownToolCallAction; label: string; busyLabel: string }[] = [
    { action: 'took_effect', label: 'Took effect', busyLabel: 'Saving…' },
    { action: 'no_effect', label: 'Not done', busyLabel: 'Saving…' },
    { action: 'retry', label: 'Retry once', busyLabel: 'Saving…' },
  ];
  return (
    <section aria-label="Unknown tool call outcomes" className="flex flex-col gap-2 pt-6 text-[12px]">
      <h2 className="type-section-title text-[var(--fg-primary)]">Unknown tool call outcomes</h2>
      <p className="max-w-[640px] text-[11.5px] leading-[1.6] text-[var(--fg-muted)]">
        Tool calls that were sent and got no answer. Each may have taken effect, so none is sent
        again on its own. Check the target system, then say it took effect, it was not done, or
        retry it once.
      </p>
      <label className="block">
        <span className="text-[var(--fg-muted)]">Reason (recorded in the audit)</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1"
          placeholder="e.g. checked the order list in the ERP"
        />
      </label>
      <ul className="flex flex-col gap-2">
        {calls.map((c) => (
          <li key={c.key} className="rounded border border-[var(--border-subtle)] p-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono">{c.tool}</span>
              <span className="text-[var(--status-warn)]">
                {c.state === 'dispatched' ? 'in flight when the kernel stopped' : 'outcome unknown'}
              </span>
            </div>
            <div className="text-[var(--fg-muted)]">
              {c.principal && <>for {c.principal} · </>}
              {c.run_id && (
                <>
                  run <span className="font-mono">{c.run_id}</span> step {c.step_index} ·{' '}
                </>
              )}
              args <span className="font-mono">{c.args_hash.slice(0, 12)}</span> · {formatUnixMs(c.updated_at_unix_ms)}
            </div>
            {c.error && <div className="text-[var(--status-err)]">{c.error}</div>}
            <div className="mt-1 flex flex-wrap gap-2">
              {actions.map((a) => (
                <button
                  key={a.action}
                  type="button"
                  onClick={() => void resolve(c.key, a.action)}
                  disabled={blocked}
                  title={title}
                  className="rounded border border-[var(--border-subtle)] px-2 py-0.5 disabled:opacity-50"
                >
                  {busy === `${a.action}:${c.key}` ? a.busyLabel : a.label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-[var(--status-err)]">{error}</p>}
    </section>
  );
}
