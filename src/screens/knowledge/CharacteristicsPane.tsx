// Characteristics (ADR-0161 D3): the specification versions the kernel judges
// stored values against. An operator lists them and records a new version;
// the object page then flags out-of-spec values with the version that judged
// them.
//
// Nothing here judges or validates a limit: the kernel refuses an invalid
// characteristic (InvalidArgument) and the refusal is shown as it came. A
// changed spec of an existing characteristic (same kind, property, name,
// level, selectors) is recorded as its next version; the earlier one is kept.
//
// Recording is an operator mutation like any other (ENG-2440): it carries a
// command id minted in the core and a mandatory reason, which the kernel
// audits with the operator's name before the version is recorded.

import { useState } from 'react';
import { ipc } from '@/ipc';
import type { Characteristic, CharacteristicSelector } from '@/ipc/types';
import { Button, ErrorState } from '@/design-system/components';
import { ReasonField, useReasonGate } from '@/design-system/components/cambrian/reason-field';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { useCommandGate } from '@/lib/useCommandGate';

/** ADR-0161 D3's levels, most specific first (domain.DefaultSpecificityOrder). */
export const CHARACTERISTIC_LEVELS = [
  'approved_deviation',
  'customer_requirement',
  'work_order',
  'lot_serial',
  'part_revision',
  'default',
] as const;

function limits(c: Characteristic): string {
  const parts: string[] = [];
  if (c.lsl) parts.push(`LSL ${c.lsl}`);
  if (c.target) parts.push(`target ${c.target}`);
  if (c.usl) parts.push(`USL ${c.usl}`);
  return parts.join(' · ') || 'no limits';
}

function selectorText(s: CharacteristicSelector): string {
  return s.via === 'link' ? `linked ${s.name} → ${s.value}` : `${s.name} = ${s.value}`;
}

function shortTime(iso: string): string {
  return iso ? iso.replace('T', ' ').replace(/(\.\d+)?(Z|[+-]\d\d:\d\d)$/, '') : '';
}

