import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Badge, Button } from '@/design-system/components';
import { ipc } from '@/ipc';
import type { DecisionRecord, ExpectedOutcome, ForecastResult } from '@/ipc/types-actions';
import { errorMessage } from '@/lib/errorMessage';
import { formatUnixMs } from '@/lib/useCommandGate';
import { useKernelQuery } from '@/lib/useKernelQuery';

/** The capability that decides whether action views exist (ADR-0088). */
export const ACTIONS_CAPABILITY = 'proposed-actions';

/**
 * The action key in what a person pastes or what a Today approval names: the
 * hub's object reference is `action/<key>`, the key itself `action:<hex>`.
 */
export function normalizeActionKey(raw: string): string {
  const s = raw.trim();
  return s.startsWith('action/') ? s.slice('action/'.length) : s;
}

/** The path of an action's page (ENG-2729): under Today, open to members. */
export function actionPath(actionKey: string): string {
  return `/today/action/${encodeURIComponent(normalizeActionKey(actionKey))}`;
}

/** The forecast's point and interval, from its result named "forecast". */
export function forecastPoint(results: readonly ForecastResult[]): { value: number; result: ForecastResult } | null {
  const r = results.find((x) => x.name === 'forecast');
  if (!r) return null;
  const v = Number(r.value_json);
  return Number.isFinite(v) ? { value: v, result: r } : null;
}

/** An expected outcome in words; "Not stated" when the proposer left it out. */
export function expectationText(x: ExpectedOutcome): string {
  const parts: string[] = [];
  if (x.statement) parts.push(x.statement);
  if (x.value !== null) parts.push(`${x.measure || 'value'} ${x.value}${x.unit ? ` ${x.unit}` : ''}`);
  if (x.better) parts.push(`${x.better} is better`);
  return parts.length ? parts.join(' · ') : 'Not stated';
}

/**
 * Why an action was chosen (ADR-0169 D9): its decision records, read as the
 * signed-in person through each record's approval fence (A1). A person who
 * may not see what was approved gets the same empty answer as for an action
 * without a record, so the view says both in one sentence.
 */
export function DecisionRecords({ actionKey, onLookup }: { actionKey: string; onLookup: (key: string) => void }) {
  const [input, setInput] = useState(actionKey);
  useEffect(() => setInput(actionKey), [actionKey]);

  const records = useKernelQuery(['decision-records', actionKey], () => ipc.listDecisionRecords(actionKey), {
    enabled: actionKey !== '',
  });

  const submit = () => {
    const key = normalizeActionKey(input);
    if (key) onLookup(key);
  };

  return (
    <section aria-label="Decision records" className="flex flex-col gap-2">
      <h3 className="type-section-title">Decision records</h3>
      <p className="text-[12.5px] text-[var(--fg-muted)]">
        Why an approved action was chosen: the options weighed, the outcome expected and when it is checked, and what doing nothing was forecast to bring.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          aria-label="Action key"
          placeholder="action:…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="flex-1 rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 font-mono text-[12px] text-[var(--input-fg)]"
        />
        <Button size="sm" type="submit" disabled={normalizeActionKey(input) === ''}>
          Show
        </Button>
      </form>

      {actionKey !== '' && records.isLoading && <p className="text-[12px] text-[var(--fg-muted)]">Reading the decision records…</p>}
      {records.error && (
        <p role="alert" className="text-[12px] text-[var(--status-err)]">
          {errorMessage(records.error)}
        </p>
      )}
      {records.data && records.data.length === 0 && (
        <p className="text-[12.5px] text-[var(--fg-muted)]">
          No decision record you may read for {actionKey}. An action has one only once it is approved, and you see it only if you may see what was approved.
        </p>
      )}
      {actionKey !== '' && (
        <Link
          to="/today/action/$actionKey"
          params={{ actionKey }}
          className="text-[12px] underline underline-offset-4 hover:text-[var(--fg-primary)]"
        >
          Open the page of {actionKey}
        </Link>
      )}
      {records.data?.map((r) => <DecisionRecordCard key={r.id} record={r} />)}
    </section>
  );
}

/** One decision record, every part on the card; unstated parts said as such. */
export function DecisionRecordCard({ record: r }: { record: DecisionRecord }) {
  const point = r.forecast ? forecastPoint(r.forecast.results) : null;
  const readFrom = r.expected.entity ? `${r.expected.entity}.${r.expected.property || r.expected.measure}` : '';
  return (
    <article
      aria-label={`Decision ${r.id}`}
      className="flex flex-col gap-2 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--elevation-1)]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{r.action_type}</Badge>
        {r.learning_excluded && <Badge variant="warn">Not used for learning</Badge>}
        <h4 className="text-[13px] font-medium text-[var(--fg-primary)]">
          Decided by {r.decided_by} · {formatUnixMs(r.decided_at_unix_ms)}
        </h4>
      </div>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12px] text-[var(--fg-secondary)]">
        <dt>Authority</dt>
        <dd className="font-mono text-[11.5px]">{r.approval_id ? `approval ${r.approval_id}` : `standing ${r.standing_id}`}</dd>
        <dt>Objective</dt>
        <dd>{r.objective || 'Not stated'}</dd>
        <dt>Options</dt>
        <dd>
          <ul aria-label="Options considered" className="list-disc pl-5">
            {r.options.map((o) => (
              <li key={o.id}>
                {o.id === r.choice ? <strong>Chosen: </strong> : null}
                {o.summary || o.id}
                {o.ref && o.ref !== o.summary && <span className="text-[var(--fg-muted)]"> ({o.ref})</span>}
              </li>
            ))}
          </ul>
        </dd>
        <dt>Expected</dt>
        <dd>{expectationText(r.expected)}</dd>
        <dt>Checked at</dt>
        <dd>
          {formatUnixMs(r.expected.check_at_unix_ms)}
          {readFrom && <span className="text-[var(--fg-muted)]"> · read from {readFrom}</span>}
        </dd>
        <dt>Do nothing</dt>
        <dd>
          {r.forecast ? (
            <>
              {point
                ? `Forecast ${point.value}${point.result.has_estimate ? ` (${point.result.lower}–${point.result.upper}, ${Math.round(point.result.coverage * 100)}% ${point.result.interval})` : ''}`
                : 'Forecast without a point result'}
              <span className="text-[var(--fg-muted)]">
                {' '}
                · {r.forecast.method}, citation {r.forecast.citation_id}
              </span>
            </>
          ) : (
            <span className="text-[var(--status-warn)]">No forecast: {r.no_forecast || 'none stated'}</span>
          )}
        </dd>
        {r.evidence.length > 0 && (
          <>
            <dt>Evidence</dt>
            <dd className="break-all font-mono text-[11.5px]">{r.evidence.join(', ')}</dd>
          </>
        )}
      </dl>
      {r.missing.length > 0 && <p className="text-[12px] text-[var(--status-warn)]">Not stated by the proposer: {r.missing.join(', ')}.</p>}
    </article>
  );
}
