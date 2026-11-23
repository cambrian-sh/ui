import { useCallback, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Badge, Button, EmptyState, ScrollArea } from '@/design-system/components';
import { ReasonField, useReasonGate } from '@/design-system/components/cambrian/reason-field';
import { ipc } from '@/ipc';
import type { DecisionPart } from '@/ipc/types-actions';
import type { CloseReason, MonitorPrecision, TodayItem } from '@/ipc/types-today';
import { CLOSE_REASONS } from '@/ipc/types-today';
import { errorMessage } from '@/lib/errorMessage';
import { formatUnixMs, useCapability, useCommandGate } from '@/lib/useCommandGate';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { ACTIONS_CAPABILITY, DecisionRecords, expectationText, normalizeActionKey } from './DecisionRecords';

/** The capability that decides whether this page exists (ADR-0168 D9). */
export const TODAY_CAPABILITY = 'today-queue';

const CLASS_LABEL: Record<string, string> = {
  safety_legal: 'Safety and legal',
  verified_breach: 'Verified breach',
  other: 'Other',
  data_quality: 'Data quality',
};

const CLASS_ORDER: Record<string, number> = { safety_legal: 0, verified_breach: 1, other: 2, data_quality: 3 };

/**
 * Class first, then deadline (none last), then opening, then id — the order
 * the kernel already returns. Sorted here too so the list cannot reshuffle
 * between two reads; ranking within a class is the kernel's (ADR-0168 D7).
 */
export function orderItems(items: readonly TodayItem[]): TodayItem[] {
  return [...items].sort((a, b) => {
    const c = (CLASS_ORDER[a.class] ?? 2) - (CLASS_ORDER[b.class] ?? 2);
    if (c !== 0) return c;
    const ad = a.rank.deadline_unix_ms || Number.MAX_SAFE_INTEGER;
    const bd = b.rank.deadline_unix_ms || Number.MAX_SAFE_INTEGER;
    return ad - bd || a.opened_at_unix_ms - b.opened_at_unix_ms || a.id.localeCompare(b.id);
  });
}

/** Data-quality items ("cannot check") are a list of their own (D7). */
export function splitItems(items: readonly TodayItem[]): { main: TodayItem[]; dataQuality: TodayItem[] } {
  const ordered = orderItems(items);
  return {
    main: ordered.filter((i) => i.class !== 'data_quality'),
    dataQuality: ordered.filter((i) => i.class === 'data_quality'),
  };
}

function percent(v: number): string {
  return `${Math.round(v * 100)}%`;
}

/**
 * Today — the signed-in person's list of the problems and decisions waiting
 * for them (ADR-0168 D9; owner decision 2026-11-22: a simple page in this
 * console until the end-user app exists, ENG-1369).
 *
 * It is a thin reader of the Today queue API, so the later app can reuse the
 * same calls:
 *
 *  - monitor items addressed to you, each with its class, rank inputs,
 *    evidence, rule@version and monitor version, linked to its object; you
 *    close one with a closing reason;
 *  - approvals waiting for you, shown by reference and answered on the
 *    approval hub, with the exact preview the hub holds; an action's
 *    approval also shows what its proposer expects, the alternatives and the
 *    do-nothing forecast (ADR-0169 D9, ENG-2721), read from the actions
 *    plane, which lists only approvals whose approval fence admits you (A1);
 *  - "cannot check" items in their own list;
 *  - the precision of the monitors you own, noisiest first;
 *  - an action's decision records, where the kernel serves actions
 *    (ADR-0169 D9): looked up by key, or from an action's approval.
 *
 * The list is read, not streamed: it re-reads after every decision instead of
 * removing a row the kernel has not confirmed.
 */
