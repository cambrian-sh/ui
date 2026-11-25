import { useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Badge, Button, ScrollArea } from '@/design-system/components';
import { ReasonField, useReasonGate } from '@/design-system/components/cambrian/reason-field';
import { ipc } from '@/ipc';
import type { LinkPair } from '@/ipc/types';
import type {
  ChangeLogState,
  CostBacktest,
  KnowledgeAction,
  KnowledgeCandidate,
  KnowledgeDecision,
  KnowledgeValue,
  ResponseTime,
  RoleGrant,
  UnconfirmedCost,
} from '@/ipc/types-setup';
import { KNOWLEDGE_REVIEW_CAPABILITY, METRICS_SETUP_CAPABILITY, SOFT_COSTS_CAPABILITY } from '@/ipc/types-setup';
import { errorMessage } from '@/lib/errorMessage';
import { ORG_DIRECTORY_CAPABILITY } from '@/lib/hierarchy';
import { useCapability, useCommandGate } from '@/lib/useCommandGate';
import { useKernelQuery } from '@/lib/useKernelQuery';
import { CoverageSection } from '@/screens/ingress-studio/CoverageSection';
import { MetricsProcedure } from './MetricsProcedure';

/** The capabilities behind the procedures this checklist reads. */
export const INGRESS_STUDIO_CAPABILITY = 'ingress-studio';
export const LINKS_CAPABILITY = 'links';

/** Every capability a setup procedure needs; the rail shows Setup when any is advertised. */
export const SETUP_CAPABILITIES = [
  INGRESS_STUDIO_CAPABILITY,
  LINKS_CAPABILITY,
  KNOWLEDGE_REVIEW_CAPABILITY,
  SOFT_COSTS_CAPABILITY,
  ORG_DIRECTORY_CAPABILITY,
  METRICS_SETUP_CAPABILITY,
] as const;

const input =
  'rounded-md border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-[12.5px] text-[var(--input-fg)]';
const muted = 'text-[12.5px] leading-[1.55] text-[var(--fg-muted)]';

/**
 * Setup — one checklist of the setup procedures for a Cambrian team member
 * bringing a customer onto the platform (ADR-0172 D8; ENG-2753).
 *
 * Each procedure lists its open drafts with the confirm, fix and reject
 * actions where the kernel serves a call for them, and says plainly when it
 * does not. It is a thin reader of existing calls: mappings and history
 * coverage (Ingress Studio), identity links, change logs, domain knowledge
 * and soft costs, organisation roles and response times (ENG-2754), and
 * putting governed metrics live (ADR-0179 D7, ENG-2907). The
 * layout stays minimal on purpose: the owner decides the product UI.
 */
export function SetupConsole() {
  const studio = useCapability(INGRESS_STUDIO_CAPABILITY);
  const links = useCapability(LINKS_CAPABILITY);
  const knowledge = useCapability(KNOWLEDGE_REVIEW_CAPABILITY);
  const costs = useCapability(SOFT_COSTS_CAPABILITY);
  const org = useCapability(ORG_DIRECTORY_CAPABILITY);
  const metrics = useCapability(METRICS_SETUP_CAPABILITY);
  const gate = useCommandGate('confirm setup drafts');

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 p-4 pb-10">
        <header>
          <h2 className="type-page-title">Setup</h2>
          <p className="type-page-description mt-1">
            What is still drafted and waiting for a person, procedure by procedure. Cambrian drafts; a person confirms,
            fixes or rejects.
          </p>
        </header>
        <Procedure title="Field mappings" available={studio} missing="Ingress Studio">
          <MappingsProcedure />
        </Procedure>
        <Procedure title="History coverage" available={studio} missing="Ingress Studio">
          <CoverageProcedure blocked={gate} />
        </Procedure>
        <Procedure title="Change log" available={studio} missing="Ingress Studio">
          <ChangeLogProcedure blocked={gate} />
        </Procedure>
        <Procedure title="Identity links" available={links} missing="link review">
          <LinksProcedure blocked={gate} />
        </Procedure>
        <Procedure title="Domain knowledge" available={knowledge} missing="domain-knowledge review">
          <KnowledgeProcedure blocked={gate} />
        </Procedure>
        <Procedure title="Soft costs" available={costs} missing="soft-cost confirmation">
          <SoftCostsProcedure blocked={gate} />
        </Procedure>
        <Procedure title="Organisation roles and response times" available={org} missing="the organisation directory">
          <ResponseTimesProcedure blocked={gate} />
          <RoleGrantsProcedure blocked={gate} />
        </Procedure>
        <Procedure title="Metrics go-live" available={metrics} missing="governed metrics">
          <MetricsProcedure blocked={gate} />
        </Procedure>
      </div>
    </ScrollArea>
  );
}

