import { useState } from 'react';
import { Badge, Button } from '@/design-system/components';
import { ReasonField, useReasonGate } from '@/design-system/components/cambrian/reason-field';
import { ipc } from '@/ipc';
import type { MetricPeriodCheck, MetricState, MetricVersion } from '@/ipc/types-setup';
import { errorMessage } from '@/lib/errorMessage';
import { useKernelQuery } from '@/lib/useKernelQuery';

const input =
  'rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]';
const muted = 'text-[12.5px] leading-[1.55] text-[var(--fg-muted)]';

/** What each go-live state means, in plain words. */
export const METRIC_STATE_TEXT: Record<MetricState, string> = {
  not_checked: 'Not checked against the source report yet',
  mismatched: 'A period does not match the source report',
  waiting_for_finance: 'Waiting for finance to accept a mismatched period',
  ready: 'Every checked period matches or is accepted; ready to ask for go-live',
  waiting_for_go_live: 'Waiting for the owner role to approve go-live',
  live: 'Live',
  no_reconciliation: 'Declares no source report, so it cannot go live',
};

/** How each state is shown: live, waiting on a person, wrong, or inert. */
const STATE_BADGE: Record<MetricState, 'live' | 'warn' | 'err' | 'neutral' | 'outline'> = {
  live: 'live',
  ready: 'outline',
  not_checked: 'neutral',
  no_reconciliation: 'neutral',
  mismatched: 'err',
  waiting_for_finance: 'warn',
  waiting_for_go_live: 'warn',
};

/** The period starts the field lists, or null when one is not a date. */
export function periodStartsOf(text: string): string[] | null {
  const list = text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0 || list.some((s) => !/^\d{4}-\d{2}-\d{2}$/.test(s))) return null;
  return list;
}

function day(ms: number): string {
  return ms ? new Date(ms).toISOString().slice(0, 10) : '';
}

/**
 * The Metrics go-live procedure (ADR-0179 D6, D7; ADR-0172 D8; ENG-2907): every
 * installed metric version with where it stands on the go-live gate. A person
 * checks periods against the source system's own report (an uploaded figure
 * when the connector does not read it), asks finance to accept a mismatched
 * period and asks the metric's owner role for go-live. Approvals are answered
 * in the inbox.
 */
export function MetricsProcedure({ blocked }: { blocked?: string }) {
  const versions = useKernelQuery(['setup-metric-versions'], () => ipc.listMetricVersions());
  if (versions.error) return <Failure error={versions.error} />;
  const list = versions.data ?? [];
  if (list.length === 0) return <p className={muted}>No package has installed a metric yet.</p>;
  return (
    <>
      {list.map((v) => (
        <MetricRow key={v.ref} version={v} blocked={blocked} onDone={() => void versions.refetch()} />
      ))}
    </>
  );
}

function Failure({ error }: { error: unknown }) {
  return (
    <p role="alert" className="text-[12.5px] leading-[1.55] text-[var(--status-err)]">
      {errorMessage(error)}
    </p>
  );
}

