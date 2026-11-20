import { useState } from 'react';
import { Button, Input, ReasonField, useReasonGate } from '@/design-system/components';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { useMutation } from '@/lib/useMutation';
import { queryClient } from '@/lib/queryClient';
import { ipc } from '@/ipc';
import type { StudioCoverage, StudioCoverageCorrection, StudioCoverageEntry } from '@/ipc/types';

/**
 * Source history coverage (ADR-0161 D7): for every (kind, property) the
 * mapping writes, how much of the property's past the source keeps, and the
 * connection date from which Cambrian observed it. The studio DRAFTS it (from
 * the connector and the mapping; a generic source drafts the honest "unknown")
 * and a PERSON confirms it — Arm is refused until they have. Until this pane an
 * operator saw Arm's refusal and could confirm only through a raw gRPC client
 * (T-20261120-console-has-no-screen-to-review-and-confirm-an).
 *
 * The kernel decides everything that matters: the vocabulary, who counts as a
 * person (an agent, daemon or machine principal is refused), and whether all of
 * it is confirmed. This pane renders the drafted values, lets the person
 * correct them, and sends one confirmation with a reason.
 */

/** The ADR-0161 D7 vocabulary, in the order a person reads it. */
export const COVERAGE_CHOICES = [
  { value: 'kept', label: 'kept — the source keeps every past value' },
  { value: 'kept (log-recorded changes)', label: 'kept (log-recorded changes) — past values from its change log' },
  { value: 'overwritten', label: 'overwritten — only the current value exists' },
  { value: 'partial_from', label: 'partial from a date — earlier values are gone' },
  { value: 'unknown', label: 'unknown' },
] as const;

const PARTIAL = 'partial_from';

/** "partial_from 2025-01-01" → { choice: 'partial_from', date: '2025-01-01' }. */
export function splitCoverage(value: string): { choice: string; date: string } {
  if (value.startsWith(`${PARTIAL} `)) return { choice: PARTIAL, date: value.slice(PARTIAL.length + 1).trim() };
  return { choice: value, date: '' };
}

