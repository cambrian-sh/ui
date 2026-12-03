import { Button } from '@/design-system/components/ui/button';
import { ReasonField, useReasonGate } from '@/design-system/components/cambrian/reason-field';
import { ErrorState } from '@/design-system/components';
import { ipc } from '@/ipc';
import type { OntologyChangeLine, OntologyDraftFinding, OntologyDraftSpec, OntologyDraftView } from '@/ipc/types';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { formatUnixMs } from '@/lib/useCommandGate';

/** The capability the substrate plugin advertises; the draft read lives on its plane. */
export const ONTOLOGY_DRAFT_CAPABILITY = 'substrate-query';

const COPY = {
  dialog: 'Ontology change draft',
  heading: 'Read the full draft before you decide',
  close: 'Close',
  loading: 'Reading the draft…',
  loadFailed: 'The draft could not be read.',
  loadFailedWhat: 'Nothing was decided. Close this and try again; the approval stays in the Inbox.',
  proposer: 'Drafted by',
  namespace: 'Namespace',
  reason: 'Why',
  drafted: 'Drafted',
  base: 'Classified against version',
  current: 'Declarations now at version',
  moved: 'The declarations moved since this was drafted.',
  classification: 'Classification as drafted',
  specs: 'Every spec, current vs drafted',
  newName: 'new — nothing is declared under this name yet',
  currentLabel: 'Declared now',
  draftedLabel: 'As drafted',
  dryRun: 'Dry run against the current declarations',
  dryRunClean: 'Approving now would apply it as drafted.',
  dryRunNone: 'No dry run: the draft is no longer pending.',
  raw: 'Show the whole change as JSON',
  checks: 'Checks run when it was drafted',
  checksWhat: 'Evidence for your decision. A check never blocks the draft.',
  notChecked: 'Not checked',
  checkRaw: "Show the check's record as JSON",
  probe: 'join probe',
  joinedTo: 'joined to',
  on: 'on',
  side: 'Table',
  rowsRead: 'Rows read',
  matched: 'Matched',
  unmatched: 'Unmatched',
  nullKeys: 'Null keys',
  fanOut: 'Fan-out',
  noKeyMatched: 'no key matched',
  cardinality: 'Cardinality',
  nothingMatched: 'nothing (no rows matched)',
  capped: (n: number) => `Counts cover only the first ${n} rows of a side that had more.`,
  state: 'State',
  approve: 'Approve and apply',
  reject: 'Reject',
};

function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