export function TodayConsole() {
  const available = useCapability(TODAY_CAPABILITY);
  const actions = useCapability(ACTIONS_CAPABILITY);
  const [decisionKey, setDecisionKey] = useState('');
  // Every Today command is the person's own: open to every role.
  const gate = useCommandGate('work your Today items', { selfService: true });

  const items = useKernelQuery(['today-items'], () => ipc.listTodayItems(false), { enabled: available });
  const precision = useKernelQuery(['monitor-precision'], () => ipc.listMonitorPrecision(), { enabled: available });
  const toApprove = useKernelQuery(['actions-to-approve'], () => ipc.listActionsToApprove(), { enabled: available && actions });

  const [pending, setPending] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const run = useCallback(
    async (item: TodayItem, act: () => Promise<string | null>) => {
      setPending(item.id);
      setErrors((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      try {
        const refusal = await act();
        if (refusal) setErrors((prev) => ({ ...prev, [item.id]: refusal }));
        await Promise.all([items.refetch(), precision.refetch(), ...(actions ? [toApprove.refetch()] : [])]);
      } catch (e) {
        setErrors((prev) => ({ ...prev, [item.id]: errorMessage(e) }));
      } finally {
        setPending(null);
      }
    },
    [items, precision, toApprove, actions],
  );

  const close = (item: TodayItem, reason: CloseReason, note: string) =>
    run(item, async () => {
      await ipc.closeTodayItem(item.id, reason, note);
      return null;
    });

  const answer = (item: TodayItem, approve: boolean, reason: string) =>
    run(item, async () => {
      const r = await ipc.answerApproval({ id: item.ref_id, approve, standing: false, standing_ttl_seconds: 0, reason });
      return r.ok ? null : r.refusal || 'The approval hub refused the answer.';
    });

  const { main, dataQuality } = useMemo(() => splitItems(items.data ?? []), [items.data]);
  // The decision part of each action approval, by approval id; null when the
  // proposal stated none.
  const decisions = useMemo(
    () => new Map((toApprove.data ?? []).map((a) => [a.approval_id, a.decision] as const)),
    [toApprove.data],
  );
  const toApproveError = toApprove.error ? errorMessage(toApprove.error) : null;

  if (!available) {
    return (
      <ScrollArea className="h-full">
        <div className="p-4">
          <EmptyState
            title="This kernel has no Today queue"
            body="Today lists the monitor items and approvals waiting for you. It needs the premium monitor layer over Postgres; this kernel does not serve it, so the page is hidden rather than drawn empty."
          />
        </div>
      </ScrollArea>
    );
  }

  if (items.isLoading) {
    return <p className="p-4 text-[12.5px] text-[var(--fg-muted)]">Loading your Today…</p>;
  }

  if (items.error) {
    return (
      <div className="p-4">
        <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--elevation-1)]">
          <h2 className="type-section-title">Today</h2>
          <p role="alert" className="mt-1.5 text-[12.5px] leading-[1.55] text-[var(--status-err)]">
            {errorMessage(items.error)}
          </p>
          <p className="mt-1.5 text-[12.5px] leading-[1.55] text-[var(--fg-muted)]">
            The kernel serves Today but did not answer. This is an error, not an empty list.
          </p>
        </div>
      </div>
    );
  }

  const card = (item: TodayItem) => (
    <TodayItemCard
      key={item.id}
      item={item}
      blocked={gate}
      busy={pending === item.id}
      error={errors[item.id] ?? null}
      onClose={(reason, note) => void close(item, reason, note)}
      onAnswer={(approve, reason) => void answer(item, approve, reason)}
      onShowDecision={actions ? setDecisionKey : undefined}
      decision={actions && item.kind === 'approval' ? decisions.get(item.ref_id) : undefined}
      decisionError={actions && item.kind === 'approval' && item.object_id.startsWith('action/') ? toApproveError : null}
    />
  );

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 p-4 pb-10">
        <header>
          <h2 className="type-page-title">Today</h2>
          <p className="type-page-description mt-1">
            {main.length === 0
              ? 'Problems your monitors find and decisions waiting for you arrive here.'
              : `${main.length} item${main.length === 1 ? '' : 's'} waiting for you, most urgent class first.`}
          </p>
        </header>

        {main.length === 0 ? (
          <EmptyState title="Nothing waiting" body="No monitor has found a problem for you, and no approval is waiting for your answer." />
        ) : (
          <section aria-label="Waiting for you" className="flex flex-col gap-3">
            {main.map(card)}
          </section>
        )}

        {dataQuality.length > 0 && (
          <section aria-label="Cannot check" className="flex flex-col gap-3">
            <h3 className="type-section-title">Cannot check</h3>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              A monitor could not decide these: an input is missing, stale or closed to it. They clear once it can check again.
            </p>
            {dataQuality.map(card)}
          </section>
        )}

        <PrecisionTable rows={precision.data ?? []} error={precision.error ? errorMessage(precision.error) : null} />

        {actions && <DecisionRecords actionKey={decisionKey} onLookup={setDecisionKey} />}
      </div>
    </ScrollArea>
  );
}

interface TodayItemCardProps {
  item: TodayItem;
  /** Why commands are blocked (no connection, …); undefined = allowed. */
  blocked: string | undefined;
  busy: boolean;
  error: string | null;
  onClose: (reason: CloseReason, note: string) => void;
  onAnswer: (approve: boolean, reason: string) => void;
  /** Look up the decision records of the action an approval is for; absent where actions are not served. */
  onShowDecision?: (actionKey: string) => void;
  /**
   * The decision part of the action this approval is for: what the proposer
   * expects, the alternatives and the do-nothing forecast. null when the
   * proposal stated none; undefined when there is none to show (not an
   * action approval, or actions are not served).
   */
  decision?: DecisionPart | null;
  /** Why the decision part could not be read; null when it was. */
  decisionError?: string | null;
}