export function CharacteristicsPane() {
  const [kind, setKind] = useState('');
  const [property, setProperty] = useState('');
  const list = useKernelQuery(['knowledge', 'characteristics', kind, property], () =>
    ipc.listCharacteristics(kind.trim(), property.trim()),
  );

  return (
    <div className="mx-auto flex w-full max-w-[980px] flex-col gap-7 px-[var(--page-gutter)] py-6">
      <section aria-label="Characteristics" className="flex flex-col gap-3">
        <h3 className="type-section-title text-[var(--fg-primary)]">Characteristics</h3>
        <p className="text-[12px] text-[var(--fg-muted)]">
          Specification versions stored values are judged against. An out-of-spec value is kept as the source said it
          and flagged on its object page with the version that judged it.
        </p>
        <div className="flex flex-wrap items-end gap-3 text-[12.5px]">
          <Field id="characteristics-filter-kind" label="Filter by kind" value={kind} onChange={setKind} placeholder="any kind" />
          <Field
            id="characteristics-filter-property"
            label="Filter by property"
            value={property}
            onChange={setProperty}
            placeholder="any property"
          />
        </div>
        {list.isError ? (
          <ErrorState
            reason={`Characteristics could not be read: ${list.error?.message ?? 'the substrate lane did not answer'}.`}
            whatToDo="A read failure, not an empty list. Nothing is shown rather than a partial answer."
          />
        ) : !list.data ? null : list.data.length === 0 ? (
          <p className="text-[12.5px] text-[var(--fg-muted)]">
            No characteristics{kind || property ? ' match this filter' : ' recorded yet'}: no value is judged.
          </p>
        ) : (
          <table className="w-full text-left text-[12.5px]" aria-label="Characteristic versions">
            <thead className="text-[11.5px] text-[var(--fg-muted)]">
              <tr>
                <th className="py-1 pr-3 font-normal">Characteristic</th>
                <th className="py-1 pr-3 font-normal">Applies to</th>
                <th className="py-1 pr-3 font-normal">Level · when</th>
                <th className="py-1 pr-3 font-normal">Limits</th>
                <th className="py-1 font-normal">Recorded</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={`${c.id}-${c.version}`} className="align-top">
                  <td className="py-1 pr-3">
                    <span className="text-[var(--fg-primary)]">{c.name}</span>{' '}
                    <span className="text-[var(--fg-muted)]">v{c.version}</span>
                  </td>
                  <td className="py-1 pr-3 font-mono text-[var(--fg-secondary)]">
                    {c.kind}.{c.property}
                    {c.selectors.length > 0 && (
                      <div className="font-sans text-[11.5px] text-[var(--fg-muted)]">
                        {c.selectors.map(selectorText).join('; ')}
                      </div>
                    )}
                  </td>
                  <td className="py-1 pr-3 text-[var(--fg-muted)]">
                    {c.level}
                    {(c.valid_from || c.valid_to) && (
                      <div className="text-[11.5px]">
                        {shortTime(c.valid_from) || '…'} – {shortTime(c.valid_to) || '…'}
                      </div>
                    )}
                  </td>
                  <td className="py-1 pr-3 font-mono">{limits(c)}</td>
                  <td className="py-1 text-[var(--fg-muted)]">
                    {c.recorded_by}
                    <div className="text-[11.5px]">{shortTime(c.recorded_at)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <RecordForm onRecorded={() => void list.refetch()} />
    </div>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  placeholder,
  wide,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  wide?: boolean;
}) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1 text-[12px] text-[var(--fg-muted)]">
      {label}
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 font-mono text-[12.5px] text-[var(--input-fg)] ${wide ? 'w-72' : 'w-40'}`}
      />
    </label>
  );
}

const EMPTY: Characteristic = {
  id: '',
  version: 0,
  namespace: '',
  kind: '',
  property: '',
  name: '',
  level: 'default',
  selectors: [],
  target: '',
  lsl: '',
  usl: '',
  type: '',
  valid_from: '',
  valid_to: '',
  recorded_at: '',
  recorded_by: '',
};

/** Local "YYYY-MM-DDTHH:mm" from a datetime-local input → RFC-3339 UTC, '' = unset. */
function toRfc3339(local: string): string {
  if (!local) return '';
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export function RecordForm({ onRecorded }: { onRecorded: () => void }) {
  const [c, setC] = useState<Characteristic>(EMPTY);
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [selector, setSelector] = useState<CharacteristicSelector>({ via: 'property', name: '', value: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<Characteristic | null>(null);
  const blocked = useCommandGate('record a characteristic');
  const gate = useReasonGate();
  const set = (patch: Partial<Characteristic>) => setC((prev) => ({ ...prev, ...patch }));

  const missing =
    !c.kind.trim() || !c.property.trim() || !c.name.trim()
      ? 'Name the kind, the property and the characteristic.'
      : !c.lsl.trim() && !c.usl.trim() && !c.target.trim()
        ? 'Give at least one limit or a target.'
        : !gate.satisfied
          ? 'A reason is required.'
          : undefined;
  const disabledReason = blocked ?? missing;

  const record = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await ipc.recordCharacteristic(
        {
          ...c,
          selectors: selector.name.trim() ? [selector] : [],
          valid_from: toRfc3339(validFrom),
          valid_to: toRfc3339(validTo),
        },
        gate.reason,
      );
      setRecorded(out);
      gate.reset();
      onRecorded();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Record a characteristic" className="flex flex-col gap-2.5">
      <h3 className="type-section-title text-[var(--fg-primary)]">Record a characteristic</h3>
      <p className="text-[12px] text-[var(--fg-muted)]">
        Limits are exact decimals in the property's stored unit. Recording a changed spec of an existing characteristic
        adds its next version; the earlier version and every evaluation it made are kept. The kernel records your name
        and your reason in the audit log.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field id="characteristic-kind" label="Kind" value={c.kind} onChange={(v) => set({ kind: v })} placeholder="part" />
        <Field
          id="characteristic-property"
          label="Property"
          value={c.property}
          onChange={(v) => set({ property: v })}
          placeholder="diameter"
        />
        <Field
          id="characteristic-name"
          label="Name"
          value={c.name}
          onChange={(v) => set({ name: v })}
          placeholder="part.diameter rev C"
          wide
        />
        <label htmlFor="characteristic-level" className="flex flex-col gap-1 text-[12px] text-[var(--fg-muted)]">
          Level
          <select
            id="characteristic-level"
            value={c.level}
            onChange={(e) => set({ level: e.target.value })}
            className="rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]"
          >
            {CHARACTERISTIC_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field id="characteristic-lsl" label="LSL" value={c.lsl} onChange={(v) => set({ lsl: v })} placeholder="24.95" />
        <Field
          id="characteristic-target"
          label="Target"
          value={c.target}
          onChange={(v) => set({ target: v })}
          placeholder="25.00"
        />
        <Field id="characteristic-usl" label="USL" value={c.usl} onChange={(v) => set({ usl: v })} placeholder="25.05" />
        <label htmlFor="characteristic-valid-from" className="flex flex-col gap-1 text-[12px] text-[var(--fg-muted)]">
          Valid from
          <input
            id="characteristic-valid-from"
            type="datetime-local"
            value={validFrom}
            onChange={(e) => setValidFrom(e.target.value)}
            className="rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]"
          />
        </label>
        <label htmlFor="characteristic-valid-to" className="flex flex-col gap-1 text-[12px] text-[var(--fg-muted)]">
          Valid to
          <input
            id="characteristic-valid-to"
            type="datetime-local"
            value={validTo}
            onChange={(e) => setValidTo(e.target.value)}
            className="rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor="characteristic-selector-via" className="flex flex-col gap-1 text-[12px] text-[var(--fg-muted)]">
          Applies when
          <select
            id="characteristic-selector-via"
            value={selector.via}
            onChange={(e) => setSelector({ ...selector, via: e.target.value })}
            className="rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]"
          >
            <option value="property">a property has a value</option>
            <option value="link">a confirmed link exists</option>
          </select>
        </label>
        <Field
          id="characteristic-selector-name"
          label={selector.via === 'link' ? 'Link name' : 'Property name'}
          value={selector.name}
          onChange={(v) => setSelector({ ...selector, name: v })}
          placeholder={selector.via === 'link' ? 'produced_in' : 'revision'}
        />
        <Field
          id="characteristic-selector-value"
          label={selector.via === 'link' ? 'Linked entity' : 'Property value'}
          value={selector.value}
          onChange={(v) => setSelector({ ...selector, value: v })}
          placeholder={selector.via === 'link' ? 'work_order/WO-9' : 'C'}
        />
      </div>
      <ReasonField
        gate={gate}
        id="characteristic-reason"
        label="Why record this characteristic"
        note="A reason is required — it lands in the audit log next to your name before the version is recorded."
        disabled={busy}
      />
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || disabledReason !== undefined} onClick={() => void record()}>
          Record
        </Button>
        {disabledReason && <span className="text-[12px] text-[var(--fg-muted)]">{disabledReason}</span>}
      </div>
      {recorded && (
        <p role="status" className="text-[12.5px] text-[var(--fg-secondary)]">
          Recorded {recorded.name} v{recorded.version}.
        </p>
      )}
      {error && (
        <ErrorState
          reason={`The characteristic was not recorded: ${error}.`}
          whatToDo="Nothing changed. Read the kernel's reason, fix the characteristic and record it again."
        />
      )}
    </section>
  );
}
