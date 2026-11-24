/**
 * What each advertised capability actually turns on in this console.
 *
 * `14 advertised` answers nothing. The question an operator arrives with is
 * *"why is that panel missing"*, and only a mapping answers it: a capability is
 * the whole rendering contract for a premium surface (ADR-0082 D2 — the kernel
 * forwards plugin capabilities without interpreting them), so an absent string
 * is the difference between a panel existing and not.
 *
 * An unmapped capability is still listed, unnamed. That is deliberate: a plugin
 * can advertise something this build has never heard of, and silently dropping
 * it would hide the fact that the kernel offers more than the console shows.
 */
export interface CapabilitySurface {
  capability: string;
  /** Where it shows up, in the words the nav uses. */
  surface: string;
  /** What is lost without it. */
  consequence: string;
  /**
   * True when its absence removes a console surface an operator could go
   * looking for.
   *
   * Transport-level capabilities (`feed`, `commands`, `snapshot`) are excluded:
   * without them the console is not partially degraded, it is not working, and
   * listing them as "missing surfaces" would bury the ones that answer the
   * actual question — *"I know this console has that panel, where is it?"*
   */
  gatesSurface?: boolean;
}

/**
 * Every capability string this kernel family can advertise.
 *
 * Kept in sync with the three places that emit them:
 *   - `cambrian-core/app/app.go` — the OSS base list plus the four conditional
 *     ones (`llm-exchange`, `memory-answer`, `document-listing`, `chat`)
 *   - `cambrian-premium/plugins/{authzplugin,telegram,reactive}` — plugin-contributed
 *
 * Completeness matters more here than it looks. An unmapped capability falls
 * through to "not used by this build", so a partial map actively lies about a
 * kernel that is working correctly — and `missingCapabilities()` can only report
 * an absence for a string it knows about in the first place.
 */