function Procedure({
  title,
  available,
  missing,
  children,
}: {
  title: string;
  available: boolean;
  missing: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-3.5 shadow-[var(--elevation-1)]"
    >
      <div className="flex items-center gap-2">
        <h3 className="type-section-title">{title}</h3>
        {!available && <Badge variant="outline">Not available</Badge>}
      </div>
      {available ? (
        <div className="mt-2 flex flex-col gap-2">{children}</div>
      ) : (
        <p className={`mt-1.5 ${muted}`}>
          {missing
            ? `This kernel does not serve ${missing}, so this procedure cannot be done here.`
            : 'No call exists for this procedure yet.'}
        </p>
      )}
    </section>
  );
}

function Failure({ error }: { error: unknown }) {
  return (
    <p role="alert" className="text-[12.5px] leading-[1.55] text-[var(--status-err)]">
      {errorMessage(error)}
    </p>
  );
}

function Done({ text }: { text: string }) {
  return <p className={muted}>{text}</p>;
}

// ---- Field mappings ----

function MappingsProcedure() {
  const ingresses = useKernelQuery(['setup-ingresses'], () => ipc.studioListIngresses());
  if (ingresses.error) return <Failure error={ingresses.error} />;
  const list = ingresses.data ?? [];
  return (
    <>
      <p className={muted}>
        Cambrian drafts each source&apos;s mapping; a person reviews and confirms it in Ingress Studio.
      </p>
      {list.length === 0 ? (
        <Done text="No source is connected yet." />
      ) : (
        <ul className="flex flex-col gap-1">
          {list.map((i) => (
            <li key={i.ingress_id} className="flex items-center gap-2 text-[12.5px]">
              <span className="font-medium">{i.display_name || i.ingress_id}</span>
              <Badge variant="outline">{i.state}</Badge>
              <Link
                to="/ingress-studio"
                search={{ ingress: i.ingress_id, tab: undefined }}
                className="text-[var(--accent-bg)] underline-offset-4 hover:underline"
              >
                Review the mapping
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---- History coverage ----

function CoverageProcedure({ blocked }: { blocked?: string }) {
  const ingresses = useKernelQuery(['setup-ingresses'], () => ipc.studioListIngresses());
  if (ingresses.error) return <Failure error={ingresses.error} />;
  const list = ingresses.data ?? [];
  if (list.length === 0) return <Done text="No source is connected yet." />;
  return (
    <>
      {list.map((i) => (
        <details key={i.ingress_id}>
          <summary className="cursor-pointer text-[12.5px] font-medium">{i.display_name || i.ingress_id}</summary>
          <div className="mt-2">
            <CoverageSection ingressId={i.ingress_id} readOnly={Boolean(blocked)} />
          </div>
        </details>
      ))}
    </>
  );
}

// ---- Change log ----

function ChangeLogProcedure({ blocked }: { blocked?: string }) {
  const states = useKernelQuery(['setup-change-logs'], () => ipc.listChangeLogs());
  if (states.error) return <Failure error={states.error} />;
  const list = states.data ?? [];
  if (list.length === 0) return <Done text="No source is connected yet." />;
  return (
    <>
      {list.map((s) => (
        <ChangeLogRow key={s.ingress_id} state={s} blocked={blocked} onDone={() => void states.refetch()} />
      ))}
    </>
  );
}

function ChangeLogRow({ state, blocked, onDone }: { state: ChangeLogState; blocked?: string; onDone: () => void }) {
  const [json, setJson] = useState(state.change_log_json);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const reason = useReasonGate();
  const id = `changelog-${state.ingress_id}`;
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      await ipc.connectChangeLog(state.ingress_id, state.mapping_revision, json, reason.reason.trim());
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details>
      <summary className="cursor-pointer text-[12.5px]">
        <span className="font-medium">{state.display_name || state.ingress_id}</span>{' '}
        <Badge variant="outline">{state.declared ? 'connected' : 'not connected'}</Badge>
        {state.delivered && <span className={` ml-2 ${muted}`}>last delivered {state.delivered}</span>}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <label htmlFor={`${id}-json`} className="text-[11.5px] text-[var(--fg-secondary)]">
          Change log (JSON), saved as mapping revision {state.mapping_revision + 1}
        </label>
        <textarea
          id={`${id}-json`}
          className={`${input} min-h-[80px] font-mono`}
          value={json}
          disabled={busy || Boolean(blocked)}
          onChange={(e) => setJson(e.target.value)}
        />
        <ReasonField gate={reason} id={`${id}-reason`} disabled={busy || Boolean(blocked)} />
        <div>
          <Button size="sm" disabled={busy || Boolean(blocked) || !reason.satisfied || !json.trim()} onClick={() => void connect()}>
            {state.declared ? 'Change' : 'Connect'}
          </Button>
        </div>
        {blocked && <p className={muted}>{blocked}</p>}
        {error != null && <Failure error={error} />}
      </div>
    </details>
  );
}

// ---- Identity links ----

function LinksProcedure({ blocked }: { blocked?: string }) {
  const pairs = useKernelQuery(['setup-link-pairs'], () => ipc.listLinkPairs());
  if (pairs.error) return <Failure error={pairs.error} />;
  const list = pairs.data ?? [];
  if (list.length === 0) return <Done text="No drafted identity link is waiting." />;
  return (
    <>
      {list.map((p) => (
        <LinkPairRow
          key={`${p.pair.family}|${p.pair.from_ref}|${p.pair.relation}|${p.pair.to_ref}`}
          pair={p}
          blocked={blocked}
          onDone={() => void pairs.refetch()}
        />
      ))}
    </>
  );
}

function LinkPairRow({ pair, blocked, onDone }: { pair: LinkPair; blocked?: string; onDone: () => void }) {
  const reason = useReasonGate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const id = `pair-${pair.pair.from_ref}-${pair.pair.to_ref}`;
  const act = async (confirm: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (confirm) await ipc.confirmLinkPair(pair.pair, reason.reason.trim());
      else await ipc.rejectLinkPair(pair.pair, reason.reason.trim());
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || Boolean(blocked);
  return (
    <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2">
      <p className="text-[12.5px]">
        <span className="font-medium">{pair.pair.from_ref}</span> {pair.pair.relation}{' '}
        <span className="font-medium">{pair.pair.to_ref}</span>{' '}
        <span className={muted}>confidence {pair.confidence.toFixed(2)}</span>
      </p>
      <ReasonField gate={reason} id={id} disabled={disabled} />
      <div className="flex gap-2">
        <Button size="sm" disabled={disabled || !reason.satisfied} onClick={() => void act(true)}>
          Confirm
        </Button>
        <Button size="sm" variant="secondary" disabled={disabled || !reason.satisfied} onClick={() => void act(false)}>
          Reject
        </Button>
      </div>
      {error != null && <Failure error={error} />}
    </div>
  );
}

// ---- Domain knowledge ----

function KnowledgeProcedure({ blocked }: { blocked?: string }) {
  const sets = useKernelQuery(['setup-knowledge-sets'], () => ipc.listKnowledgeSets());
  if (sets.error) return <Failure error={sets.error} />;
  const list = sets.data ?? [];
  if (list.length === 0) return <Done text="No drafted knowledge set is waiting." />;
  return (
    <>
      {list.map((s) => (
        <details key={s.set_id}>
          <summary className="cursor-pointer text-[12.5px]">
            <span className="font-medium">{s.title || s.set_id}</span>{' '}
            <Badge variant="outline">{s.open} open</Badge>
            {s.hidden > 0 && <span className={` ml-2 ${muted}`}>{s.hidden} you may not read</span>}
          </summary>
          <KnowledgeSetReviewForm setId={s.set_id} blocked={blocked} onDone={() => void sets.refetch()} />
        </details>
      ))}
    </>
  );
}

/** The value as a person edits it: text, number and decimal values only. */
function valueText(v: KnowledgeValue): string {
  if (v.type === 'number') return String(v.number);
  if (v.type === 'decimal') return v.decimal;
  return v.text;
}

function editable(v: KnowledgeValue): boolean {
  return v.type === 'text' || v.type === 'number' || v.type === 'decimal';
}

/** A fixed value from the edited text; null when the text does not fit the type. */
export function amendValue(v: KnowledgeValue, text: string): KnowledgeValue | null {
  if (v.type === 'number') {
    const n = Number(text);
    return text.trim() === '' || !Number.isFinite(n) ? null : { ...v, number: n };
  }
  if (v.type === 'decimal') return /^-?\d+(\.\d+)?$/.test(text.trim()) ? { ...v, decimal: text.trim() } : null;
  return text.trim() === '' ? null : { ...v, text };
}

/** The decisions to send: one per candidate given an action; a fix carries every edited value. */
export function buildDecisions(
  candidates: readonly KnowledgeCandidate[],
  actions: Record<string, KnowledgeAction | ''>,
  edits: Record<string, string>,
): KnowledgeDecision[] | null {
  const out: KnowledgeDecision[] = [];
  for (const c of candidates) {
    const action = actions[c.candidate_id];
    if (!action) continue;
    const d: KnowledgeDecision = { candidate_id: c.candidate_id, action, amend: [], citations: [] };
    if (action === 'fix') {
      for (const [i, v] of c.values.entries()) {
        const key = `${c.candidate_id}#${i}`;
        if (!(key in edits) || !editable(v)) continue;
        const a = amendValue(v, edits[key]);
        if (!a) return null;
        d.amend.push(a);
      }
      if (d.amend.length === 0) return null;
    }
    out.push(d);
  }
  return out;
}

function KnowledgeSetReviewForm({ setId, blocked, onDone }: { setId: string; blocked?: string; onDone: () => void }) {
  const review = useKernelQuery(['setup-knowledge-review', setId], () => ipc.getKnowledgeReview(setId));
  const [actions, setActions] = useState<Record<string, KnowledgeAction | ''>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState('');
  const reason = useReasonGate();
  if (review.error) return <Failure error={review.error} />;
  const open = (review.data?.candidates ?? []).filter((c) => !c.decided);
  if (review.data && open.length === 0) {
    return (
      <div className="mt-2 flex flex-col gap-1">
        <Done text="Every candidate has a decision." />
        {sent && <p className={muted}>{sent}</p>}
      </div>
    );
  }
  const decisions = buildDecisions(open, actions, edits);
  const disabled = busy || Boolean(blocked);
  const submit = async () => {
    if (!decisions || decisions.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const r = await ipc.submitKnowledgeReview(
        setId,
        open.map((c) => c.candidate_id),
        decisions,
        reason.reason.trim(),
      );
      setSent(`Sent for approval (${r.approval_id}) to ${r.beneficiary || 'the area owner'}.`);
      reason.reset();
      setActions({});
      setEdits({});
      await review.refetch();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 flex flex-col gap-2">
      {open.map((c) => (
        <div key={c.candidate_id} className="flex flex-col gap-1 border-t border-[var(--border-subtle)] pt-2">
          <p className="text-[12.5px]">
            <span className="font-medium">{c.entity_id}</span> <span className={muted}>{c.kind}</span>
          </p>
          {c.values.map((v, i) => {
            const key = `${c.candidate_id}#${i}`;
            return (
              <div key={key} className="flex items-center gap-2 text-[12.5px]">
                <span className={muted}>{v.predicate}</span>
                {actions[c.candidate_id] === 'fix' && editable(v) ? (
                  <input
                    aria-label={`${v.predicate} of ${c.entity_id}`}
                    className={input}
                    value={key in edits ? edits[key] : valueText(v)}
                    disabled={disabled}
                    onChange={(e) => setEdits((p) => ({ ...p, [key]: e.target.value }))}
                  />
                ) : (
                  <span>{valueText(v) || v.entity_ref}</span>
                )}
              </div>
            );
          })}
          {c.citations.length > 0 && (
            <p className={muted}>cites {c.citations.map((x) => x.span || x.evidence_id).join(', ')}</p>
          )}
          <select
            aria-label={`Decision on ${c.entity_id}`}
            className={`${input} w-fit`}
            value={actions[c.candidate_id] ?? ''}
            disabled={disabled}
            onChange={(e) => setActions((p) => ({ ...p, [c.candidate_id]: e.target.value as KnowledgeAction | '' }))}
          >
            <option value="">No decision</option>
            <option value="keep">Confirm</option>
            <option value="fix">Fix</option>
            <option value="reject">Reject</option>
          </select>
        </div>
      ))}
      <ReasonField gate={reason} id={`review-${setId}`} disabled={disabled} />
      <div>
        <Button
          size="sm"
          disabled={disabled || !reason.satisfied || !decisions || decisions.length === 0}
          onClick={() => void submit()}
        >
          Send the review
        </Button>
      </div>
      {decisions === null && <p className={muted}>A fix needs a changed value that fits its type.</p>}
      {sent && <p className={muted}>{sent}</p>}
      {error != null && <Failure error={error} />}
    </div>
  );
}

// ---- Soft costs ----

function SoftCostsProcedure({ blocked }: { blocked?: string }) {
  const costs = useKernelQuery(['setup-soft-costs'], () => ipc.listSoftCosts());
  if (costs.error) return <Failure error={costs.error} />;
  const list = costs.data ?? [];
  if (list.length === 0) return <Done text="No drafted soft cost is waiting." />;
  return (
    <>
      {list.map((c) => (
        <SoftCostRow key={`${c.rule_id}@${c.version}`} cost={c} blocked={blocked} onDone={() => void costs.refetch()} />
      ))}
    </>
  );
}

/** The backtest the form describes; null when a field is missing or malformed. */
export function backtestOf(entities: string, from: string, to: string, step: string, max: string): CostBacktest | null {
  const list = entities
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  const f = Date.parse(from);
  const t = Date.parse(to);
  const n = Number(max);
  if (list.length === 0 || !Number.isFinite(f) || !Number.isFinite(t) || t <= f || !step.trim() || !Number.isInteger(n) || n < 1) {
    return null;
  }
  return { entities: list, from_unix_ms: f, to_unix_ms: t, step: step.trim(), max_evaluations: n };
}

function SoftCostRow({ cost, blocked, onDone }: { cost: UnconfirmedCost; blocked?: string; onDone: () => void }) {
  const [fixing, setFixing] = useState(false);
  const [amount, setAmount] = useState(cost.amount);
  const [entities, setEntities] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [step, setStep] = useState('24h');
  const [max, setMax] = useState('100');
  const [expiry, setExpiry] = useState('72');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState('');
  const reason = useReasonGate();
  const id = `cost-${cost.rule_id}-${cost.version}`;
  const backtest = backtestOf(entities, from, to, step, max);
  const hours = Number(expiry);
  const disabled = busy || Boolean(blocked);
  const ready = backtest !== null && hours > 0 && reason.satisfied && (!fixing || amount.trim() !== '');
  const confirm = async () => {
    if (!backtest) return;
    setBusy(true);
    setError(null);
    try {
      const fix = fixing
        ? { amount: amount.trim(), currency: cost.currency, unit: cost.unit, note: reason.reason.trim() }
        : null;
      const r = await ipc.confirmSoftCost(cost.rule_id, cost.version, fix, hours, backtest, reason.reason.trim());
      setSent(`${r.rule} sent for approval (${r.approval_id}) to ${r.beneficiary || 'the rule owner'}.`);
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, value: string, set: (v: string) => void, placeholder = '') => (
    <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
      {label}
      <input className={input} value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => set(e.target.value)} />
    </label>
  );
  return (
    <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2">
      <p className="text-[12.5px]">
        <span className="font-medium">
          {cost.rule_id}@{cost.version}
        </span>{' '}
        <span className={muted}>{cost.expression}</span>
      </p>
      <p className="text-[12.5px]">
        {cost.amount} {cost.currency} per {cost.unit} <span className={muted}>— {cost.source}</span>
      </p>
      <p className={muted}>The rule owner, {cost.owner}, approves the confirmation.</p>
      <label className="flex items-center gap-2 text-[12.5px]">
        <input type="checkbox" checked={fixing} disabled={disabled} onChange={(e) => setFixing(e.target.checked)} />
        Fix the figure
      </label>
      {fixing && field(`Amount (${cost.currency} per ${cost.unit})`, amount, setAmount)}
      <div className="grid grid-cols-2 gap-2">
        {field('Backtest objects (comma-separated ids)', entities, setEntities, 'order/1, order/2')}
        {field('Backtest step', step, setStep)}
        {field('Backtest from', from, setFrom, '2026-11-01T00:00:00Z')}
        {field('Backtest to', to, setTo, '2026-11-20T00:00:00Z')}
        {field('Most evaluations', max, setMax)}
        {field('Approval open for (hours)', expiry, setExpiry)}
      </div>
      <ReasonField gate={reason} id={id} disabled={disabled} />
      <div>
        <Button size="sm" disabled={disabled || !ready} onClick={() => void confirm()}>
          {fixing ? 'Fix and send' : 'Confirm and send'}
        </Button>
      </div>
      {sent && <p className={muted}>{sent}</p>}
      {error != null && <Failure error={error} />}
    </div>
  );
}

// ---- Organisation roles and response times (ADR-0168 D3; ENG-2754) ----

/** A response time in seconds as hours and minutes ("4h", "1h30m", "45m"). */
export function formatSeconds(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h && m) return `${h}h${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

function ResponseTimesProcedure({ blocked }: { blocked?: string }) {
  const times = useKernelQuery(['setup-response-times'], () => ipc.listResponseTimes());
  if (times.error) return <Failure error={times.error} />;
  const data = times.data;
  const list = data?.times ?? [];
  const refetch = () => void times.refetch();
  return (
    <>
      <p className={muted}>
        A confirmed time for a person or a role replaces a monitor&apos;s own response time for the items routed there: the
        person&apos;s time first, then the role&apos;s, then the monitor&apos;s. A draft changes nothing until a person confirms it.
        {data && (data.attribute ? ` Person drafts are imported from the directory attribute "${data.attribute}".` : ' No directory attribute is named, so no person time is imported.')}
      </p>
      {list.length === 0 ? (
        <Done text="No response time is drafted or confirmed yet." />
      ) : (
        list.map((r) => <ResponseTimeRow key={`${r.subject_kind}:${r.subject}`} rt={r} blocked={blocked} onDone={refetch} />)
      )}
      <DraftResponseTimeForm blocked={blocked} onDone={refetch} />
    </>
  );
}

function ResponseTimeRow({ rt, blocked, onDone }: { rt: ResponseTime; blocked?: string; onDone: () => void }) {
  const reason = useReasonGate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const name = rt.display_name ? `${rt.display_name} (${rt.subject})` : rt.subject;
  const label = `${rt.subject_kind} ${rt.subject}`;
  const act = async (confirm: boolean) => {
    if (!rt.draft) return;
    setBusy(true);
    setError(null);
    try {
      if (confirm) await ipc.confirmResponseTime(rt.subject_kind, rt.subject, rt.draft.seconds, reason.reason.trim());
      else await ipc.rejectResponseTime(rt.subject_kind, rt.subject, reason.reason.trim());
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || Boolean(blocked);
  return (
    <div aria-label={label} role="group" className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2">
      <p className="text-[12.5px]">
        <Badge variant="outline">{rt.subject_kind}</Badge> <span className="font-medium">{name}</span>{' '}
        <span className={muted}>
          {rt.confirmed ? `in force: ${formatSeconds(rt.confirmed.seconds)}, confirmed by ${rt.confirmed.by}` : 'none in force'}
        </span>
      </p>
      {rt.draft && (
        <>
          <p className="text-[12.5px]">
            Draft: {formatSeconds(rt.draft.seconds)}{' '}
            <span className={muted}>
              {rt.draft.source === 'directory' ? 'imported from the directory' : `entered by ${rt.draft.by}`}
            </span>
          </p>
          <ReasonField gate={reason} id={`rt-${rt.subject_kind}-${rt.subject}`} disabled={disabled} />
          <div className="flex gap-2">
            <Button size="sm" disabled={disabled || !reason.satisfied} onClick={() => void act(true)}>
              Confirm
            </Button>
            <Button size="sm" variant="secondary" disabled={disabled || !reason.satisfied} onClick={() => void act(false)}>
              Reject
            </Button>
          </div>
        </>
      )}
      {error != null && <Failure error={error} />}
    </div>
  );
}

function DraftResponseTimeForm({ blocked, onDone }: { blocked?: string; onDone: () => void }) {
  const [kind, setKind] = useState('role');
  const [subject, setSubject] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const reason = useReasonGate();
  const disabled = busy || Boolean(blocked);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await ipc.draftResponseTime(kind, subject.trim(), value.trim(), reason.reason.trim());
      setSubject('');
      setValue('');
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details>
      <summary className="cursor-pointer text-[12.5px] font-medium">Enter a response time</summary>
      <div className="mt-2 flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
            For a
            <select className={input} value={kind} disabled={disabled} onChange={(e) => setKind(e.target.value)}>
              <option value="role">role</option>
              <option value="person">person</option>
            </select>
          </label>
          <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
            {kind === 'role' ? 'Role name (as monitors name it)' : 'Person id'}
            <input className={input} value={subject} disabled={disabled} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="flex flex-col gap-0.5 text-[11.5px] text-[var(--fg-secondary)]">
            Response time (hours, or 90m)
            <input className={input} value={value} disabled={disabled} onChange={(e) => setValue(e.target.value)} />
          </label>
        </div>
        <ReasonField gate={reason} id="rt-draft-reason" disabled={disabled} />
        <div>
          <Button size="sm" disabled={disabled || !reason.satisfied || !subject.trim() || !value.trim()} onClick={() => void save()}>
            Save as draft
          </Button>
        </div>
        <p className={muted}>It is a draft: a person confirms it before it applies.</p>
        {error != null && <Failure error={error} />}
      </div>
    </details>
  );
}

function RoleGrantsProcedure({ blocked }: { blocked?: string }) {
  const grants = useKernelQuery(['setup-role-grants'], () => ipc.listRoleGrants());
  if (grants.error) return <Failure error={grants.error} />;
  const list = grants.data ?? [];
  return (
    <>
      <h4 className="mt-2 text-[12.5px] font-medium">Roles from mapping rules</h4>
      <p className={muted}>These roles already apply. Marking one reviewed records that a person checked it; it changes no grant.</p>
      {list.length === 0 ? (
        <Done text="No mapping rule grants a role yet." />
      ) : (
        list.map((g) => (
          <RoleGrantRow key={`${g.principal_id}:${g.role}`} grant={g} blocked={blocked} onDone={() => void grants.refetch()} />
        ))
      )}
    </>
  );
}

function RoleGrantRow({ grant, blocked, onDone }: { grant: RoleGrant; blocked?: string; onDone: () => void }) {
  const reason = useReasonGate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const label = `${grant.role} of ${grant.principal_id}`;
  const review = async () => {
    setBusy(true);
    setError(null);
    try {
      await ipc.reviewRoleGrant(grant.principal_id, grant.role, reason.reason.trim());
      reason.reset();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || Boolean(blocked);
  return (
    <div aria-label={label} role="group" className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2">
      <p className="text-[12.5px]">
        <span className="font-medium">{grant.display_name || grant.principal_id}</span> has the role{' '}
        <span className="font-medium">{grant.role}</span>{' '}
        {grant.reviewed ? (
          <Badge variant="outline">reviewed by {grant.reviewed_by}</Badge>
        ) : (
          <Badge variant="outline">not reviewed</Badge>
        )}
      </p>
      {!grant.reviewed && (
        <>
          <ReasonField gate={reason} id={`grant-${grant.principal_id}-${grant.role}`} disabled={disabled} />
          <div>
            <Button size="sm" disabled={disabled || !reason.satisfied} onClick={() => void review()}>
              Mark reviewed
            </Button>
          </div>
        </>
      )}
      {error != null && <Failure error={error} />}
    </div>
  );
}
