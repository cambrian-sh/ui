import { useEffect, useMemo, useReducer } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, ErrorState } from '@/design-system/components';
import { cn } from '@/design-system/lib/utils';
import { ipc } from '@/ipc';
import { useKernelQuery } from '@/lib/useKernelQuery';
import {
  buildTree,
  formatLimit,
  initialTreeView,
  treeReducer,
  type TreeNode,
} from '@/lib/hierarchy';
import type { OrgPerson, OrgUnit } from '@/ipc/types-hierarchy';
import { Notice, Section, SourceBadge } from './shared';

/**
 * ADR-0142 D14 (amendment 2026-11-25): people, units, groups and managers come
 * from the identity provider; this console only shows them.
 */
export const IDENTITY_PROVIDER_OWNED =
  'People, units, groups and managers come from your identity provider. Change them there; the next sync shows them here.';

/** The org tree (units → sub-units, heads, members) with read-only details. */
export function OrgTreePane() {
  const units = useKernelQuery(['org', 'units'], () => ipc.listOrgUnits());
  const people = useKernelQuery(['org', 'people'], () => ipc.listOrgPeople('', '', true));
  const [view, dispatch] = useReducer(treeReducer, initialTreeView);
  const tree = useMemo(() => buildTree(units.data ?? [], people.data ?? []), [units.data, people.data]);

  // Open the top level on first load.
  useEffect(() => {
    if (units.data && view.expanded.size === 0) {
      dispatch({ type: 'expandAll', unitIds: tree.roots.map((r) => r.unit.id) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units.data]);

  const error = units.error?.message ?? people.error?.message;
  const selectedUnit = view.selected?.kind === 'unit' ? units.data?.find((u) => u.id === view.selected!.id) : undefined;
  const selectedPerson = view.selected?.kind === 'person' ? people.data?.find((p) => p.principal_id === view.selected!.id) : undefined;

  const renderNode = (n: TreeNode): React.ReactNode => {
    const open = view.expanded.has(n.unit.id);
    const selected = view.selected?.kind === 'unit' && view.selected.id === n.unit.id;
    return (
      <li key={n.unit.id} role="treeitem" aria-expanded={open} aria-selected={selected} aria-level={n.depth + 1}>
        <div className={cn('flex items-center gap-1 rounded px-1 py-0.5', selected && 'bg-[var(--list-row-bg-hover)]')}>
          <button
            type="button"
            onClick={() => dispatch({ type: 'toggle', unitId: n.unit.id })}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${n.unit.name}`}
            className="rounded p-0.5 text-[var(--fg-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'select', selection: { kind: 'unit', id: n.unit.id } })}
            className="flex flex-1 items-center gap-2 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            <span className="font-medium">{n.unit.name}</span>
            <SourceBadge source={n.unit.source} editable={n.unit.editable} />
            <span className="text-[11px] text-[var(--fg-muted)]">
              {n.head ? `head ${n.head.display_name}` : 'no head'} · {n.members.length} member{n.members.length === 1 ? '' : 's'}
            </span>
          </button>
        </div>
        {open && (
          <ul role="group" className="ml-4 border-l border-[var(--border-subtle)] pl-2">
            {n.members.map((p) => (
              <PersonRow key={p.principal_id} p={p} selected={view.selected?.id === p.principal_id} onSelect={() => dispatch({ type: 'select', selection: { kind: 'person', id: p.principal_id } })} />
            ))}
            {n.children.map(renderNode)}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="grid gap-4 px-[26px] py-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'expandAll', unitIds: (units.data ?? []).map((u) => u.id) })}>
            Expand all
          </Button>
          <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'collapseAll' })}>
            Collapse all
          </Button>
        </div>
        {error && <ErrorState reason={error} whatToDo="The organisation could not be read. Check the connection." />}
        {units.isLoading || people.isLoading ? (
          <p className="text-[12px] text-[var(--fg-muted)]">Loading the organisation…</p>
        ) : (
          <ul role="tree" aria-label="Organisation units" className="flex flex-col gap-0.5">
            {tree.roots.map(renderNode)}
            {tree.unassigned.length > 0 && (
              <li role="treeitem" aria-expanded aria-level={1}>
                <div className="px-1 py-0.5 text-[12px] text-[var(--fg-muted)]">Not in a unit</div>
                <ul role="group" className="ml-4 border-l border-[var(--border-subtle)] pl-2">
                  {tree.unassigned.map((p) => (
                    <PersonRow key={p.principal_id} p={p} selected={view.selected?.id === p.principal_id} onSelect={() => dispatch({ type: 'select', selection: { kind: 'person', id: p.principal_id } })} />
                  ))}
                </ul>
              </li>
            )}
          </ul>
        )}
      </div>
      <aside aria-label="Details" className="flex flex-col gap-3">
        <Notice>{IDENTITY_PROVIDER_OWNED}</Notice>
        {selectedUnit && <UnitDetails unit={selectedUnit} units={units.data ?? []} people={people.data ?? []} />}
        {selectedPerson && <PersonDetails person={selectedPerson} units={units.data ?? []} people={people.data ?? []} />}
        {!view.selected && <p className="text-[12px] text-[var(--fg-muted)]">Select a unit or a person to see it.</p>}
      </aside>
    </div>
  );
}

function PersonRow({ p, selected, onSelect }: { p: OrgPerson; selected: boolean; onSelect: () => void }) {
  return (
    <li role="treeitem" aria-selected={selected}>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
          selected && 'bg-[var(--list-row-bg-hover)]',
          p.status !== 'active' && 'opacity-60',
        )}
      >
        <span>{p.display_name || p.principal_id}</span>
        {p.title && <span className="text-[11px] text-[var(--fg-muted)]">{p.title}</span>}
        <SourceBadge source={p.source} editable={p.editable} />
        {p.status !== 'active' && <span className="text-[10.5px] text-[var(--status-warn)]">{p.status}</span>}
      </button>
    </li>
  );
}

function UnitDetails({ unit, units, people }: { unit: OrgUnit; units: OrgUnit[]; people: OrgPerson[] }) {
  const parent = units.find((u) => u.id === unit.parent_id);
  const head = people.find((p) => p.principal_id === unit.head_id);
  return (
    <Section title={`Unit · ${unit.name}`}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-[var(--fg-muted)]">Parent unit</dt>
        <dd>{parent?.name ?? '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Head</dt>
        <dd>{head ? head.display_name || head.principal_id : '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Members</dt>
        <dd>{unit.member_count}</dd>
        <dt className="text-[var(--fg-muted)]">Source</dt>
        <dd>{unit.source}{unit.connection_id ? ` · ${unit.connection_id}` : ''}{unit.external_id ? ` · ${unit.external_id}` : ''}</dd>
      </dl>
    </Section>
  );
}

function PersonDetails({ person, units, people }: { person: OrgPerson; units: OrgUnit[]; people: OrgPerson[] }) {
  const unit = units.find((u) => u.id === person.unit_id);
  const manager = people.find((p) => p.principal_id === person.manager_id);
  return (
    <Section title={person.display_name || person.principal_id}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-[var(--fg-muted)]">Person</dt>
        <dd className="font-mono">user:{person.principal_id}</dd>
        <dt className="text-[var(--fg-muted)]">Status</dt>
        <dd>{person.status}</dd>
        <dt className="text-[var(--fg-muted)]">Title</dt>
        <dd>{person.title || '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Unit</dt>
        <dd>{unit?.name ?? '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Manager</dt>
        <dd>{manager ? manager.display_name || manager.principal_id : '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Source</dt>
        <dd>{person.source}{person.connection_id ? ` · ${person.connection_id}` : ''}</dd>
        <dt className="text-[var(--fg-muted)]">Roles</dt>
        <dd>{person.roles.join(', ') || '—'}{person.rule_roles.length > 0 && <span className="text-[var(--fg-muted)]"> (from rules: {person.rule_roles.join(', ')})</span>}</dd>
        <dt className="text-[var(--fg-muted)]">Groups</dt>
        <dd>{person.rule_groups.join(', ') || '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Directory groups</dt>
        <dd>{person.directory_groups.join(', ') || '—'}</dd>
        <dt className="text-[var(--fg-muted)]">Approval limits</dt>
        <dd>{person.approval_limits.length ? person.approval_limits.map((l) => <div key={`${l.class}/${l.measure}`}>{formatLimit(l)}</div>) : '—'}</dd>
      </dl>
    </Section>
  );
}