/** One item: the grounds on the card, and the one action it takes. */
export function TodayItemCard({ item, blocked, busy, error, onClose, onAnswer, onShowDecision, decision, decisionError }: TodayItemCardProps) {
  const isApproval = item.kind === 'approval';
  // An action's approval names the action as `action/<key>` (the hub object).
  const actionKey = isApproval && item.object_id.startsWith('action/') ? normalizeActionKey(item.object_id) : '';
  const reasonGate = useReasonGate();
  const [closeReason, setCloseReason] = useState<CloseReason | ''>('');
  const [note, setNote] = useState('');
  const disabled = busy || Boolean(blocked);

  return (
    <article
      aria-label={item.title}
      className="flex flex-col gap-2 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--elevation-1)]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={item.class === 'data_quality' ? 'warn' : isApproval ? 'outline' : 'neutral'}>
          {isApproval ? 'Approval' : CLASS_LABEL[item.class] ?? item.class}
        </Badge>
        {item.state === 'escalated' && <Badge variant="err">Escalated</Badge>}
        {item.state === 'cleared' && <Badge variant="live">Cleared</Badge>}
        <h3 className="text-[13.5px] font-medium text-[var(--fg-primary)]">{item.title}</h3>
      </div>

      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12px] text-[var(--fg-secondary)]">
        {item.object_id && !isApproval && (
          <>
            <dt>Object</dt>
            <dd>
              <Link to="/knowledge" search={{ tab: undefined, entity: item.object_id, receipt: undefined }} className="underline underline-offset-4 hover:text-[var(--fg-primary)]">
                {item.object_id}
              </Link>
            </dd>
          </>
        )}
        {actionKey && (
          <>
            <dt>Action</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span className="break-all font-mono text-[11.5px]">{actionKey}</span>
              {onShowDecision && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => onShowDecision(actionKey)}>
                    Decision record
                  </Button>
                  <Link
                    to="/today/action/$actionKey"
                    params={{ actionKey }}
                    className="text-[12px] underline underline-offset-4 hover:text-[var(--fg-primary)]"
                  >
                    Open the action
                  </Link>
                </>
              )}
            </dd>
          </>
        )}
        <dt>Deadline</dt>
        <dd>{formatUnixMs(item.rank.deadline_unix_ms)}</dd>
        <dt>Expected loss</dt>
        <dd>
          <LossText item={item} />
        </dd>
        {item.rule && (
          <>
            <dt>Rule</dt>
            <dd>
              {item.rule}
              {item.monitor_id && ` · monitor ${item.monitor_id} v${item.monitor_version}`}
            </dd>
          </>
        )}
        {item.evidence.length > 0 && (
          <>
            <dt>Evidence</dt>
            <dd className="break-all font-mono text-[11.5px]">{item.evidence.join(', ')}</dd>
          </>
        )}
        <dt>Opened</dt>
        <dd>{formatUnixMs(item.opened_at_unix_ms)}</dd>
        {item.incident_id && (
          <>
            <dt>Incident</dt>
            <dd>
              <Link
                to="/today/incident/$incidentId"
                params={{ incidentId: item.incident_id }}
                className="underline underline-offset-4 hover:text-[var(--fg-primary)]"
              >
                Open the incident
              </Link>
            </dd>
          </>
        )}
      </dl>

      {item.cannot_check && item.reasons.length > 0 && (
        <ul aria-label="Why it cannot be checked" className="list-disc pl-5 text-[12px] text-[var(--status-warn)]">
          {item.reasons.map((r, i) => (
            <li key={i}>
              {r.kind}
              {r.input && ` (${r.input})`}
              {r.detail && `: ${r.detail}`}
            </li>
          ))}
        </ul>
      )}

      {isApproval && decision !== undefined && <ProposerExpects decision={decision} />}
      {isApproval && decisionError && (
        <p role="alert" className="text-[12px] text-[var(--status-err)]">
          Could not read what the proposer expects: {decisionError}
        </p>
      )}

      {isApproval ? (
        <div className="flex flex-col gap-2">
          <ReasonField gate={reasonGate} id={`reason-${item.id}`} disabled={disabled} />
          <div className="flex gap-2">
            <Button size="sm" disabled={disabled || !reasonGate.satisfied} onClick={() => onAnswer(true, reasonGate.reason.trim())}>
              Approve
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={disabled || !reasonGate.satisfied}
              onClick={() => onAnswer(false, reasonGate.reason.trim())}
            >
              Decline
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[11.5px] text-[var(--fg-secondary)]">
            Closing reason
            <select
              aria-label="Closing reason"
              value={closeReason}
              disabled={disabled}
              onChange={(e) => setCloseReason(e.target.value as CloseReason | '')}
              className="rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]"
            >
              <option value="">Choose…</option>
              {CLOSE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1 text-[11.5px] text-[var(--fg-secondary)]">
            Note (optional)
            <input
              aria-label="Note"
              value={note}
              disabled={disabled}
              onChange={(e) => setNote(e.target.value)}
              className="rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]"
            />
          </label>
          <Button size="sm" disabled={disabled || !closeReason} onClick={() => closeReason && onClose(closeReason, note.trim())}>
            Close item
          </Button>
        </div>
      )}

      {blocked && <p className="text-[11.5px] text-[var(--fg-muted)]">{blocked}</p>}
      {error && (
        <p role="alert" className="text-[12px] text-[var(--status-err)]">
          {error}
        </p>
      )}
    </article>
  );
}

