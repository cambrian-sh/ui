import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Badge, Button, EmptyState, ScrollArea } from '@/design-system/components';
import { ReasonField, useReasonGate } from '@/design-system/components/cambrian/reason-field';
import { ipc } from '@/ipc';
import type { GroupingEvidence, IncidentMember } from '@/ipc/types-today';
import { errorMessage } from '@/lib/errorMessage';
import { formatUnixMs, useCapability, useCommandGate } from '@/lib/useCommandGate';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { TODAY_CAPABILITY } from './TodayConsole';

const BASIS_LABEL: Record<string, string> = {
  shared_object: 'the same object',
  linked_object: 'a linked object',
  relationship: 'a confirmed relationship',
};

/** A gap in seconds as minutes, hours or days. */
export function formatGap(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) return `${Math.round((seconds / 3600) * 10) / 10} h`;
  return `${Math.round((seconds / 86_400) * 10) / 10} days`;
}

/** What an item was grouped on, in one plain sentence. */
export function evidenceText(e: GroupingEvidence): string {
  const parts = [`Grouped on ${BASIS_LABEL[e.basis] ?? e.basis}`];
  if (e.with_item_id) parts.push(`with ${e.with_item_id}`);
  if (e.objects.length > 0) parts.push(`(${e.objects.join(', ')})`);
  if (e.link_relation || e.link_id) parts.push(`through link ${e.link_relation || ''}${e.link_id ? ` ${e.link_id}` : ''}`.trim());
  if (e.relationship) parts.push(`through relationship ${e.relationship}${e.relationship_revision ? ` (set revision ${e.relationship_revision})` : ''}`);
  parts.push(`${formatGap(e.gap_seconds)} apart`);
  return parts.join(' ');
}

/**
 * One incident's page (ADR-0168 D6; ENG-2749): the member items the person
 * may see, what each was grouped on, and taking an item out with a reason.
 *
 * Read as the signed-in person. The kernel lists only the members they may
 * see and counts the rest as hidden; an incident with no visible member reads
 * as not found. The person an item is addressed to, or an Operator, may take
 * it out; the kernel refuses anyone else, and the page shows that refusal.
 * An item taken out never rejoins this incident. The layout stays plain: the
 * owner decides the product UI.
 */
export function IncidentPage({ incidentId }: { incidentId: string }) {
  const available = useCapability(TODAY_CAPABILITY);
  const gate = useCommandGate('take an item out of an incident', { selfService: true });
  const incident = useKernelQuery(['incident', incidentId], () => ipc.getIncident(incidentId), {
    enabled: available && incidentId !== '',
    // An unknown or fully hidden incident answers NotFound: asking again
    // will not change that.
    retry: (n, e) => n < 2 && !/NotFound|not found/i.test(errorMessage(e)),
  });

  if (!available) {
    return (
      <div className="p-4">
        <EmptyState
          title="This kernel has no Today queue"
          body="Incidents group Today items; this kernel does not serve the Today queue, so there is nothing to show."
        />
      </div>
    );
  }

  const inc = incident.data;
  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 p-4 pb-10">
        <header>
          <Link to="/today" className="text-[12px] text-[var(--fg-muted)] underline underline-offset-4">
            Back to Today
          </Link>
          <h2 className="type-page-title mt-1 break-all">Incident {incidentId}</h2>
          {inc && (
            <p className="type-page-description mt-1">
              Group {inc.group}, opened {formatUnixMs(inc.opened_at_unix_ms)}. Items of several monitors grouped as one problem by
              their declared group.
            </p>
          )}
        </header>

        {incident.isLoading && <p className="text-[12.5px] text-[var(--fg-muted)]">Reading the incident…</p>}
        {incident.error && (
          <p role="alert" className="text-[12.5px] text-[var(--status-err)]">
            {/NotFound|not found/i.test(errorMessage(incident.error))
              ? `No incident ${incidentId} you may see. It does not exist, or none of its items is yours to see.`
              : errorMessage(incident.error)}
          </p>
        )}

        {inc && (
          <section aria-label="Members" className="flex flex-col gap-3">
            {inc.members.map((m) => (
              <MemberCard
                key={m.item_id}
                incidentId={inc.incident_id}
                member={m}
                blocked={gate}
                onDone={() => void incident.refetch()}
              />
            ))}
            {inc.hidden > 0 && (
              <p className="text-[12.5px] text-[var(--fg-muted)]">
                {inc.hidden} more item{inc.hidden === 1 ? '' : 's'} in this incident you may not see.
              </p>
            )}
          </section>
        )}
      </div>
    </ScrollArea>
  );
}

function MemberCard({
  incidentId,
  member: m,
  blocked,
  onDone,
}: {
  incidentId: string;
  member: IncidentMember;
  blocked: string | undefined;
  onDone: () => void;
}) {
  const reason = useReasonGate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const disabled = busy || Boolean(blocked);
  const ungroup = async () => {
    setBusy(true);
    setError(null);
    try {
      await ipc.ungroupIncidentItem(incidentId, m.item_id, reason.reason.trim());
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <article
      aria-label={m.item_id}
      className="flex flex-col gap-2 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--elevation-1)]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">monitor {m.monitor_id}</Badge>
        {m.ungrouped && <Badge variant="neutral">Taken out</Badge>}
        <span className="break-all font-mono text-[11.5px]">{m.item_id}</span>
      </div>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12px] text-[var(--fg-secondary)]">
        <dt>Object</dt>
        <dd className="break-all">{m.object_id || 'Not shown to you'}</dd>
        <dt>Joined</dt>
        <dd>{formatUnixMs(m.joined_at_unix_ms)}</dd>
        <dt>Evidence</dt>
        <dd>{m.evidence ? evidenceText(m.evidence) : 'None recorded'}</dd>
        {m.evidence && m.evidence.versions.length > 0 && (
          <>
            <dt>Declarations</dt>
            <dd>{m.evidence.versions.join(' and ')}</dd>
          </>
        )}
        {m.ungrouped && (
          <>
            <dt>Taken out</dt>
            <dd>
              {formatUnixMs(m.ungrouped_at_unix_ms)} by {m.ungrouped_by}: {m.ungroup_reason}
            </dd>
          </>
        )}
      </dl>
      {!m.ungrouped && (
        <div className="flex flex-col gap-2">
          <ReasonField gate={reason} id={`ungroup-${m.item_id}`} disabled={disabled} />
          <div>
            <Button size="sm" variant="secondary" disabled={disabled || !reason.satisfied} onClick={() => void ungroup()}>
              Take out of the incident
            </Button>
          </div>
        </div>
      )}
      {blocked && <p className="text-[11.5px] text-[var(--fg-muted)]">{blocked}</p>}
      {error != null && (
        <p role="alert" className="text-[12px] text-[var(--status-err)]">
          {errorMessage(error)}
        </p>
      )}
    </article>
  );
}
