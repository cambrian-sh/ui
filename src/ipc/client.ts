/* Cambrian Web UI — the typed Tauri IPC client.
 *
 * Per EC-4 (gRPC in Rust core only) + the technical document §3.3 + §5.2.
 * Every component imports from `@/ipc`, never from `@tauri-apps/api/core` directly.
 * Tests use `./mock.ts` (same interface).
 *
 * The Tauri `invoke` signature expects `InvokeArgs = Record<string, unknown>`.
 * Our typed param interfaces don't carry an index signature (so they remain
 * precise). We spread each param into a fresh object literal at the call site
 * to satisfy the constraint without losing type safety on the parameter
 * itself.
 */

import { invoke } from '@tauri-apps/api/core';
import * as t from './types';
import { accountsClient } from './accounts-client';
import { actionsClient } from './actions-client';
import { hierarchyClient } from './hierarchy-client';
import { setupClient } from './setup-client';
import { todayClient } from './today-client';

export const ipc = {
  // Accounts plane (ADR-0141, capability `accounts`): ipc/accounts-client.ts.
  ...accountsClient,
  // ADR-0142 stage 2 (premium, capability org-directory): src-tauri/src/org.rs.
  ...hierarchyClient,
  // ADR-0168 D9 (premium, capability today-queue): src-tauri/src/today.rs.
  ...todayClient,
  // ADR-0169 D9 (premium, capability proposed-actions): src-tauri/src/actions.rs.
  ...actionsClient,
  // ADR-0172 D8 (premium setup procedures' planes): src-tauri/src/setup.rs.
  ...setupClient,

  // ----- 9 existing Tauri commands (per ui/src-tauri/src/lib.rs) -----

  login: (
    endpoint: string,
    username: string,
    password: string,
    remember: boolean,
  ): Promise<t.LoginResponse> =>
    invoke<t.LoginResponse>('op_login', { endpoint, username, password, remember }),

  /**
   * ADR-0142 D1: which sign-in methods the kernel at `endpoint` offers
   * (DescribeAuth, unauthenticated). An older kernel answers "password only".
   */
  describeAuth: (endpoint: string): Promise<t.AuthMethods> =>
    invoke<t.AuthMethods>('op_describe_auth', { endpoint }),

  /**
   * ADR-0142 D1: single sign-on — authorization code + PKCE in the SYSTEM
   * browser (loopback redirect). Resolves once the person finishes at the
   * identity provider, or rejects after the 5-minute flow timeout. No token,
   * code or URL ever reaches the webview.
   */
  loginOidc: (endpoint: string, remember: boolean): Promise<t.LoginResponse> =>
    invoke<t.LoginResponse>('op_login_oidc', { endpoint, remember }),

  /** Reconnect from the OS-keychain-saved connection (launch auto-connect). */
  loginSaved: (): Promise<t.LoginResponse> => invoke<t.LoginResponse>('op_login_saved'),

  /** The saved endpoint + username, if any. Password stays in the keychain. */
  savedConnection: (): Promise<t.SavedConnection | null> =>
    invoke<t.SavedConnection | null>('op_saved_connection'),

  /** Stop the feed, forget the token, reset to Down. Reconnect = a fresh login. */
  disconnect: (): Promise<void> => invoke<void>('op_disconnect'),

  /**
   * Sign out (contract 0099): revoke the token on the kernel, then everything
   * `disconnect` does. Offer it only when the kernel advertises `logout`. Call it
   * through `signOut()` (src/lib/signOut.ts), which also drops webview caches.
   */
  logout: (): Promise<t.LogoutOutcome> => invoke<t.LogoutOutcome>('op_logout'),

  getState: (): Promise<t.StateOfRecord> =>
    invoke<t.StateOfRecord>('op_get_state'),

  createSession: (params: t.CreateSessionParams): Promise<t.CreateSessionResponse> =>
    invoke<t.CreateSessionResponse>('op_create_session', { ...params }),

  sendMessage: (params: t.SendMessageParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_send_message', { ...params }),

  injectCorrection: (params: t.InjectCorrectionParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_inject_correction', { ...params }),

  // ---- Conversations (ADR-0084 D9). SendTurn returns the agent reply synchronously; the
  // core carries the conversation id in the {session_id} field of the open response.
  openConversation: async (params: t.OpenConversationParams): Promise<string> => {
    const resp = await invoke<t.CreateSessionResponse>('op_open_conversation', { ...params });
    return resp.session_id;
  },

  sendTurn: (params: t.SendTurnParams): Promise<t.ConversationMessage | null> =>
    invoke<t.ConversationMessage | null>('op_send_turn', { ...params }),

  listConversations: (params: t.ListConversationsParams): Promise<t.ConversationSummary[]> =>
    invoke<t.ConversationSummary[]>('op_list_conversations', { ...params }),

  listConversationMessages: (
    params: t.ListConversationMessagesParams,
  ): Promise<t.ConversationMessage[]> =>
    invoke<t.ConversationMessage[]>('op_list_conversation_messages', { ...params }),

  closeConversation: (params: t.CloseConversationParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_close_conversation', { ...params }),

  pauseSession: (params: t.PauseSessionParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_pause_session', { ...params }),

  // Contract 0102 (capability 'run-cancel'): terminal, unlike pauseSession.
  cancelRun: (params: t.CancelRunParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_cancel_run', { ...params }),

  resumeSession: (params: t.ResumeSessionParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_resume_session', { ...params }),

  completeSession: (params: t.CompleteSessionParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_complete_session', { ...params }),

  resolveHITL: (params: t.ResolveHITLParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_resolve_hitl', { ...params }),

  // ADR-0142 D11 (capability 'addressed-approvals').
  answerApproval: (params: t.AnswerApprovalParams): Promise<t.AnswerApprovalResult> =>
    invoke<t.AnswerApprovalResult>('op_answer_approval', { ...params }),

  listStandingApprovals: (includeInactive = false): Promise<t.StandingApproval[]> =>
    invoke<t.StandingApproval[]>('op_list_standing_approvals', { include_inactive: includeInactive }),

  revokeStandingApproval: (id: string, reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_revoke_standing_approval', { id, reason }),

  setToolGrant: (params: t.SetToolGrantParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_set_tool_grant', { ...params }),

  // ----- 2 new Tauri commands (per technical document §3.1, §3.2) -----

  getBlastRadiusPreview: (mutation: t.BlastRadiusMutation): Promise<t.BlastRadiusPreviewResponse> =>
    invoke<t.BlastRadiusPreviewResponse>('op_blast_radius_preview', { mutation: { ...mutation } }),

  getConfigSchema: (): Promise<t.ConfigSchema> =>
    invoke<t.ConfigSchema>('op_get_config_schema'),

  /**
   * Remove stored config overrides (DeleteConfig) — "revert to file" (ADR-0101
   * D8). The layers beneath the store (a file, else the default) supply the key
   * again. Writing the file's value back would NOT do this: it leaves the key
   * pinned by the store. Reason is mandatory.
   */
  deleteConfig: (keys: string[], reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_delete_config', { keys, reason }),

  /**
   * Hot-apply numeric runtime tunables without a kernel restart (ADR-0054).
   *
   * Partial sets merge over the live values, so send only what the operator
   * changed. Unknown keys are ignored kernel-side, which is what makes a stale
   * schema safe: a retired axis cannot be written back in.
   *
   * **Edits are ephemeral** — they live in memory and `config.json` stays the
   * boot default. Any surface calling this has to say so.
   */
  setRuntimeConfig: (
    params: Record<string, number>,
    reason: string,
  ): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_set_runtime_config', { params, reason }),

  setScope: (params: t.SetScopeParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_set_scope', {
      agent_id: params.agent_id,
      required_tags: params.required_tags,
      any_of_tags: params.any_of_tags,
      forbidden_tags: params.forbidden_tags,
      reason: params.reason,
    }),

  registerMCP: (params: t.RegisterMCPParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_register_mcp', {
      name: params.name,
      command: params.command,
      url: params.url,
      reason: params.reason,
    }),

  registerSkill: (params: t.RegisterSkillParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_register_skill', {
      name: params.name,
      description: params.description,
      instructions: params.instructions,
      tool_grants: params.tool_grants,
      scope_tags: params.scope_tags,
      reason: params.reason,
    }),

  triggerConsolidation: (params: t.TriggerConsolidationParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_trigger_consolidation', {
      scope: '',
      reason: params.reason,
    }),

  listTools: (): Promise<t.ToolSummary[]> =>
    invoke<t.ToolSummary[]>('op_list_tools'),


  // ── ADR-0139 D13 skill lifecycle + skill grants (src-tauri/src/skills.rs) ──
  // Every mutation's command_id is minted in the Rust core; `reason` is mandatory.

  listSkillsFull: (includeArchived = false): Promise<t.SkillRecord[]> =>
    invoke<t.SkillRecord[]>('op_list_skills_full', { include_archived: includeArchived }),

  listSkillProposals: (state = 'pending', skillName = ''): Promise<t.SkillProposal[]> =>
    invoke<t.SkillProposal[]>('op_list_skill_proposals', { state, skill_name: skillName }),

  decideSkillProposal: (p: t.DecideSkillProposalParams): Promise<t.SkillProposalDecision> =>
    invoke<t.SkillProposalDecision>('op_decide_skill_proposal', { ...p }),

  setSkillLock: (p: { skill_name: string; locked: boolean; reason: string }): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_set_skill_lock', { ...p }),

  listSkillLedger: (skillName = ''): Promise<t.SkillLedgerEntry[]> =>
    invoke<t.SkillLedgerEntry[]>('op_list_skill_ledger', { skill_name: skillName }),

  rollbackSkill: (p: { skill_name: string; ledger_entry_id: string; reason: string }): Promise<t.SkillRollback> =>
    invoke<t.SkillRollback>('op_rollback_skill', { ...p }),

  listSkillGrants: (p: t.ListSkillGrantsParams = {}): Promise<t.SkillGrants> =>
    invoke<t.SkillGrants>('op_list_skill_grants', { ...p }),

  grantSkill: (p: t.SkillGrantParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_grant_skill', { ...p }),

  revokeSkillGrant: (p: t.SkillGrantParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_revoke_skill_grant', { ...p }),

  // ── Integrations (capability "integrations"; src-tauri/src/integrations.rs) ──
  // Secrets go out on install / setIntegrationSecret and never come back.

  listIntegrationCatalog: (): Promise<t.IntegrationCatalog> =>
    invoke<t.IntegrationCatalog>('op_list_integration_catalog'),

  listIntegrations: (): Promise<t.Integrations> => invoke<t.Integrations>('op_list_integrations'),

  installIntegration: (p: t.InstallIntegrationParams): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_install_integration', { ...p }),

  updateIntegration: (p: { id: string; settings: Record<string, string>; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_update_integration', { ...p }),

  setIntegrationSecret: (p: { id: string; name: string; value: string; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_set_integration_secret', { ...p }),

  clearIntegrationSecret: (p: { id: string; name: string; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_clear_integration_secret', { ...p }),

  setIntegrationEnabled: (p: { id: string; enabled: boolean; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_set_integration_enabled', { ...p }),

  testIntegration: (p: { id: string; call_probe?: boolean }): Promise<t.IntegrationTestResult> =>
    invoke<t.IntegrationTestResult>('op_test_integration', { ...p }),

  removeIntegration: (p: { id: string; keep_secrets?: boolean; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_remove_integration', { ...p }),

  /** ADR-0139 D8: set (or, with "", clear) a server's sandbox tier; audited by the kernel. */
  setIntegrationTrustTier: (p: { id: string; trust_tier: string; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_set_integration_trust_tier', { ...p }),
  revertIntegrationToFile: (p: { id: string; reason: string }): Promise<t.IntegrationMutation> =>
    invoke<t.IntegrationMutation>('op_revert_integration_to_file', { ...p }),

  // ── ADR-0139 D14 memory notes (src-tauri/src/notes.rs) ─────────────────────

  listMemoryNotes: (p: { scope?: string; owner_id?: string } = {}): Promise<t.NotesSummary[]> =>
    invoke<t.NotesSummary[]>('op_list_memory_notes', { ...p }),

  getMemoryNotes: (p: { scope: string; owner_id: string }): Promise<t.NotesDocument> =>
    invoke<t.NotesDocument>('op_get_memory_notes', { ...p }),

  setMemoryNotes: (p: t.SetMemoryNotesParams): Promise<t.NotesWriteResult> =>
    invoke<t.NotesWriteResult>('op_set_memory_notes', { ...p }),

  deleteMemoryNotes: (p: { scope: string; owner_id: string; reason: string }): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_delete_memory_notes', { ...p }),

  setMemoryNotesBudget: (p: t.SetMemoryNotesBudgetParams): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_set_memory_notes_budget', { ...p }),

  // ── Reactive: six RPCs that were on the contract but unwired ────────────
  // No kernel change was needed for any of these; see report.md §2b.

  /** Every watch config, unabridged — what the pipeline builder edits. */
  listWatchConfigs: (): Promise<t.WatchConfigFull[]> =>
    invoke<t.WatchConfigFull[]>('op_list_watch_configs'),

  registerWatch: (config: t.WatchConfigFull, reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_register_watch', { config, reason }),

  deleteWatch: (watchId: string, reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_delete_watch', { watch_id: watchId, reason }),

  setWatchActive: (
    watchId: string,
    active: boolean,
    reason: string,
  ): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_set_watch_active', { watch_id: watchId, active, reason }),

  listWatchDeadLetters: (limit = 0): Promise<t.WatchDeadLetter[]> =>
    invoke<t.WatchDeadLetter[]>('op_list_watch_dead_letters', { limit }),

  /** Replay one failed-delivery dead letter (contract 0116). Operator-only, with a reason. */
  retryWatchDeadLetter: (id: string, reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_retry_watch_dead_letter', { id, reason }),

  /** Remove one dead letter (ENG-472, capability `watch-deadletter-delete`). */
  /** Delivery intents (contract 0118, capability `delivery-intents`); no states = ambiguous + failed. */
  listDeliveryIntents: (states: string[] = [], limit = 100): Promise<t.DeliveryIntent[]> =>
    invoke<t.DeliveryIntent[]>('op_list_delivery_intents', { states, limit }),

  /** Tool calls whose outcome is unknown (contract 0121, capability `unknown-tool-calls`). */
  listUnknownToolCalls: (limit = 100): Promise<t.UnknownToolCall[]> =>
    invoke<t.UnknownToolCall[]>('op_list_unknown_tool_calls', { limit }),

  /** Resolve one unknown-outcome tool call: it took effect, it did not (closed), or retry it once. */
  resolveUnknownToolCall: (key: string, action: t.UnknownToolCallAction, reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_resolve_unknown_tool_call', { key, action, reason }),

  /** Resolve one ambiguous delivery intent: 'confirm' it arrived, or 'resend' it once. */
  resolveDeliveryIntent: (key: string, action: 'confirm' | 'resend', reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_resolve_delivery_intent', { key, action, reason }),

  /** Sandbox Python lifecycle (contract 0119, capability `python-packages`); '' = every agent. */
  listPythonPackages: (target = ''): Promise<t.PythonPackageListing> =>
    invoke<t.PythonPackageListing>('op_list_python_packages', { target }),

  /** Remove a runtime-requested package from an agent's layer (a new generation, audited). */
  removePythonPackage: (target: string, name: string, reason: string): Promise<t.PythonPackageAck> =>
    invoke<t.PythonPackageAck>('op_remove_python_package', { target, name, reason }),

  /** Re-run an agent's package check now (retries an install that failed after approval). */
  retryPythonPackageInstall: (target: string, reason: string): Promise<t.PythonPackageAck> =>
    invoke<t.PythonPackageAck>('op_retry_python_package_install', { target, reason }),

  /** One GC pass over the sandbox Python env root. */
  prunePythonEnv: (reason: string): Promise<t.PythonGcReport> =>
    invoke<t.PythonGcReport>('op_prune_python_env', { reason }),

  deleteWatchDeadLetter: (id: string, reason: string): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_delete_watch_dead_letter', { id, reason }),

  getWatchMetrics: (): Promise<t.WatchMetrics[]> =>
    invoke<t.WatchMetrics[]>('op_get_watch_metrics'),

  /** Replay the journal through a candidate config. Never executes an arm. */
  backtestWatch: (
    config: t.WatchConfigFull,
    afterSeq = 0,
  ): Promise<t.WatchBacktestVerdict[]> =>
    invoke<t.WatchBacktestVerdict[]>('op_backtest_watch', {
      config,
      after_seq: afterSeq,
    }),

  previewRoute: (
    taskDesc: string,
    requiredCapabilities: string[],
    candidates: t.PreviewCandidate[],
  ): Promise<t.PreviewRouteResult> =>
    invoke<t.PreviewRouteResult>('op_preview_route', {
      task_desc: taskDesc,
      required_capabilities: requiredCapabilities,
      candidates,
    }),

  listWatches: (): Promise<t.WatchConfigSummary[]> =>
    invoke<t.WatchConfigSummary[]>('op_list_watches'),

  /**
   * Authored reactive pipelines (kernel contract 0087).
   *
   * Empty on a kernel with no pipeline runtime — the RPC answers with a list,
   * not an error, so the console renders an empty panel rather than a failure.
   */
  listPipelines: (): Promise<t.PipelineSummary[]> =>
    invoke<t.PipelineSummary[]>('op_list_pipelines'),
  /**
   * What actually reached one node, newest first.
   *
   * The inspector could say a node RAN and never what ran through it: an
   * operator watching their own data saw "effect confirmed" and not one value
   * that landed.
   */
  listNodeItems: (pipelineId: string, nodeId: string, limit = 25): Promise<t.NodeItem[]> =>
    invoke<t.NodeItem[]>('op_list_node_items', {
      pipeline_id: pipelineId, node_id: nodeId, limit,
    }),

  /**
   * Shadow-run a pipeline over its captured deliveries (kernel contract 0088).
   *
   * Performs nothing. A refusal arrives in `refused` rather than as a thrown
   * error, because "nothing has been captured yet" and "the graph does not
   * compile" are different problems with different fixes and both would
   * otherwise reduce to one red box.
   */
  /** One authored revision plus its current refusals (kernel contract 0089). */
  getPipeline: (pipelineId: string, revision = 0): Promise<t.PipelineGraph> =>
    invoke<t.PipelineGraph>('op_get_pipeline', { pipeline_id: pipelineId, revision }),

  /**
   * Compile a graph document without storing it (kernel contract 0089).
   *
   * Safe to call on every change: the RPC has no power to store or transition,
   * which is why the editor is given this one and not Publish.
   */
  validatePipeline: (graphJson: string): Promise<t.PipelineValidation> =>
    invoke<t.PipelineValidation>('op_validate_pipeline', { graph_json: graphJson }),

  /**
   * Store an edited graph as a new draft revision (kernel contract 0090).
   *
   * Creates a draft and nothing further — publishing and arming are separate
   * acts on the lifecycle, each with its own gate.
   */
  savePipeline: (graphJson: string, commandId = ''): Promise<t.PipelineSaved> =>
    invoke<t.PipelineSaved>('op_save_pipeline', {
      graph_json: graphJson,
      command_id: commandId,
    }),

  /**
   * Move one revision along its lifecycle (kernel contract 0093): publish,
   * arm, pause, retire. `armed` walks a draft through validate and publish on
   * the way — one intent, every gate still gets its say, and a refusal names
   * the gate that held.
   */
  transitionPipeline: (
    pipelineId: string,
    toState: string,
    revision = 0,
    reason = '',
    commandId = '',
  ): Promise<t.PipelineTransitioned> =>
    invoke<t.PipelineTransitioned>('op_transition_pipeline', {
      pipeline_id: pipelineId,
      revision,
      to_state: toState,
      reason,
      command_id: commandId,
    }),

  dryRunPipeline: (pipelineId: string, revision = 0, sampleLimit = 0): Promise<t.PipelineDryRun> =>
    invoke<t.PipelineDryRun>('op_dry_run_pipeline', {
      pipeline_id: pipelineId,
      revision,
      sample_limit: sampleLimit,
    }),

  // ----- Memory (kernel contract 0057) -----

  /** Ingest one document. See `IngestMemoryParams` for the two body lanes. */
  ingestMemory: (params: t.IngestMemoryParams): Promise<t.IngestMemoryResponse> =>
    invoke<t.IngestMemoryResponse>('op_ingest_memory', { ...params }),

  /**
   * File lane: the Rust core reads the bytes from a local path the OS dialog
   * returned, so a large file never crosses the JS/IPC boundary as a number[].
   */
  ingestFile: (params: t.IngestFileParams): Promise<t.IngestMemoryResponse> =>
    invoke<t.IngestMemoryResponse>('op_ingest_file', { ...params }),

  /**
   * One document's ingest progress (contract 0111, ENG-2143): null when no document
   * carries the id. Requires the `ingest-status` capability; an older kernel answers
   * Unimplemented.
   */
  getIngestStatus: (document_id: string): Promise<t.IngestStatusOp | null> =>
    invoke<t.IngestStatusOp | null>('op_get_ingest_status', { document_id }),

  /**
   * The derivation journal (contract 0113, ENG-2139): backlog per kind, dead jobs with
   * their last error, counters. Requires the `derivation-journal` capability.
   */
  getDerivationJournal: (dead_limit = 100): Promise<t.DerivationJournal> =>
    invoke<t.DerivationJournal>('op_get_derivation_journal', { dead_limit }),

  /** Requeue one dead derivation job (contract 0113). Operator-only, with a reason. */
  requeueDerivationJob: (
    kind: string,
    document_id: string,
    content_digest: string,
    reason: string,
  ): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_requeue_derivation_job', { kind, document_id, content_digest, reason }),

  /** Name + size of a picked file, without reading its bytes. */
  statFile: (path: string): Promise<t.FileStat> => invoke<t.FileStat>('op_stat_file', { path }),

  /**
   * Ranked recall. Returns EVIDENCE, not an answer — this is the kernel's
   * deterministic single-pass lane. To get a composed answer, drive the chat lane
   * (`createSession` + `sendMessage`) and cite these hits alongside it.
   */
  queryMemory: (params: t.QueryMemoryParams): Promise<t.MemoryQueryResult> =>
    invoke<t.MemoryQueryResult>('op_query_memory', { ...params }),

  /**
   * Enumerate documents by ROW (contract 0070).
   *
   * The counterpart to `queryMemory`, not a variant of it. Search answers "find the
   * document that says X"; this answers "which of my documents have no labels?" — a
   * question with no query text, because the operator does not yet know what those
   * documents say. Access policy acts only on labels, so an unlabelled document is
   * invisible to the policy model rather than denied.
   *
   * Requires the kernel `document-listing` capability; an older kernel answers
   * Unimplemented.
   */
  listDocuments: (params: t.ListDocumentsParams = {}): Promise<t.DocumentPage> =>
    invoke<t.DocumentPage>('op_list_documents', { ...params }),

  /**
   * The operator's own stored upload that uploading `upload_name` with `upload_tags`
   * would REPLACE, or null for a new document (contract 0100, ADR-0138 B1.3). The
   * kernel answers with its own identity rule; the console never re-derives it.
   * Requires the `upload-replace` capability.
   */
  matchUpload: (upload_name: string, upload_tags: string[]): Promise<t.DocumentSummary | null> =>
    invoke<t.DocumentSummary | null>('op_match_upload', { upload_name, upload_tags }),

  /**
   * ADR-0081: a grounded, [n]-cited answer + the evidence each marker resolves to.
   * Requires the kernel `memory-answer` capability; an older kernel rejects it.
   */
  answerMemory: (params: t.QueryMemoryParams): Promise<t.AnswerMemory> =>
    invoke<t.AnswerMemory>('op_answer_memory', { ...params }),

  // ---- Access policy (ADR-0085/0086/0087) ---------------------------------
  //
  // The first premium UI surface. `explainAccess` and `listClassificationTags`
  // ride the pinned OSS contract; the rest ride premium's own plane over the same
  // connection (ADR-0088). All of them answer Unimplemented on a kernel without
  // the policy plugin, so call sites gate on the `access-policy` capability and
  // show an empty state naming what to enable.

  /**
   * Why a principal can or cannot reach something — answered WITHOUT performing
   * the access. The reply names the reason, the specific tag or effect
   * responsible, and which policy (linked where) contributed it.
   */
  explainAccess: (params: t.ExplainAccessParams): Promise<t.AccessDecision> =>
    invoke<t.AccessDecision>('op_explain_access', { ...params }),

  /**
   * The controlled classification vocabulary. Tag inputs must SELECT from this,
   * never accept free text: a typo is the primary route to a scope that silently
   * matches nothing (ADR-0085 D11).
   */
  listClassificationTags: (): Promise<string[]> =>
    invoke<string[]>('op_list_classification_tags'),

  /**
   * The vocabulary WITH closed-ness (ADR-0091). Separate from
   * `listClassificationTags`, which rides the pinned OSS contract and carries only
   * the names — closed-ness is a premium concept on the premium plane.
   */
  listTags: (): Promise<t.TagSpec[]> => invoke<t.TagSpec[]>('op_list_tags'),

  /**
   * The caller's own write ceiling (ENG-2161): what an upload may be classified as,
   * and whether an unlabelled upload would be refused. Premium plane; names no
   * other principal.
   */
  getWriteCeiling: (): Promise<t.WriteCeiling> => invoke<t.WriteCeiling>('op_get_write_ceiling'),

  listIngresses: (): Promise<t.IngressSpec[]> => invoke<t.IngressSpec[]>('op_list_ingresses'),

  // ── Telegram ingress (ADR-0090) ───────────────────────────────────────────
  /** An empty `botId` means the default bot, so callers that predate multiple
   *  bots keep working unchanged. */
  telegramStatus: (botId = ''): Promise<t.TelegramStatus> =>
    invoke<t.TelegramStatus>('op_telegram_status', { bot_id: botId }),
  /** Store a bot token. Write-only — nothing returns it, by design. */
  telegramSetToken: (token: string, botId = ''): Promise<t.TelegramAck> =>
    invoke<t.TelegramAck>('op_telegram_set_token', { token, bot_id: botId }),
  /** Destructive: stops the ingress and disconnects its conversations. Reason is mandatory. */
  telegramClearToken: (reason: string, botId = ''): Promise<t.TelegramAck> =>
    invoke<t.TelegramAck>('op_telegram_clear_token', { reason, bot_id: botId }),
  telegramSetEnabled: (enabled: boolean, botId = ''): Promise<t.TelegramAck> =>
    invoke<t.TelegramAck>('op_telegram_set_enabled', { enabled, bot_id: botId }),

  /** Every configured bot, with the state of each (contract 0081). */
  telegramListBots: (): Promise<t.TelegramBot[]> =>
    invoke<t.TelegramBot[]>('op_telegram_list_bots'),
  /** Record a new bot. Its daemon starts on the next kernel start. */
  telegramAddBot: (id: string, label: string, token = ''): Promise<t.TelegramAck> =>
    invoke<t.TelegramAck>('op_telegram_add_bot', { id, label, token }),
  /** Stop a bot and forget its credential. Reason is mandatory. */
  telegramRemoveBot: (id: string, reason: string): Promise<t.TelegramAck> =>
    invoke<t.TelegramAck>('op_telegram_remove_bot', { id, reason }),

  // ── Ingress Studio (ADR-0112 §13) ─────────────────────────────────────────
  studioCreateIngress: (ingressId: string, displayName: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_create_ingress', { ingress_id: ingressId, display_name: displayName }),
  studioListIngresses: (): Promise<t.StudioIngress[]> =>
    invoke<t.StudioIngress[]>('op_studio_list_ingresses'),
  studioGetIngress: (ingressId: string): Promise<t.StudioStatus> =>
    invoke<t.StudioStatus>('op_studio_get_ingress', { ingress_id: ingressId }),
  /** verb ∈ start_capture | confirm_mapping | start_dry_run | pause | resume | retire.
   *  The kernel's state machine decides legality; refusals come back named. */
  studioLifecycle: (verb: string, ingressId: string, reason = ''): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_lifecycle', { verb, ingress_id: ingressId, reason }),
  /** Mints an immutable release and arms it — the one action a model can never take.
   *  Arm pins exactly what it names: pass the history lane to keep it (ENG-1722); 0 = none. */
  studioArm: (
    ingressId: string,
    transportRevision: number,
    mappingRevision: number,
    reason: string,
    historyTransportRevision = 0,
  ): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_arm', {
      ingress_id: ingressId, transport_revision: transportRevision,
      mapping_revision: mappingRevision, history_transport_revision: historyTransportRevision, reason,
    }),
  /** Re-pins an EXISTING release while paused. Reason is mandatory. */
  studioRollback: (ingressId: string, releaseId: string, reason: string, resume: boolean): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_rollback', { ingress_id: ingressId, release_id: releaseId, reason, resume }),
  /** kind ∈ transport | mapping. The kernel's strict parser is the validator. */
  studioSaveSpec: (kind: string, ingressId: string, specJson: string): Promise<t.StudioSaveResult> =>
    invoke<t.StudioSaveResult>('op_studio_save_spec', { kind, ingress_id: ingressId, spec_json: specJson }),
  studioGetRevision: (kind: string, ingressId: string, revision: number): Promise<t.StudioSpec> =>
    invoke<t.StudioSpec>('op_studio_get_revision', { kind, ingress_id: ingressId, revision }),
  studioDiffMapping: (ingressId: string, fromRevision: number, toRevision: number): Promise<t.StudioDiff> =>
    invoke<t.StudioDiff>('op_studio_diff_mapping', {
      ingress_id: ingressId, from_revision: fromRevision, to_revision: toRevision,
    }),
  /**
   * READ-ONLY proposal (plan D1); saving it is a separate human action.
   * `baseSpecJson` non-empty = REVISE that mapping per the guidance (change
   * only what the words require, stream identity kept); empty = draft from
   * scratch off the capture profile.
   */
  studioDraftMapping: (
    ingressId: string,
    guidance: string,
    baseSpecJson = '',
  ): Promise<t.StudioDraft> =>
    invoke<t.StudioDraft>('op_studio_draft_mapping', {
      ingress_id: ingressId,
      guidance,
      base_spec_json: baseSpecJson,
    }),
  studioCaptureStatus: (ingressId: string): Promise<t.StudioCaptureStatus> =>
    invoke<t.StudioCaptureStatus>('op_studio_capture_status', { ingress_id: ingressId }),
  /** Real captured deliveries, redacted at capture, newest first. */
  studioCaptureSamples: (ingressId: string, limit = 10): Promise<t.StudioCaptureSamples> =>
    invoke<t.StudioCaptureSamples>('op_studio_capture_samples', {
      ingress_id: ingressId,
      limit,
    }),
  /**
   * Source Discovery (ADR-0115): a sentence and a URL instead of a form.
   *
   * Five calls, not one, because the capabilities behind them are separate:
   * approving an origin is not implied by running, and accepting a proposal is
   * not implied by answering.
   */
  studioStartDiscovery: (ingressId: string, intent: string, endpoint: string): Promise<t.DiscoverySession> =>
    invoke<t.DiscoverySession>('op_studio_start_discovery', {
      ingress_id: ingressId, intent, endpoint,
    }),
  studioGetDiscovery: (ingressId: string, sessionId: string): Promise<t.DiscoverySession> =>
    invoke<t.DiscoverySession>('op_studio_get_discovery', {
      ingress_id: ingressId, session_id: sessionId,
    }),
  studioAnswerDiscovery: (
    ingressId: string, sessionId: string, questionId: string, answer: string,
    expectedVersion: number, proposalRevision: number, idempotencyKey: string,
  ): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_answer_discovery', {
      ingress_id: ingressId, session_id: sessionId, question_id: questionId,
      answer, expected_version: expectedVersion,
      proposal_revision: proposalRevision, idempotency_key: idempotencyKey,
    }),
  /** Exact origin — scheme, host AND port. Never a domain suffix. */
  studioApproveOrigin: (
    ingressId: string, sessionId: string, scheme: string, host: string, port: string,
  ): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_approve_origin', {
      ingress_id: ingressId, session_id: sessionId, scheme, host, port,
    }),
  studioAcceptDiscovery: (ingressId: string, sessionId: string): Promise<t.StudioSaveResult> =>
    invoke<t.StudioSaveResult>('op_studio_accept_discovery', {
      ingress_id: ingressId, session_id: sessionId,
    }),
  /**
   * Tell the agent what is wrong with a proposal, in the operator's own words.
   * Neither accept nor reject: the standing proposal survives until the agent
   * produces a better one.
   */
  studioCommentDiscovery: (
    ingressId: string, sessionId: string, comment: string,
  ): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_comment_discovery', {
      ingress_id: ingressId, session_id: sessionId, comment,
    }),
  /** The DRY_RUN stage's ephemeral buffer — real deliveries, never preserved. */
  studioPreview: (ingressId: string): Promise<t.StudioPreviewEntry[]> =>
    invoke<t.StudioPreviewEntry[]>('op_studio_preview', { ingress_id: ingressId }),
  /** Evaluates a candidate revision over preserved deliveries, WRITING NOTHING. */
  studioShadowReprocess: (ingressId: string, mappingRevision: number, limit = 0): Promise<string> =>
    invoke<string>('op_studio_shadow_reprocess', {
      ingress_id: ingressId, mapping_revision: mappingRevision, limit,
    }),
  /** Starts the promotion of the reviewed diff as a background job. Reason is mandatory. */
  studioPromoteRepair: (ingressId: string, mappingRevision: number, reason: string, limit = 0): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_promote_repair', {
      ingress_id: ingressId, mapping_revision: mappingRevision, limit, reason,
    }),
  /** Pins a transport revision on the history lane (0 clears it). Reason mandatory. */
  studioSetHistoryLane: (ingressId: string, historyTransportRevision: number, reason: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_set_history_lane', {
      ingress_id: ingressId, history_transport_revision: historyTransportRevision, reason,
    }),
  /** Starts a history fill; `from` is the source's own cursor ('' = earliest, or resume). */
  studioStartBackfill: (ingressId: string, from: string, reason: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_start_backfill', { ingress_id: ingressId, from, reason }),
  studioGetBackfill: (ingressId: string): Promise<t.StudioBackfillStatus> =>
    invoke<t.StudioBackfillStatus>('op_studio_get_backfill', { ingress_id: ingressId }),
  /** Stops a running fill. Reason mandatory. */
  studioCancelBackfill: (ingressId: string, reason: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_cancel_backfill', { ingress_id: ingressId, reason }),
  studioListGaps: (ingressId: string): Promise<t.StudioGap[]> =>
    invoke<t.StudioGap[]>('op_studio_list_gaps', { ingress_id: ingressId }),
  /** The ingress's source history coverage, drafted and confirmed (ADR-0161 D7). */
  studioListCoverage: (ingressId: string): Promise<t.StudioCoverage> =>
    invoke<t.StudioCoverage>('op_studio_list_coverage', { ingress_id: ingressId }),
  /** A person confirms every drafted value, after the corrections. Reason mandatory;
   *  the confirming principal is the signed-in person's, never a field. */
  studioConfirmCoverage: (
    ingressId: string,
    corrections: t.StudioCoverageCorrection[],
    reason: string,
  ): Promise<t.StudioCoverage> =>
    invoke<t.StudioCoverage>('op_studio_confirm_coverage', { ingress_id: ingressId, corrections, reason }),
  /** The ingress's latest repair promotion job and its progress. */
  studioGetRepair: (ingressId: string): Promise<t.StudioRepairStatus> =>
    invoke<t.StudioRepairStatus>('op_studio_get_repair', { ingress_id: ingressId }),
  /** Write-only — nothing returns the value, by design. */
  studioSetCredential: (ingressId: string, name: string, value: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_set_credential', { ingress_id: ingressId, name, value }),
  /** Destructive: deliveries answer 503 until a new credential is set. Reason mandatory. */
  studioClearCredential: (ingressId: string, name: string, reason: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_clear_credential', { ingress_id: ingressId, name, reason }),
  studioSetEgressPolicy: (ingressId: string, policyJson: string): Promise<t.StudioAck> =>
    invoke<t.StudioAck>('op_studio_set_egress_policy', { ingress_id: ingressId, policy_json: policyJson }),
  studioDeliveryFailures: (ingressId: string): Promise<t.StudioFailure[]> =>
    invoke<t.StudioFailure[]>('op_studio_delivery_failures', { ingress_id: ingressId }),
  /**
   * Re-queue dead deliveries (outcome `dead_letter`) once their cause is fixed:
   * one delivery (evidenceId) or every dead one of the ingress (''). The kernel's
   * ordinary consumer runs them again. Operator-only; audited server-side.
   */
  studioReplayDeadDeliveries: (ingressId: string, evidenceId = '', reason = ''): Promise<t.StudioReplayAck> =>
    invoke<t.StudioReplayAck>('op_studio_replay_dead_deliveries', {
      ingress_id: ingressId, evidence_id: evidenceId, reason,
    }),

  /**
   * Apply or remove one label on a document or memory.
   *
   * For a document this is authoritative and atomic: the kernel moves the document row
   * and every one of its chunks together, so a document can never end up half-labelled.
   */
  tagMemory: (doc_id: string, tag: string, add: boolean, reason: string): Promise<boolean> =>
    invoke<boolean>('op_tag_memory', { doc_id, tag, add, reason }),

  /**
   * Draft a policy from a description in English. Read-only: it returns a
   * proposal, and applying it is savePolicy + linkPolicy, called separately.
   */
  proposePolicy: (request: string, simulateLimit = 0): Promise<t.PolicyProposal> =>
    invoke<t.PolicyProposal>('op_propose_policy', { request, simulate_limit: simulateLimit }),

  /**
   * Register an ingress. Registration MINTS A SURFACE — it decides what an entry
   * point may reach — so this is policy-grade authority, not a convenience.
   * Validation failures arrive in `error` for inline rendering.
   */
  registerIngress: (ingress: t.IngressSpec): Promise<t.SaveOutcome> =>
    invoke<t.SaveOutcome>('op_register_ingress', { ingress }),

  /** Deregister. Takes effect on EXISTING conversations, not just new ones. */
  deregisterIngress: (agentId: string): Promise<void> =>
    invoke<void>('op_deregister_ingress', { agent_id: agentId }),

  listGroups: (): Promise<t.GroupSpec[]> => invoke<t.GroupSpec[]>('op_list_groups'),

  /** Create or replace a group. A nesting cycle comes back in `error`, with the path. */
  saveGroup: (group: t.GroupSpec): Promise<t.SaveOutcome> =>
    invoke<t.SaveOutcome>('op_save_group', { group }),

  deleteGroup: (id: string): Promise<void> => invoke<void>('op_delete_group', { id }),

  listPolicies: (): Promise<t.PolicySpec[]> => invoke<t.PolicySpec[]>('op_list_policies'),

  /**
   * Save a policy. An unsatisfiable rule or a tag outside the vocabulary comes
   * back in `error` — the administrator learns at save time, not through an empty
   * result three days later.
   */
  savePolicy: (policy: t.PolicySpec): Promise<t.SaveOutcome> =>
    invoke<t.SaveOutcome>('op_save_policy', { policy }),

  deletePolicy: (id: string): Promise<void> => invoke<void>('op_delete_policy', { id }),

  listLinks: (): Promise<t.LinkSpec[]> => invoke<t.LinkSpec[]>('op_list_links'),

  linkPolicy: (link: t.LinkSpec): Promise<void> => invoke<void>('op_link_policy', { link }),

  unlinkPolicy: (params: {
    policy_id: string;
    container_kind: string;
    target_id: string;
  }): Promise<void> => invoke<void>('op_unlink_policy', { ...params }),

  /** The effective policy for a principal, and which link produced each term. */
  resultantPolicy: (params: {
    principal_id: string;
    principal_kind?: string;
    surface_kind?: string;
    surface_id?: string;
  }): Promise<t.ResultantPolicy> =>
    invoke<t.ResultantPolicy>('op_resultant_policy', { ...params }),

  /**
   * What would change if this were enabled — replayed against REAL journalled
   * history. Nothing is persisted and the simulation is not itself journalled.
   */
  simulatePolicy: (params: {
    draft_policies?: t.PolicySpec[];
    draft_links?: t.LinkSpec[];
    limit?: number;
  }): Promise<t.SimulationResult> =>
    invoke<t.SimulationResult>('op_simulate_policy', { ...params }),

  /** The decision journal, for audit. Denials are never sampled kernel-side. */
  exportDecisions: (params: {
    limit?: number;
    denials_only?: boolean;
  }): Promise<t.DecisionRecord[]> =>
    invoke<t.DecisionRecord[]>('op_export_decisions', { ...params }),

  // ── Models & providers ────────────────────────────────────────────────────
  // Served: reads on contract 0072, writes on 0083. The writes land on the
  // ADR-0101 store, not on a config file — the operator plane does not edit
  // gitignored JSON, which is the practice that store exists to end.

  listGenerators: (): Promise<t.GeneratorSpec[]> =>
    invoke<t.GeneratorSpec[]>('op_list_generators'),

  /**
   * Create or replace a generator.
   *
   * The result carries the kernel's per-key `effect`, which for generators is
   * `restart_required`: they are built once, at boot, into the provider's
   * routing table. Rendering this as a plain "Saved" would leave an operator
   * watching traffic go to a model they believe they replaced.
   */
  saveGenerator: (generator: t.GeneratorSpec, reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_save_generator', { generator, reason }),

  removeGenerator: (id: string, reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_remove_generator', { id, reason }),

  /** One real call against the live endpoint. Billed like any other. */
  testGenerator: (id: string): Promise<t.GeneratorTestResult> =>
    invoke<t.GeneratorTestResult>('op_test_generator', { id }),

  /**
   * Write-only, exactly like the Telegram bot token: the key goes in and only
   * its last four ever come back. There is deliberately no `getGeneratorKey`.
   */
  setGeneratorKey: (id: string, key: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_set_generator_key', { id, key }),

  clearGeneratorKey: (id: string, reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_clear_generator_key', { id, reason }),

  // ── Settings > Telemetry: premium TelemetryAdmin (capability `telemetry-admin`) ──

  getTelemetryConfig: (): Promise<t.TelemetryConfig> =>
    invoke<t.TelemetryConfig>('op_get_telemetry_config'),

  setTelemetryConfig: (config: t.TelemetryConfig, reason: string): Promise<t.TelemetryAck> =>
    invoke<t.TelemetryAck>('op_set_telemetry_config', { config, reason }),

  /** Write-only: the key is sent once and never returned. `reason` is mandatory. */
  setTelemetrySecretKey: (key: string, reason: string): Promise<t.TelemetryAck> =>
    invoke<t.TelemetryAck>('op_set_telemetry_secret_key', { key, reason }),

  /** The tracer DROPS what it cannot send, so this is the only way to know. */
  sendTestTrace: (): Promise<t.TestTraceResult> =>
    invoke<t.TestTraceResult>('op_send_test_trace'),

  /** Every principal this deployment has — agents, group members, policy-link
   *  targets and bound people. The console cannot derive this itself: only the
   *  kernel sees all four sources. */
  listPrincipals: (): Promise<t.PrincipalSpec[]> =>
    invoke<t.PrincipalSpec[]>('op_list_principals'),

  listIdentityBindings: (surface: string): Promise<t.IdentityBinding[]> =>
    invoke<t.IdentityBinding[]>('op_list_identity_bindings', { surface }),

  /** The whole binding travels, because the label fields are what make a row
   *  recognisable later — the id alone is not a person to anybody. */
  bindIdentity: (binding: t.IdentityBinding, reason: string): Promise<t.SaveOutcome> =>
    invoke<t.SaveOutcome>('op_bind_identity', { binding, reason }),

  unbindIdentity: (surface: string, externalId: string, reason: string): Promise<void> =>
    invoke<void>('op_unbind_identity', { surface, external_id: externalId, reason }),

  listUnboundSenders: (surface: string): Promise<t.UnboundSender[]> =>
    invoke<t.UnboundSender[]>('op_list_unbound_senders', { surface }),

  /** Drops at the ingress — never reaches a policy or a plan.
   *  `blocked: false` lifts the block, so the call is reversible without a second one. */
  blockSender: (
    surface: string,
    externalId: string,
    blocked: boolean,
    reason: string,
  ): Promise<void> =>
    invoke<void>('op_block_sender', { surface, external_id: externalId, blocked, reason }),

  getStrangerPolicy: (surface: string): Promise<t.StrangerPolicy> =>
    invoke<t.StrangerPolicy>('op_get_stranger_policy', { surface }),

  setStrangerPolicy: (policy: t.StrangerPolicy, reason: string): Promise<t.SaveOutcome> =>
    invoke<t.SaveOutcome>('op_set_stranger_policy', { policy, reason }),

  listIngressActivity: (surface: string, limit = 20): Promise<t.IngressActivityPage> =>
    invoke<t.IngressActivityPage>('op_list_ingress_activity', { surface, limit }),

  /** Classify without acting — the decision shown before it happens. */
  classifyInput: (text: string): Promise<t.ClassifiedInput> =>
    invoke<t.ClassifiedInput>('op_classify_input', { text }),

  /** Propose a plan WITHOUT starting a session. Nothing is committed. */
  proposePlan: (goal: string, answers: string[] = []): Promise<t.PlanProposalResponse> =>
    invoke<t.PlanProposalResponse>('op_propose_plan', { goal, answers }),

  submitPlan: (
    steps: t.AuthoredStep[],
    reason: string,
    dryRun = false,
  ): Promise<t.SubmitPlanResult> =>
    invoke<t.SubmitPlanResult>('op_submit_plan', { steps, reason, dry_run: dryRun }),

  // ── Kernel logs (contract 0082, operator-only) ────────────────────────────
  /** History over the kernel's retention window. */
  queryLogs: (filter: t.LogFilter = {}, afterSeq = 0, limit = 0): Promise<t.LogPage> =>
    invoke<t.LogPage>('op_query_logs', { filter, after_seq: afterSeq, limit }),
  /**
   * Start the live tail. Records arrive on the `kernel://log` event.
   *
   * `afterSeq` of 0 starts at the kernel's live edge rather than replaying the
   * window — ask for history with `queryLogs` first, then tail from the sequence
   * it returned. Calling this again REPLACES the running tail.
   */
  startLogTail: (filter: t.LogFilter = {}, afterSeq = 0): Promise<void> =>
    invoke<void>('op_start_log_tail', { filter, after_seq: afterSeq }),
  stopLogTail: (): Promise<void> => invoke<void>('op_stop_log_tail'),

  // ── Knowledge substrate (ADR-0118) ──────────────────────────────────────

  /**
   * One natural-language question → compiled AST + exact answer, or a refusal.
   * A refusal is a first-class outcome, not an error — render it as the plane
   * working (it refuses rather than guesses), with the compiled query shown
   * whenever an answer arrives.
   */
  askKnowledge: (question: string): Promise<t.AskOutcome> =>
    invoke<t.AskOutcome>('op_knowledge_ask', { question }),

  /**
   * One closed-AST query — the console's own drill-ins (entity cards, the
   * contradictions view, evidence receipts, the neighborhood graph). Internal
   * plumbing behind curated affordances; the USER-facing query surface is the
   * ask box, never a structured builder.
   */
  knowledgeQuery: (query: Partial<t.CompiledQuery>): Promise<t.KnowledgeAnswer> =>
    invoke<t.KnowledgeAnswer>('op_knowledge_query', { query }),

  /** What the substrate holds, per source surface (full-visibility numbers). */
  knowledgeOverview: (): Promise<t.SubstrateOverview> =>
    invoke<t.SubstrateOverview>('op_knowledge_overview'),

  /** The evidence-outbox items parked dead — what outbox_dead counts (ENG-1100). */
  knowledgeDeadOutbox: (sourceId = '', limit = 0): Promise<t.DeadOutboxItem[]> =>
    invoke<t.DeadOutboxItem[]>('op_knowledge_dead_outbox', { source_id: sourceId, limit }),

  /**
   * Re-queue a non-ingress source's dead outbox items once the cause is fixed:
   * one (evidenceId) or every one of the source (''). Operator-only; audited
   * server-side; an Ingress Studio source is refused (replay it there).
   */
  knowledgeReplayDeadOutbox: (sourceId: string, evidenceId = '', reason = ''): Promise<t.DeadOutboxReplayAck> =>
    invoke<t.DeadOutboxReplayAck>('op_knowledge_replay_dead_outbox', {
      source_id: sourceId, evidence_id: evidenceId, reason,
    }),

  /** Browsable entities matching a substring; names and predicates only. */
  listKnowledgeEntities: (query: string, limit = 50): Promise<t.KnowledgeEntity[]> =>
    invoke<t.KnowledgeEntity[]>('op_knowledge_entities', { query, limit }),

  /** The full agent-drafted ontology change behind an `ontology_change`
   *  approval, by the approval's object (the draft id). Operator-only. */
  getOntologyDraft: (draftId: string): Promise<t.OntologyDraftView> =>
    invoke<t.OntologyDraftView>('op_get_ontology_draft', { draft_id: draftId }),

  /** One object page (ADR-0149 D7) in one call; null when the entity is not an
   *  object of a declared table kind (the Explore card falls back). */
  getObject: (entityId: string): Promise<t.ObjectPage | null> =>
    invoke<t.ObjectPage | null>('op_get_object', { entity_id: entityId }),

  /** Characteristic versions, optionally narrowed to a kind / property (ADR-0161 D3). */
  listCharacteristics: (kind = '', property = ''): Promise<t.Characteristic[]> =>
    invoke<t.Characteristic[]>('op_list_characteristics', { kind, property }),

  /** Record a characteristic version. Operator only; it carries a core-minted
   *  command id and the reason, audited before it is recorded; the kernel
   *  answers the stored version. */
  recordCharacteristic: (characteristic: t.Characteristic, reason: string): Promise<t.Characteristic> =>
    invoke<t.Characteristic>('op_record_characteristic', { characteristic, reason }),

  /** The live ontology's declarations (ADR-0149 D2). */
  getOntology: (): Promise<t.OntologyView> => invoke<t.OntologyView>('op_get_ontology'),

  /** Classify (dryRun) or apply an ontology change. Operator only; an apply
   *  carries a core-minted command id and the reason, audited before it applies. */
  applyOntologyChange: (changeJson: string, reason: string, dryRun: boolean): Promise<t.OntologyApplyOutcome> =>
    invoke<t.OntologyApplyOutcome>('op_apply_ontology_change', {
      change_json: changeJson,
      reason,
      dry_run: dryRun,
    }),

  /** Rows the current declarations would refuse if written now. */
  listOntologyViolations: (limit = 0): Promise<t.OntologyViolationsView> =>
    invoke<t.OntologyViolationsView>('op_list_ontology_violations', { limit }),

  /** One page of the objects list (ADR-0149 D6). */
  listObjects: (input: t.ObjectsListInput): Promise<t.ObjectsList> =>
    invoke<t.ObjectsList>('op_list_objects', { input }),

  listRoleAssignments: (): Promise<t.RoleAssignment[]> =>
    invoke<t.RoleAssignment[]>('op_list_role_assignments'),

  // ── MCP servers (contract 0097) ──────────────────────────────────────────
  // The settings surface: declared config + live connection facts, and writes
  // that land on the ADR-0101 store AND the running kernel — a saved server's
  // health loop is armed immediately, so `live` here means live.

  listMCPServerConfigs: (): Promise<t.MCPServerConfig[]> =>
    invoke<t.MCPServerConfig[]>('op_list_mcp_servers'),

  saveMCPServer: (server: t.MCPServerConfig, reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_save_mcp_server', { server, reason }),

  removeMCPServer: (id: string, reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_remove_mcp_server', { id, reason }),

  /** Write-only, like a generator key: only token_configured/token_source come
   *  back. Setting a token bounces the connection so it is actually presented. */
  setMCPServerToken: (id: string, token: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_set_mcp_server_token', { id, token }),

  clearMCPServerToken: (id: string, reason: string): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_clear_mcp_server_token', { id, reason }),

  /** One ephemeral dial of the SUBMITTED spec — works before saving. */
  testMCPServer: (server: t.MCPServerConfig): Promise<t.MCPServerTestResult> =>
    invoke<t.MCPServerTestResult>('op_test_mcp_server', { server }),

  /**
   * Contract 0096: the write half of `listRoleAssignments`. The result carries
   * the kernel's per-key `effect`, which for roles is `live` — the provider
   * resolves roles per call, so the organ's next call goes to the new
   * generator. `rejected` and `shadowed` travel through for the same reason
   * saveGenerator's do.
   */
  setRoleAssignment: (
    role: t.GeneratorRole,
    generatorId: string,
    reason: string,
  ): Promise<t.ConfigWriteResult> =>
    invoke<t.ConfigWriteResult>('op_set_role_assignment', {
      role,
      generator_id: generatorId,
      reason,
    }),

  // -- The identity plane's review lane (contract 0098) ---------------------
  // Gated on the `links` capability. A read plus two mutations: the command_id
  // is generated in the Rust core, so a retry from here is a second command by
  // design (see lib/useMutation.ts) rather than a silent replay.

  /** The review inbox: unretracted proposals, highest confidence first. */
  listLinkCandidates: (namespaceId?: string, limit?: number): Promise<t.Link[]> =>
    invoke<t.Link[]>('op_links_candidates', {
      namespace_id: namespaceId ?? '',
      limit: limit ?? 0,
    }),

  /** Promote one candidate. Returns the APPENDED human row, not the candidate. */
  confirmLink: (
    linkId: string,
    reason: string,
    namespaceId?: string,
  ): Promise<t.LinkConfirmation> =>
    invoke<t.LinkConfirmation>('op_links_confirm', {
      link_id: linkId,
      reason,
      namespace_id: namespaceId ?? '',
    }),

  /**
   * The review inbox grouped by claim (contract 0109): each pair once, with its
   * readable rows and the "extend the confirmation?" flag.
   */
  listLinkPairs: (namespaceId?: string, limit?: number): Promise<t.LinkPair[]> =>
    invoke<t.LinkPair[]>('op_links_pairs', {
      namespace_id: namespaceId ?? '',
      limit: limit ?? 0,
    }),

  /** Confirm a claim: one appended human row per readable candidate row. */
  confirmLinkPair: (pair: t.LinkPairKey, reason: string): Promise<t.LinkPairConfirmation> =>
    invoke<t.LinkPairConfirmation>('op_links_confirm_pair', { pair, reason }),

  /** Reject a claim: its candidates are retracted and it is not proposed again. */
  rejectLinkPair: (pair: t.LinkPairKey, reason: string): Promise<t.LinkPairRejection> =>
    invoke<t.LinkPairRejection>('op_links_reject_pair', { pair, reason }),

  /** Reject one candidate. Stamps state + retracted_at; never a delete. */
  retractLink: (
    linkId: string,
    reason: string,
    namespaceId?: string,
  ): Promise<t.CommandAck> =>
    invoke<t.CommandAck>('op_links_retract', {
      link_id: linkId,
      reason,
      namespace_id: namespaceId ?? '',
    }),
} as const;


export type IPC = typeof ipc;