/**
 * What the proposer expects of an action, read before approving (ADR-0169
 * D9): the expected outcome and its check date, the alternatives weighed and
 * the do-nothing forecast. The decision record freezes these at approval.
 */
export function ProposerExpects({ decision: d }: { decision: DecisionPart | null }) {
  if (!d) {
    return (
      <section aria-label="What the proposer expects" className="text-[12px] text-[var(--status-warn)]">
        The proposer stated no expected outcome, alternatives or do-nothing forecast.
      </section>
    );
  }
  return (
    <section aria-label="What the proposer expects" className="flex flex-col gap-1 rounded-md bg-[var(--bg-canvas)] p-2.5">
      <h4 className="text-[12.5px] font-medium text-[var(--fg-primary)]">What the proposer expects</h4>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12px] text-[var(--fg-secondary)]">
        <dt>Expected</dt>
        <dd>{expectationText(d.expected)}</dd>
        <dt>Checked at</dt>
        <dd>{d.expected.check_at_unix_ms ? formatUnixMs(d.expected.check_at_unix_ms) : 'Not stated'}</dd>
        <dt>Alternatives</dt>
        <dd>
          {d.options.length === 0 ? (
            'None besides doing nothing'
          ) : (
            <ul aria-label="Alternatives considered" className="list-disc pl-5">
              {d.options.map((o) => (
                <li key={o.id}>
                  {o.summary || o.id}
                  {o.ref && o.ref !== o.summary && <span className="text-[var(--fg-muted)]"> ({o.ref})</span>}
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Do nothing</dt>
        <dd>
          {d.do_nothing_forecast ? (
            `Forecast citation ${d.do_nothing_forecast}, frozen at approval`
          ) : (
            <span className="text-[var(--status-warn)]">No do-nothing forecast stated</span>
          )}
        </dd>
      </dl>
    </section>
  );
}

/**
 * The item's expected loss and what it rests on (ADR-0168 D7, ADR-0164 D5;
 * ENG-2718): the estimate with the method run it cites, or why the monitor's
 * loss method gave none. A loss withheld from you shows as not estimated.
 */
export function LossText({ item }: { item: TodayItem }) {
  const l = item.rank.loss;
  if (l) {
    return (
      <>
        {`${l.value} (${l.low}–${l.high}, ${l.method})`}
        {item.loss_citation && <span className="text-[var(--fg-muted)]"> · rests on run {item.loss_citation}</span>}
      </>
    );
  }
  if (item.loss_cause) {
    return (
      <span className="text-[var(--status-warn)]">
        Not estimated: {item.loss_cause}
        {item.loss_citation && <span className="text-[var(--fg-muted)]"> (run {item.loss_citation})</span>}
      </span>
    );
  }
  return <>Not estimated</>;
}

/** The monitors you own, noisiest first: what tuning starts from. */
function PrecisionTable({ rows, error }: { rows: readonly MonitorPrecision[]; error: string | null }) {
  if (error) {
    return (
      <p role="alert" className="text-[12px] text-[var(--status-err)]">
        Monitor precision: {error}
      </p>
    );
  }
  if (rows.length === 0) return null;
  return (
    <section aria-label="Your monitors" className="flex flex-col gap-2">
      <h3 className="type-section-title">Your monitors</h3>
      <p className="text-[12.5px] text-[var(--fg-muted)]">
        From the items people closed: precision is the share closed as fixed, false alarms the share closed as a false alarm.
      </p>
      <table className="w-full text-left text-[12px] text-[var(--fg-secondary)]">
        <thead>
          <tr>
            <th className="py-1 font-medium">Monitor</th>
            <th className="py-1 font-medium">Closed</th>
            <th className="py-1 font-medium">Precision</th>
            <th className="py-1 font-medium">False alarms</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.monitor_id}>
              <td className="py-1">
                {p.monitor_id} v{p.latest_version}
              </td>
              <td className="py-1">{p.closed}</td>
              <td className="py-1">{p.has_data ? percent(p.precision) : '—'}</td>
              <td className="py-1">{p.has_data ? percent(p.false_alarm_rate) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