/** The wire value of a choice; partial_from needs a YYYY-MM-DD date ('' when it has none). */
export function joinCoverage(choice: string, date: string): string {
  if (choice !== PARTIAL) return choice;
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${PARTIAL} ${date}` : '';
}

const keyOf = (e: { kind: string; property: string }) => `${e.kind}\u0000${e.property}`;
const label = (e: { kind: string; property: string }) => (e.kind === '' ? e.property : `${e.kind}.${e.property}`);

interface Edit {
  choice: string;
  date: string;
  knownGaps: string;
}

/**
 * The corrections a confirmation carries: only entries the person changed,
 * with connected_at '' (the kernel keeps the drafted date). An edit whose
 * coverage is incomplete (partial_from without a date) yields null, and the
 * confirm button stays disabled.
 */
export function coverageCorrections(
  entries: StudioCoverageEntry[],
  edits: Record<string, Edit>,
): StudioCoverageCorrection[] | null {
  const out: StudioCoverageCorrection[] = [];
  for (const e of entries) {
    const edit = edits[keyOf(e)];
    if (edit === undefined) continue;
    const coverage = joinCoverage(edit.choice, edit.date);
    if (coverage === '') return null;
    if (coverage === e.coverage && edit.knownGaps === e.known_gaps) continue;
    out.push({ kind: e.kind, property: e.property, coverage, connected_at: '', known_gaps: edit.knownGaps });
  }
  return out;
}

function day(rfc3339: string): string {
  return rfc3339 === '' ? '—' : rfc3339.slice(0, 10);
}

export function CoverageSection({
  ingressId,
  readOnly,
  onChanged,
}: {
  ingressId: string;
  readOnly: boolean;
  onChanged?: () => void;
}) {
  const queryKey = ['studio-coverage', ingressId];
  const coverage = useKernelQuery<StudioCoverage>(queryKey, () => ipc.studioListCoverage(ingressId), {
    staleTime: 0,
  });
  const confirm = useMutation(ipc.studioConfirmCoverage);
  const gate = useReasonGate();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [done, setDone] = useState('');

  const entries = coverage.data?.entries ?? [];
  const unconfirmed = entries.filter((e) => e.confirmed_by === '').length;
  const corrections = coverageCorrections(entries, edits);

  const editOf = (e: StudioCoverageEntry): Edit => {
    const current = edits[keyOf(e)];
    if (current !== undefined) return current;
    const { choice, date } = splitCoverage(e.coverage);
    return { choice, date, knownGaps: e.known_gaps };
  };
  const setEdit = (e: StudioCoverageEntry, patch: Partial<Edit>) =>
    setEdits((all) => ({ ...all, [keyOf(e)]: { ...editOf(e), ...patch } }));

  const submit = async () => {
    if (corrections === null) return;
    setDone('');
    const res = await confirm.mutate(ingressId, corrections, gate.reason);
    if (res === undefined) return;
    queryClient.setQueryData(queryKey, res);
    setEdits({});
    gate.reset();
    setDone(
      res.all_confirmed
        ? 'Coverage confirmed — Arm may proceed.'
        : 'Recorded, but some coverage is still unconfirmed.',
    );
    onChanged?.();
  };

  return (
    <section
      className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] p-4"
      aria-labelledby={`coverage-${ingressId}`}
    >
      <h3 id={`coverage-${ingressId}`} className="text-[13px] font-medium text-[var(--fg-primary)]">
        History coverage
      </h3>
      <p className="text-[12px] text-[var(--fg-muted)]">
        For each property this mapping writes: how much of its past the source keeps, and the date from which
        Cambrian observed it. Cambrian drafted these; a person confirms them before the ingress is armed — an
        agent cannot.
      </p>

      {coverage.error !== null && coverage.error !== undefined && (
        <p className="text-[12px] text-[var(--status-err)]">Could not read the coverage: {coverage.error.message}</p>
      )}

      {coverage.data !== undefined && entries.length === 0 && (
        <p className="text-[12px] text-[var(--fg-secondary)]" data-testid="coverage-empty">
          Nothing drafted yet. Coverage is drafted when the mapping is confirmed; a mapping that writes no properties
          needs none.
        </p>
      )}

      {entries.length > 0 && (
        <>
          <p
            role="status"
            data-testid="coverage-verdict"
            className={
              coverage.data?.all_confirmed
                ? 'text-[12px] text-[var(--status-live)]'
                : 'text-[12px] text-[var(--status-warn)]'
            }
          >
            {coverage.data?.all_confirmed
              ? 'All coverage is confirmed.'
              : `${unconfirmed} of ${entries.length} unconfirmed — Arm is refused until a person confirms.`}
          </p>
          <ul className="space-y-2">
            {entries.map((e) => {
              const edit = editOf(e);
              const id = `coverage-${ingressId}-${label(e)}`;
              return (
                <li
                  key={keyOf(e)}
                  data-testid="coverage-row"
                  className="space-y-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-2 text-[12px]"
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-mono text-[var(--fg-primary)]">{label(e)}</span>
                    {readOnly ? (
                      <span className="text-[var(--fg-secondary)]">{e.coverage}</span>
                    ) : (
                      <>
                        <label htmlFor={id} className="sr-only">
                          Coverage of {label(e)}
                        </label>
                        <select
                          id={id}
                          value={edit.choice}
                          onChange={(ev) => setEdit(e, { choice: ev.target.value })}
                          className="h-7 rounded-sm bg-[var(--bg-canvas)] px-1.5 text-[11.5px] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
                        >
                          {COVERAGE_CHOICES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        {edit.choice === PARTIAL && (
                          <Input
                            type="date"
                            value={edit.date}
                            onChange={(ev) => setEdit(e, { date: ev.target.value })}
                            aria-label={`Earliest kept date of ${label(e)}`}
                            className="h-7 w-[150px]"
                          />
                        )}
                      </>
                    )}
                    <span className="text-[var(--fg-muted)]">observed since {day(e.connected_at)}</span>
                  </div>
                  {readOnly ? (
                    e.known_gaps !== '' && <p className="text-[var(--fg-secondary)]">Known gaps: {e.known_gaps}</p>
                  ) : (
                    <Input
                      value={edit.knownGaps}
                      onChange={(ev) => setEdit(e, { knownGaps: ev.target.value })}
                      placeholder="known gaps (optional) — what this source's history does not show"
                      aria-label={`Known gaps of ${label(e)}`}
                      className="h-7"
                    />
                  )}
                  <p className="text-[var(--fg-muted)]">
                    drafted by {e.drafted_by || '—'}
                    {e.drafted_at !== '' && ` · ${day(e.drafted_at)}`}
                    {' · '}
                    {e.confirmed_by !== '' ? (
                      <span className="text-[var(--fg-secondary)]" data-testid="coverage-confirmed-by">
                        confirmed by {e.confirmed_by} · {day(e.confirmed_at)}
                      </span>
                    ) : (
                      <span className="text-[var(--status-warn)]">unconfirmed</span>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>

          {!readOnly && (
            <div className="space-y-2">
              <ReasonField
                gate={gate}
                id={`coverage-reason-${ingressId}`}
                note="Recorded in the operator audit beside your confirmation."
              />
              {corrections === null && (
                <p className="text-[12px] text-[var(--status-warn)]">
                  A partial coverage needs the date from which the source keeps values.
                </p>
              )}
              <Button
                size="sm"
                disabled={!gate.satisfied || corrections === null || confirm.isLoading}
                onClick={() => void submit()}
              >
                {corrections !== null && corrections.length > 0
                  ? `Confirm with ${corrections.length} correction${corrections.length === 1 ? '' : 's'}`
                  : 'Confirm coverage'}
              </Button>
            </div>
          )}
        </>
      )}

      {confirm.error !== null && <p className="text-[12px] text-[var(--status-err)]">{confirm.error}</p>}
      {done !== '' && <p className="text-[12px] text-[var(--fg-secondary)]">{done}</p>}
    </section>
  );
}