const KNOWN: Record<string, Omit<CapabilitySurface, 'capability'>> = {
  // ── OSS base: the transport itself ──────────────────────────────────────
  feed: {
    surface: 'everything live',
    consequence: 'the StreamEvents feed — without it nothing on screen updates',
  },
  snapshot: {
    surface: 'startup + resync',
    consequence: 'the absolute-state snapshot the console hydrates and recovers from',
  },
  commands: { surface: 'every mutation', consequence: 'all mutating commands' },
  steering: {
    surface: 'Session work surface',
    consequence: 'pause, resume and inject',
  },
  audit: { surface: 'Audit', consequence: 'the audit tail', gatesSurface: true },
  // contract 0102: CancelRun, the terminal stop (CloseSession only pauses).
  'run-cancel': {
    surface: 'Session work surface',
    consequence: 'the Cancel run control — without it a live run can only be paused',
    gatesSurface: true,
  },
  'session-lifecycle': {
    surface: 'Sessions',
    consequence: 'session create/close and the lifecycle states',
  },

  // ── OSS base: runtime reads ─────────────────────────────────────────────
  'tools-read': { surface: 'Runtime › Tools', consequence: 'the tool catalogue' },
  'tools-manage': {
    surface: 'Runtime › Tools',
    consequence: 'granting and revoking tools',
  },
  'skills-read': { surface: 'Skills › Catalog', consequence: 'the skill catalogue' },
  // ── ADR-0139 (contract 0101) ────────────────────────────────────────────
  'skills-lifecycle': {
    surface: 'Skills › Proposals, Ledger; Inbox',
    consequence: 'agent-proposed skills, the skill ledger with rollback, and locks',
    gatesSurface: true,
  },
  'skill-grants': {
    surface: 'Skills › Grants; Inbox',
    consequence: 'per-agent skill grants and timed-out skill-access requests',
    gatesSurface: true,
  },
  'memory-notes': {
    surface: 'Memory › Notes',
    consequence: 'principal and org memory notes, with budgets',
    gatesSurface: true,
  },
  'step-output-stream': {
    surface: 'Chat, Tasks (live output)',
    consequence: "each step's live output, by lease",
  },
  integrations: {
    surface: 'Integrations',
    consequence: 'the integration catalog: connect, credentials, health, test',
    gatesSurface: true,
  },
  'tool-exec': { surface: 'Runtime', consequence: 'operator-initiated tool execution' },
  'tool-approvals': { surface: 'Inbox', consequence: 'the HITL approval lane' },

  // ── OSS base: memory ────────────────────────────────────────────────────
  'memory-read': { surface: 'Memory', consequence: 'retrieval' },
  'memory-ingest': { surface: 'Memory › Ingest', consequence: 'text ingest' },
  // contract 0113 (ENG-2139): the derivation journal's backlog, dead jobs and requeue.
  'derivation-journal': {
    surface: 'Memory › Jobs',
    consequence: 'the fact / KG / embed job backlog, dead jobs with their error, and requeue',
    gatesSurface: true,
  },
  // contract 0118 (ENG-1657): ambiguous and failed outbound replies, and resolving one.
  'delivery-intents': {
    surface: 'Inbox › Undelivered replies',
    consequence: 'replies whose delivery is unknown or failed, with confirm / resend',
    gatesSurface: true,
  },
  // contract 0119 (ENG-2012, ADR-0157 D7.10/D7.12): the sandbox Python lifecycle.
  'python-packages': {
    surface: 'Agents › Packages',
    consequence: 'per-agent Python packages with their audit trail, removal, retry and env cleanup',
    gatesSurface: true,
  },
  // contract 0121 (ENG-2822): tool calls whose outcome is unknown, and resolving one.
  'unknown-tool-calls': {
    surface: 'Inbox › Unknown tool call outcomes',
    consequence: 'tool calls sent with no answer, with took effect / not done / retry',
    gatesSurface: true,
  },
  'memory-ingest-binary': {
    surface: 'Memory › Ingest',
    consequence:
      'file upload — without it the drop target is hidden and an older kernel would silently text-only-ingest',
    gatesSurface: true,
  },
  'memory-answer': {
    surface: 'Memory › Ask',
    consequence: 'grounded, cited answers; plain retrieval still works',
    gatesSurface: true,
  },
  'memory-event-time': {
    surface: 'Memory › Ingest, Ask',
    consequence:
      'event time (contract 0099) — the "when did this happen" ingest input; hits and citations show no event time',
    gatesSurface: true,
  },
  logout: {
    surface: 'Header › Sign out, Settings › Connection',
    consequence:
      'sign-out — only Disconnect remains, which forgets the token here while it stays valid on the kernel until it expires',
    gatesSurface: true,
  },
  'upload-replace': {
    surface: 'Memory › Ingest',
    consequence:
      'the "Replace <name>?" / "Keep both" prompt (contract 0100) — the kernel may still replace a same-named upload, but the console cannot ask first',
    gatesSurface: true,
  },
  'document-listing': {
    surface: 'Scope › Labels, Scope › Overview',
    consequence:
      'the document browser, the unlabelled-only worklist, and the coverage count on the Scope landing',
    gatesSurface: true,
  },

  // ── OSS base: routing + observability ───────────────────────────────────
  'routing-trace': {
    surface: 'dispatch trace',
    consequence: 'the candidate funnel behind a routing decision',
  },
  'selection-cost': {
    surface: 'Step inspector',
    consequence: 'the RPC and speculative-boot counters — what a routing decision cost',
    gatesSurface: true,
  },
  'route-preview': {
    surface: 'dispatch preview',
    consequence: 'previewing which agent a capability contract would reach',
    gatesSurface: true,
  },
  'scout-usefulness': {
    surface: 'session diagnostics',
    consequence: 'per-session scout usefulness events',
  },
  'agent-steps': {
    surface: 'agent-loop observability',
    consequence: 'per-query agent step events',
    gatesSurface: true,
  },
  'llm-exchange': {
    surface: 'agent-loop observability',
    consequence:
      'full prompt + completion of every reasoning turn; advertised only when capture_llm_exchanges is on',
    gatesSurface: true,
  },
  'native-tool-calling': {
    surface: 'agent plane',
    consequence:
      'the GenerateWithTools RPC; declared unconditionally, whether a given step can use it depends on its model',
  },

  // ── Conditional: chat lane ──────────────────────────────────────────────
  chat: {
    surface: 'Chat',
    consequence: 'the conversation lane — turns run on the kernel chat pool, never the planner',
    gatesSurface: true,
  },

  // ── Plugin: authz ───────────────────────────────────────────────────────
  'access-policy': {
    surface: 'Scope & Access',
    consequence:
      'the premium policy panes (Rule, Reachability, Policies, Groups, Assistant, Rollout); Explain and Principals still work without it',
    gatesSurface: true,
  },

  // ── Plugin: telegram ────────────────────────────────────────────────────
  'telegram-ingress': {
    surface: 'Settings › Integrations',
    consequence: 'the Telegram panel',
    gatesSurface: true,
  },

  // ── Plugin: reactive ────────────────────────────────────────────────────
  'watches-read': {
    surface: 'Watch & Reactive',
    consequence: 'the watch list',
     gatesSurface: true,
  },
  'watches-crud': {
    surface: 'Watch & Reactive',
    consequence: 'creating, editing and deleting watches',
    gatesSurface: true,
  },
  'watch-observability': {
    surface: 'Watch & Reactive',
    consequence: 'per-watch metrics, dry-run and backtest',
    gatesSurface: true,
  },
  'watch-deadletter': {
    surface: 'Watch & Reactive',
    consequence: 'the dead-letter queue',
    gatesSurface: true,
  },
  // ENG-472: the kernel's reactive journal can delete a dead letter an operator dealt with.
  'watch-deadletter-delete': {
    surface: 'Watch & Reactive',
    consequence: 'deleting a dead letter',
  },
  'watch-schedule': {
    surface: 'Watch & Reactive',
    consequence: 'schedule-driven watches',
    gatesSurface: true,
  },
  'watch-condition-guard': {
    surface: 'Watch & Reactive',
    consequence: 'the LLM-condition injection guard',
    gatesSurface: true,
  },
  'reactive-backpressure': {
    surface: 'Watch & Reactive',
    consequence: 'debounce, rate limits and shed order',
    gatesSurface: true,
  },
  // ── plugin: ingress-studio (ADR-0112) ────────────────────────────────────
  'ingress-studio': {
    surface: 'Ingress Studio',
    consequence:
      'describe → secure+capture → draft → confirm → dry-run → arm for external data sources; reported only when the studio found Postgres and evidence capture',
    gatesSurface: true,
  },
  // ── plugin: substrate (ADR-0118) ─────────────────────────────────────────
  'substrate-query': {
    surface: 'Knowledge',
    consequence:
      'the natural-language ask box, the holdings overview and the entity explorer over the knowledge substrate; reported only when the substrate plugin found Postgres',
    gatesSurface: true,
  },
  // -- OSS base: the identity plane's review lane (contract 0098) ----------
  links: {
    surface: 'Link review',
    consequence:
      'the candidate queue and the confirm/reject/revoke writes over it \u2014 without it a kernel can answer over links but nothing can promote a proposal, so the queue is hidden rather than drawn with dead buttons',
    gatesSurface: true,
  },
};

/** Map the handshake's capability list onto the surfaces they gate. */
export function describeCapabilities(capabilities: readonly string[]): CapabilitySurface[] {
  return capabilities.map((capability) => {
    const known = KNOWN[capability];
    return known
      ? { capability, ...known }
      : {
          capability,
          surface: 'not used by this build',
          consequence:
            'the kernel advertises it; this console has no surface bound to it yet',
        };
  });
}

/**
 * Capabilities this build knows about that the kernel did NOT advertise.
 *
 * The inverse question — "this console has a panel for that, why is it not
 * here" — is the one a missing capability actually causes, and it cannot be
 * answered from the advertised list alone.
 */
export function missingCapabilities(
  capabilities: readonly string[],
): CapabilitySurface[] {
  const advertised = new Set(capabilities);
  return Object.entries(KNOWN)
    .filter(([capability, spec]) => spec.gatesSurface && !advertised.has(capability))
    .map(([capability, rest]) => ({ capability, ...rest }));
}
