import { Link } from '@tanstack/react-router';
import { Badge, EmptyState, ScrollArea } from '@/design-system/components';
import { ipc } from '@/ipc';
import { errorMessage } from '@/lib/errorMessage';
import { formatUnixMs, useCapability } from '@/lib/useCommandGate';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { ACTIONS_CAPABILITY, DecisionRecordCard, normalizeActionKey } from './DecisionRecords';
import { ProposerExpects } from './TodayConsole';

/**
 * One action's page (ADR-0169 D9, A1; ENG-2729): the action, where it stands,
 * its approval, what its proposer expected, and its decision records.
 *
 * Everything here is read as the signed-in person. The kernel returns the
 * action only to an Operator or to a person the approval fence lets see its
 * payload, and each decision record through the same fence; a hidden action
 * answers like an unknown one, so the page says both in one sentence.
 */
export function ActionPage({ actionKey: raw }: { actionKey: string }) {
  const available = useCapability(ACTIONS_CAPABILITY);
  const actionKey = normalizeActionKey(raw);
  const action = useKernelQuery(['action', actionKey], () => ipc.getAction(actionKey), { enabled: available && actionKey !== '' });
  const records = useKernelQuery(['decision-records', actionKey], () => ipc.listDecisionRecords(actionKey), {
    enabled: available && actionKey !== '' && Boolean(action.data),
  });

  if (!available) {
    return (
      <div className="p-4">
        <EmptyState
          title="This kernel serves no actions"
          body="An action's page needs the premium action executor; this kernel does not advertise it, so there is nothing to show."
        />
      </div>
    );
  }

  const a = action.data;
  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 p-4 pb-10">
        <header>
          <Link to="/today" className="text-[12px] text-[var(--fg-muted)] underline underline-offset-4">
            Back to Today
          </Link>
          <h2 className="type-page-title mt-1 break-all">Action {actionKey}</h2>
        </header>

        {action.isLoading && <p className="text-[12.5px] text-[var(--fg-muted)]">Reading the action…</p>}
        {action.error && (
          <p role="alert" className="text-[12.5px] text-[var(--status-err)]">
            {/NotFound|not found/i.test(errorMessage(action.error))
              ? `No action ${actionKey} you may read. It does not exist, or its payload holds data you may not see.`
              : errorMessage(action.error)}
          </p>
        )}

        {a && (
          <article
            aria-label="The action"
            className="flex flex-col gap-2 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--elevation-1)]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{a.action_type}</Badge>
              <Badge variant={a.state === 'failed' || a.state === 'ambiguous' ? 'err' : 'neutral'}>{a.state}</Badge>
              {a.risk_level && <Badge variant={a.risk_level === 'high' ? 'warn' : 'outline'}>Risk {a.risk_level}</Badge>}
            </div>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12px] text-[var(--fg-secondary)]">
              <dt>About</dt>
              <dd className="break-all">{a.subject || 'Not stated'}</dd>
              <dt>Target</dt>
              <dd className="break-all">
                {a.target_system} {a.target_record || a.target_kind}
                {a.target_version && <span className="text-[var(--fg-muted)]"> · version {a.target_version}</span>}
              </dd>
              <dt>Change</dt>
              <dd className="break-all font-mono text-[11.5px]">
                {a.operation && `${a.operation} `}
                {a.payload_json}
              </dd>
              <dt>Cost</dt>
              <dd>{a.currency ? `${a.cost} ${a.currency}` : 'Not stated'}</dd>
              <dt>Proposed by</dt>
              <dd>
                {a.proposed_by}
                {a.beneficiary && a.beneficiary !== a.proposed_by && <span className="text-[var(--fg-muted)]"> for {a.beneficiary}</span>}
              </dd>
              <dt>Authority</dt>
              <dd className="font-mono text-[11.5px]">
                {a.approval_id ? `approval ${a.approval_id}` : a.standing_id ? `standing ${a.standing_id}` : 'none yet'}
                {a.second_channel_id && ` · second-channel check ${a.second_channel_id}`}
              </dd>
              {a.claim && (
                <>
                  <dt>Duplicates</dt>
                  <dd>{a.claim}</dd>
                </>
              )}
              {a.detail && (
                <>
                  <dt>Detail</dt>
                  <dd>{a.detail}</dd>
                </>
              )}
              {a.risk_reasons.length > 0 && (
                <>
                  <dt>Risk reasons</dt>
                  <dd>{a.risk_reasons.join('; ')}</dd>
                </>
              )}
              {a.evidence.length > 0 && (
                <>
                  <dt>Evidence</dt>
                  <dd className="break-all font-mono text-[11.5px]">{a.evidence.join(', ')}</dd>
                </>
              )}
              <dt>Proposed</dt>
              <dd>{formatUnixMs(a.created_at_unix_ms)}</dd>
              <dt>Last change</dt>
              <dd>{formatUnixMs(a.updated_at_unix_ms)}</dd>
            </dl>
            <ProposerExpects decision={a.decision} />
          </article>
        )}

        {a && (
          <section aria-label="Decision records" className="flex flex-col gap-2">
            <h3 className="type-section-title">Decision records</h3>
            {records.isLoading && <p className="text-[12px] text-[var(--fg-muted)]">Reading the decision records…</p>}
            {records.error && (
              <p role="alert" className="text-[12px] text-[var(--status-err)]">
                {errorMessage(records.error)}
              </p>
            )}
            {records.data && records.data.length === 0 && (
              <p className="text-[12.5px] text-[var(--fg-muted)]">
                No decision record yet. An action has one once it is approved.
              </p>
            )}
            {records.data?.map((r) => <DecisionRecordCard key={r.id} record={r} />)}
          </section>
        )}
      </div>
    </ScrollArea>
  );
}