function ChangeList({ lines, label }: { lines: OntologyChangeLine[]; label: string }) {
  if (lines.length === 0) return <p className="text-[12.5px] text-[var(--fg-secondary)]">No differences.</p>;
  return (
    <ul aria-label={label} className="flex flex-col gap-1">
      {lines.map((c) => (
        <li key={`${c.class}:${c.subject}`} className="flex flex-wrap gap-2 text-[12.5px]">
          <span className="font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)]">{c.class}</span>
          <span className="font-mono text-[var(--fg-primary)]">{c.subject}</span>
          {c.detail && <span className="text-[var(--fg-secondary)]">{c.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

function SpecDiff({ spec }: { spec: OntologyDraftSpec }) {
  const title = `${spec.type} ${spec.name}`;
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h3 className="font-mono text-[12.5px] text-[var(--fg-primary)]">
        {title}
        {!spec.current_json && <span className="ml-2 text-[var(--fg-muted)]">({COPY.newName})</span>}
      </h3>
      <div className="grid gap-2 md:grid-cols-2">
        {spec.current_json && (
          <figure className="m-0 flex flex-col gap-1">
            <figcaption className="text-[11px] text-[var(--fg-muted)]">{COPY.currentLabel}</figcaption>
            <pre
              aria-label={`${title}: ${COPY.currentLabel}`}
              className="overflow-x-auto rounded-md bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap break-all text-[var(--fg-secondary)]"
            >
              {pretty(spec.current_json)}
            </pre>
          </figure>
        )}
        <figure className="m-0 flex flex-col gap-1">
          <figcaption className="text-[11px] text-[var(--fg-muted)]">{COPY.draftedLabel}</figcaption>
          <pre
            aria-label={`${title}: ${COPY.draftedLabel}`}
            className="overflow-x-auto rounded-md bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap break-all text-[var(--fg-primary)]"
          >
            {pretty(spec.new_json)}
          </pre>
        </figure>
      </div>
    </section>
  );
}

/** A join probe's record, as the source join check stores it. */
export interface JoinProbeDetail {
  from_table: string;
  to_table: string;
  on: { from: string; to: string }[];
  row_cap: number;
  from_capped: boolean;
  to_capped: boolean;
  from_rows: number;
  from_matched: number;
  from_unmatched: number;
  from_null_keys: number;
  to_rows: number;
  to_matched: number;
  to_unmatched: number;
  to_null_keys: number;
  matched_keys: number;
  fan_out_keys: number;
  fan_out_share: number;
  max_to_per_key: number;
  /** '' when nothing matched. */
  observed_cardinality: string;
  declared_cardinality: string;
}

const PROBE_COUNTS = [
  'from_rows',
  'from_matched',
  'from_unmatched',
  'from_null_keys',
  'to_rows',
  'to_matched',
  'to_unmatched',
  'to_null_keys',
] as const;

/**
 * The record read as a join probe when it has a probe's shape (both sides'
 * counts); anything else stays raw JSON behind the disclosure. Chosen by
 * shape, not by the check's name, so no check is special-cased here.
 */
export function joinProbeOf(detailJson: string): JoinProbeDetail | null {
  if (!detailJson) return null;
  let v: unknown;
  try {
    v = JSON.parse(detailJson);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!PROBE_COUNTS.every((k) => typeof r[k] === 'number')) return null;
  const num = (k: string) => (typeof r[k] === 'number' ? (r[k] as number) : 0);
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  const on = Array.isArray(r.on)
    ? (r.on as unknown[]).flatMap((k) =>
        typeof k === 'object' && k !== null
          ? [{ from: String((k as Record<string, unknown>).from ?? ''), to: String((k as Record<string, unknown>).to ?? '') }]
          : [],
      )
    : [];
  return {
    from_table: str('from_table'),
    to_table: str('to_table'),
    on,
    row_cap: num('row_cap'),
    from_capped: r.from_capped === true,
    to_capped: r.to_capped === true,
    from_rows: num('from_rows'),
    from_matched: num('from_matched'),
    from_unmatched: num('from_unmatched'),
    from_null_keys: num('from_null_keys'),
    to_rows: num('to_rows'),
    to_matched: num('to_matched'),
    to_unmatched: num('to_unmatched'),
    to_null_keys: num('to_null_keys'),
    matched_keys: num('matched_keys'),
    fan_out_keys: num('fan_out_keys'),
    fan_out_share: num('fan_out_share'),
    max_to_per_key: num('max_to_per_key'),
    observed_cardinality: str('observed_cardinality'),
    // The check records "many" for an undeclared cardinality; keep that default.
    declared_cardinality: str('declared_cardinality') || 'many',
  };
}

function JoinProbeFacts({ p, label }: { p: JoinProbeDetail; label: string }) {
  const sides = [
    { side: 'from', name: p.from_table || 'from', rows: p.from_rows, matched: p.from_matched, unmatched: p.from_unmatched, nulls: p.from_null_keys },
    { side: 'to', name: p.to_table || 'to', rows: p.to_rows, matched: p.to_matched, unmatched: p.to_unmatched, nulls: p.to_null_keys },
  ];
  const observed = p.observed_cardinality || COPY.nothingMatched;
  // Declared one but the data fans out: the declaration would be wrong. The
  // other way round (declared many, observed one) is still a valid many.
  const mismatch = p.declared_cardinality === 'one' && p.observed_cardinality === 'many';
  const fanOut =
    p.matched_keys === 0
      ? COPY.noKeyMatched
      : `${Math.round(100 * p.fan_out_share)}% of ${p.matched_keys} matched keys meet several rows (${p.fan_out_keys}; up to ${p.max_to_per_key} per key)`;
  const num = 'px-2 py-1 text-right font-mono';
  const head = 'px-2 py-1 text-right font-normal';
  return (
    <div className="flex flex-col gap-1.5">
      {p.on.length > 0 && (
        <p className="font-mono text-[12px] text-[var(--fg-secondary)]">
          {p.from_table} {COPY.joinedTo} {p.to_table} {COPY.on} {p.on.map((k) => `${k.from} = ${k.to}`).join(', ')}
        </p>
      )}
      <table aria-label={`${label}: ${COPY.probe}`} className="w-full border-collapse text-[12px]">
        <thead className="text-[var(--fg-muted)]">
          <tr>
            <th scope="col" className="px-2 py-1 text-left font-normal">
              {COPY.side}
            </th>
            <th scope="col" className={head}>
              {COPY.rowsRead}
            </th>
            <th scope="col" className={head}>
              {COPY.matched}
            </th>
            <th scope="col" className={head}>
              {COPY.unmatched}
            </th>
            <th scope="col" className={head}>
              {COPY.nullKeys}
            </th>
          </tr>
        </thead>
        <tbody className="text-[var(--fg-primary)]">
          {sides.map((s) => (
            <tr key={s.side}>
              <th scope="row" className="px-2 py-1 text-left font-mono font-normal">
                {s.name}
              </th>
              <td className={num}>{s.rows}</td>
              <td className={num}>{s.matched}</td>
              <td className={num}>{s.unmatched}</td>
              <td className={num}>{s.nulls}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="flex flex-col text-[12px]">
        <div className="flex items-baseline justify-between gap-3 py-0.5">
          <dt className="text-[var(--fg-secondary)]">{COPY.fanOut}</dt>
          <dd className="text-right font-mono text-[var(--fg-primary)]">{fanOut}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 py-0.5">
          <dt className="text-[var(--fg-secondary)]">{COPY.cardinality}</dt>
          <dd className={`text-right font-mono ${mismatch ? 'text-[var(--status-warn)]' : 'text-[var(--fg-primary)]'}`}>
            {`observed ${observed}, declared ${p.declared_cardinality}`}
          </dd>
        </div>
      </dl>
      {(p.from_capped || p.to_capped) && (
        <p className="text-[11.5px] text-[var(--fg-muted)]">{COPY.capped(p.row_cap)}</p>
      )}
    </div>
  );
}

function FindingItem({ f }: { f: OntologyDraftFinding }) {
  const label = f.subject || f.check;
  const probe = f.refusal ? null : joinProbeOf(f.detail_json);
  return (
    <li aria-label={label} className="flex flex-col gap-1.5 rounded-md bg-[var(--bg-surface)] p-2.5">
      <h3 className="flex flex-wrap items-baseline gap-2 text-[12.5px]">
        <span className="font-mono text-[var(--fg-primary)]">{label}</span>
        {f.check && <span className="font-mono text-[11px] text-[var(--fg-muted)]">{f.check}</span>}
      </h3>
      {f.refusal ? (
        <p className="text-[12.5px] text-[var(--status-warn)]">{`${COPY.notChecked}: ${f.refusal}`}</p>
      ) : (
        f.summary && <p className="text-[12.5px] text-[var(--fg-primary)]">{f.summary}</p>
      )}
      {probe && <JoinProbeFacts p={probe} label={label} />}
      {f.detail_json && (
        <details className="text-[12px] text-[var(--fg-muted)]">
          <summary className="cursor-pointer select-none">{COPY.checkRaw}</summary>
          <pre className="mt-2 overflow-x-auto rounded-md bg-[var(--bg-canvas)] p-2.5 font-mono text-[10.5px] leading-[1.5] whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
            {pretty(f.detail_json)}
          </pre>
        </details>
      )}
    </li>
  );
}

function FindingList({ findings }: { findings: OntologyDraftFinding[] }) {
  if (findings.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5" aria-label={COPY.checks}>
      <h2 className="text-[13px] text-[var(--fg-primary)]">{COPY.checks}</h2>
      <p className="text-[12px] text-[var(--fg-secondary)]">{COPY.checksWhat}</p>
      <ul className="flex flex-col gap-2">
        {findings.map((f, i) => (
          <FindingItem key={`${f.check}:${f.subject}:${i}`} f={f} />
        ))}
      </ul>
    </section>
  );
}

function DraftBody({ d }: { d: OntologyDraftView }) {
  const moved = d.current_version !== d.base_version;
  const facts: { label: string; value: string }[] = [
    { label: COPY.proposer, value: d.proposer },
    { label: COPY.namespace, value: d.namespace },
    { label: COPY.reason, value: d.reason || '—' },
    { label: COPY.drafted, value: formatUnixMs(d.created_at_unix_ms) },
    { label: COPY.base, value: `v${d.base_version}` },
    { label: COPY.current, value: `v${d.current_version}` },
    { label: COPY.state, value: d.detail ? `${d.state} — ${d.detail}` : d.state },
  ];
  return (
    <>
      <dl className="flex flex-col rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3">
        {facts.map((f) => (
          <div key={f.label} className="flex items-baseline justify-between gap-3 py-1">
            <dt className="text-[12.5px] text-[var(--fg-secondary)]">{f.label}</dt>
            <dd className="text-right font-mono text-[12.5px] text-[var(--fg-primary)]">{f.value}</dd>
          </div>
        ))}
      </dl>
      {moved && (
        <p role="note" className="text-[12.5px] text-[var(--status-warn)]">
          {COPY.moved}
        </p>
      )}

      <section className="flex flex-col gap-1.5">
        <h2 className="text-[13px] text-[var(--fg-primary)]">
          {COPY.classification}: <span className="font-mono">{d.class}</span>
        </h2>
        <ChangeList lines={d.changes} label={COPY.classification} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[13px] text-[var(--fg-primary)]">{COPY.specs}</h2>
        {d.specs.map((s) => (
          <SpecDiff key={`${s.type}:${s.name}`} spec={s} />
        ))}
      </section>

      <section className="flex flex-col gap-1.5" aria-label={COPY.dryRun}>
        <h2 className="text-[13px] text-[var(--fg-primary)]">{COPY.dryRun}</h2>
        {!d.dry_run_ran ? (
          <p className="text-[12.5px] text-[var(--fg-secondary)]">{COPY.dryRunNone}</p>
        ) : d.dry_run_refusal ? (
          <p role="alert" className="text-[12.5px] text-[var(--status-err)]">
            {d.dry_run_refusal}
          </p>
        ) : (
          <>
            <p className="text-[12.5px] text-[var(--fg-secondary)]">
              {COPY.dryRunClean} <span className="font-mono">{d.dry_run_class}</span>
            </p>
            <ChangeList lines={d.dry_run_changes} label={COPY.dryRun} />
          </>
        )}
      </section>

      <FindingList findings={d.findings ?? []} />

      <details className="text-[12px] text-[var(--fg-muted)]">
        <summary className="cursor-pointer select-none">{COPY.raw}</summary>
        <pre className="mt-2 overflow-x-auto rounded-md bg-[var(--bg-surface)] p-2.5 font-mono text-[10.5px] leading-[1.5] whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
          {pretty(d.change_json)}
        </pre>
      </details>
    </>
  );
}

export interface OntologyDraftPanelProps {
  /** The approval's object: the draft id. */
  draftId: string;
  /** The approval id, for the reason field and the decision. */
  interventionId: string;
  onApprove: (reason: string) => void;
  onReject: (reason: string) => void;
  onClose: () => void;
  disabledReason?: string;
  busy?: boolean;
}

/**
 * The approver's full view of an agent-drafted ontology change (ADR-0149 D2;
 * T-20261113-approvers-of-an-ontology-change-see-only-a-200), in the
 * FullScreenApproval pattern: the whole draft first, then the decision. The
 * Inbox row carries only the kernel's ≤200-character preview; this reads the
 * draft by the approval's object over the substrate plane (Operator-only on
 * the kernel). Opened only when the handshake advertises the substrate plane
 * and the person is an Operator (InboxConsole decides).
 */
export function OntologyDraftPanel({
  draftId,
  interventionId,
  onApprove,
  onReject,
  onClose,
  disabledReason,
  busy,
}: OntologyDraftPanelProps) {
  const gate = useReasonGate();
  // A refusal (NotFound, PermissionDenied) is an answer, not a blip: no retry.
  const draft = useKernelQuery(['ontology-draft', draftId], () => ipc.getOntologyDraft(draftId), { retry: false });
  const blocked = Boolean(disabledReason) || draft.data?.state !== 'pending';
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[var(--bg-canvas)]"
      role="dialog"
      aria-modal="true"
      aria-label={COPY.dialog}
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <span className="type-status text-[var(--fg-secondary)]">{COPY.heading}</span>
        <button
          type="button"
          onClick={onClose}
          className="text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
        >
          {COPY.close}
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col gap-5 px-4 pb-6">
        {draft.isLoading && <p className="text-[13px] text-[var(--fg-secondary)]">{COPY.loading}</p>}
        {draft.error && (
          <ErrorState reason={`${COPY.loadFailed} ${draft.error.message}`} whatToDo={COPY.loadFailedWhat} />
        )}
        {draft.data && <DraftBody d={draft.data} />}

        {draft.data && (
          <>
            <ReasonField
              gate={gate}
              id={`ontology-draft-reason-${interventionId}`}
              label="Reason"
              disabled={blocked || busy}
            />
            <div className="flex flex-wrap gap-3">
              <Button
                onClick={() => onApprove(gate.reason.trim())}
                disabled={!gate.satisfied || blocked || busy}
                title={disabledReason}
              >
                {COPY.approve}
              </Button>
              <Button
                variant="secondary"
                onClick={() => onReject(gate.reason.trim())}
                disabled={!gate.satisfied || blocked || busy}
                title={disabledReason}
              >
                {COPY.reject}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