function MetricRow({ version: v, blocked, onDone }: { version: MetricVersion; blocked?: string; onDone: () => void }) {
  const rec = v.reconciliation;
  const [starts, setStarts] = useState('');
  const [figure, setFigure] = useState('');
  const [evidence, setEvidence] = useState('');
  const [expiry, setExpiry] = useState('72');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState('');
  const disabled = busy || Boolean(blocked);
  const uploads = rec != null && !rec.connector_reads_report;
  const periods = periodStartsOf(starts);
  const hours = Number(expiry);
  const canCheck =
    rec != null && v.state !== 'live' && periods !== null && (!uploads || (periods.length === 1 && figure.trim() !== '' && evidence.trim() !== ''));

  const run = async (what: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      setSent(await what());
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const check = () =>
    run(async () => {
      if (!periods) return '';
      const up = uploads ? [{ period_start: periods[0], value: figure.trim(), evidence: evidence.trim() }] : [];
      const r = await ipc.checkMetricPeriods(v.metric_id, v.version, periods, up);
      const bad = r.checks.filter((c) => !c.matched).length;
      return bad === 0 ? `${r.checks.length} period(s) checked; all match.` : `${r.checks.length} period(s) checked; ${bad} do not match.`;
    });
  const goLive = () =>
    run(async () => {
      const r = await ipc.requestMetricGoLive(v.metric_id, v.version, v.checks.map((c) => c.check_id), hours);
      return `Go-live sent for approval (${r.approval_id}) to the holders of ${v.owner_role}.`;
    });

  return (
    <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2" aria-label={v.ref}>
      <p className="flex items-center gap-2 text-[12.5px]">
        <span className="font-medium">{v.label || v.name}</span>
        <span className={muted}>{v.ref}</span>
        <Badge variant={STATE_BADGE[v.state] ?? 'outline'}>{v.state.split('_').join(' ')}</Badge>
      </p>
      <p className={muted}>{METRIC_STATE_TEXT[v.state] ?? v.state}</p>
      {v.description && <p className={muted}>{v.description}</p>}
      <p className={muted}>
        Go-live is approved by whoever holds the role {v.owner_role}. Installed by {v.package}.
      </p>
      {rec && (
        <p className={muted}>
          Checked per {rec.grain} against {rec.report || 'an uploaded report'}
          {rec.connector ? ` (${rec.connector})` : ''}
          {rec.tolerance_abs ? `, within ${rec.tolerance_abs}` : ''}
          {rec.tolerance_rel ? ` or ${rec.tolerance_rel * 100}%` : ''}
          {uploads ? '. This deployment does not read that report, so you upload its figure.' : '.'}
        </p>
      )}
      {v.checks.length > 0 && (
        <ul className="flex flex-col gap-1">
          {v.checks.map((c) => (
            <CheckLine key={c.check_id} check={c} blocked={blocked} onDone={onDone} />
          ))}
        </ul>
      )}
      {rec && v.state !== 'live' && v.state !== 'waiting_for_go_live' && (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
            {uploads ? 'Period start (YYYY-MM-DD)' : 'Period starts (YYYY-MM-DD, comma-separated)'}
            <input className={input} value={starts} disabled={disabled} onChange={(e) => setStarts(e.target.value)} />
          </label>
          {uploads && (
            <>
              <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
                Figure in the source report
                <input className={input} value={figure} disabled={disabled} onChange={(e) => setFigure(e.target.value)} />
              </label>
              <label className="col-span-2 flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
                Where the figure comes from
                <input className={input} value={evidence} disabled={disabled} onChange={(e) => setEvidence(e.target.value)} />
              </label>
            </>
          )}
          <div className="col-span-2">
            <Button size="sm" disabled={disabled || !canCheck} onClick={() => void check()}>
              Check against the source report
            </Button>
          </div>
        </div>
      )}
      {v.state === 'ready' && (
        <div className="flex items-end gap-2">
          <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
            Approval open for (hours)
            <input className={input} value={expiry} disabled={disabled} onChange={(e) => setExpiry(e.target.value)} />
          </label>
          <Button size="sm" disabled={disabled || !(hours > 0)} onClick={() => void goLive()}>
            Ask for go-live
          </Button>
        </div>
      )}
      {v.state === 'waiting_for_go_live' && v.pending_approval_id && (
        <p className={muted}>Approval {v.pending_approval_id} is waiting in the inbox.</p>
      )}
      {sent && <p className={muted}>{sent}</p>}
      {error != null && <Failure error={error} />}
    </div>
  );
}

function CheckLine({ check: c, blocked, onDone }: { check: MetricPeriodCheck; blocked?: string; onDone: () => void }) {
  const reason = useReasonGate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState('');
  const disabled = busy || Boolean(blocked);
  const askable = !c.matched && !c.accepted_by && !c.acceptance_pending;
  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await ipc.requestMetricAcceptance(c.check_id, reason.reason.trim(), 72);
      setSent(`Sent to finance for acceptance (${r.approval_id}).`);
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const verdict = c.matched
    ? 'matches'
    : c.accepted_by
      ? `accepted by ${c.accepted_by}: ${c.accepted_reason}`
      : c.acceptance_pending
        ? 'does not match; finance is deciding'
        : `does not match: ${c.reason}`;
  return (
    <li className="flex flex-col gap-1 text-[12.5px]">
      <span>
        {day(c.period_start_unix_ms)}: Cambrian {c.cambrian_value || 'none'}, source ({c.source_kind}) {c.source_value || 'none'}{' '}
        <span className={muted}>— {verdict}</span>
      </span>
      {askable && (
        <>
          <ReasonField gate={reason} id={`accept-${c.check_id}`} disabled={disabled} note="Finance reads this reason before accepting the period." />
          <div>
            <Button size="sm" disabled={disabled || !reason.satisfied} onClick={() => void ask()}>
              Ask finance to accept
            </Button>
          </div>
        </>
      )}
      {sent && <span className={muted}>{sent}</span>}
      {error != null && <Failure error={error} />}
    </li>
  );
}
