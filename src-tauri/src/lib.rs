//! Cambrian UI — Tauri Rust core.
//!
//! This is the ONLY layer that speaks gRPC to the runtime-core (ADR-0047). It
//! owns the client-side state of record (`state`), the Operator Transport Plane
//! client (`transport`), and the Tauri command/event bridge to the webview.

pub mod accounts;
pub mod actions;
pub mod attention;
pub mod emit_coalesce;
mod ingress_studio;
pub mod integrations;
pub mod links;
pub mod logs;
pub mod metrics_setup;
pub mod notes;
pub mod oidc;
pub mod org;
pub mod pb;
pub mod policy;
pub mod setup;
pub mod skills;
pub mod state;
pub mod substrate;
mod telegram;
mod telemetry;
pub mod today;
pub mod transport;
#[cfg(all(feature = "dev-bridge", debug_assertions))]
mod dev_bridge;

use tauri::{AppHandle, State};

use policy::{
    AccessDecision, DecisionRecord, GroupSpec, IdentityBinding, IngressActivityPage, IngressSpec,
    LinkSpec, PolicyProposal, PolicySpec, PrincipalSpec, ResultantPolicy, SaveOutcome,
    SimulationResult,
    StrangerPolicy, TagSpec, UnboundSender, WriteCeiling,
};
use state::{
    AuthoredStep, ClassifiedInput, ConfigSchema, ConfigWriteResult, ConversationMessage,
    ConversationSummary,
    GeneratorSpec, GeneratorTestResult, MCPServerConfigSpec, MCPServerTestResult,
    PlanProposalResponse, RoleAssignment,
    PipelineSummary, StateOfRecord, SubmitPlanResult, ToolSummary, WatchConfigSummary,
};
use transport::{DocumentPage, DocumentSummary, MemoryQueryResult, Transport};

// ---- Command response DTOs ----------------------------------------------
//
// These exist because `invoke<T>()` on the webview side is an UNCHECKED cast:
// TypeScript believes whatever the caller declares. Returning a bare `String` or
// `bool` here while `src/ipc/types.ts` declares `{session_id}` / `{deduped}`
// therefore compiles cleanly on both sides and only fails at runtime — which is
// exactly how `createSession` came to hand back a string that destructured to
// `undefined`. Keep these shapes identical to `types.ts` (and to the proto
// messages they mirror).

#[derive(serde::Serialize)]
pub struct LoginResponse {
    pub role: String,
}

#[derive(serde::Serialize)]
pub struct CreateSessionResponse {
    pub session_id: String,
}

#[derive(serde::Serialize)]
pub struct CommandAck {
    pub deduped: bool,
}

/// ADR-0142 D11: the kernel's answer to AnswerApproval.
#[derive(serde::Serialize)]
pub struct AnswerApprovalResult {
    pub ok: bool,
    pub deduped: bool,
    pub state: String,
    pub refusal: String,
    pub standing_id: String,
}

/// ADR-0142: one standing approval, as the webview renders it.
#[derive(serde::Serialize)]
pub struct StandingApproval {
    pub id: String,
    pub action_class: String,
    pub resource: String,
    pub scope: String,
    pub beneficiary: String,
    pub granted_by: String,
    pub granted_at_unix_ms: i64,
    pub expires_at_unix_ms: i64,
    pub revoked_at_unix_ms: i64,
    pub use_count: i32,
    pub active: bool,
}

impl From<pb::StandingApprovalOp> for StandingApproval {
    fn from(s: pb::StandingApprovalOp) -> Self {
        Self {
            id: s.id,
            action_class: s.action_class,
            resource: s.resource,
            scope: s.scope,
            beneficiary: s.beneficiary,
            granted_by: s.granted_by,
            granted_at_unix_ms: s.granted_at_unix_ms,
            expires_at_unix_ms: s.expires_at_unix_ms,
            revoked_at_unix_ms: s.revoked_at_unix_ms,
            use_count: s.use_count,
            active: s.active,
        }
    }
}

#[derive(serde::Serialize)]
pub struct SavedConnection {
    pub endpoint: String,
    /// Empty for a remembered single-sign-on session.
    pub username: String,
    /// "password" | "oidc" (ADR-0142 D1).
    pub method: String,
}

// ---- Tauri command bridge (webview → core → kernel) ---------------------
//
// Each command clones the Transport out of State before awaiting, so we never
// hold the State borrow across an await point. All mutating commands carry a
// mandatory `reason` (the kernel rejects empty reasons) and a generated
// command_id (idempotency) inside the transport layer.

#[tauri::command(rename_all = "snake_case")]
async fn op_login(
    app: AppHandle,
    transport: State<'_, Transport>,
    endpoint: String,
    username: String,
    password: String,
    remember: bool,
) -> Result<LoginResponse, String> {
    let t = transport.inner().clone();
    let role = t
        .login(&app, endpoint, username, password, remember)
        .await?;
    Ok(LoginResponse { role })
}

/// The saved connection (endpoint, username) if one is in the OS keychain. The
/// password is deliberately NOT returned to the webview — `op_login_saved`
/// reconnects using the stored password without it ever crossing the IPC bridge.
#[tauri::command(rename_all = "snake_case")]
async fn op_saved_connection() -> Result<Option<SavedConnection>, String> {
    // A remembered OIDC sign-in wins: saving one clears the password one and
    // vice versa, so at most one is present. Neither secret crosses the bridge.
    if let Some((endpoint, ..)) = transport::session_auth_saved_oidc() {
        return Ok(Some(SavedConnection { endpoint, username: String::new(), method: "oidc".into() }));
    }
    Ok(Transport::saved_connection().map(|(endpoint, username, _password)| SavedConnection {
        endpoint,
        username,
        method: "password".into(),
    }))
}

/// Reconnect using what the OS keychain holds (launch auto-connect): a
/// remembered OIDC sign-in is resumed with its refresh token, a password one
/// logs in again. Fails if nothing is saved.
#[tauri::command(rename_all = "snake_case")]
async fn op_login_saved(
    app: AppHandle,
    transport: State<'_, Transport>,
) -> Result<LoginResponse, String> {
    let t = transport.inner().clone();
    if transport::session_auth_saved_oidc().is_some() {
        let role = t.login_oidc_saved(&app).await?;
        return Ok(LoginResponse { role });
    }
    let (endpoint, username, password) =
        Transport::saved_connection().ok_or_else(|| "no saved connection".to_string())?;
    let role = t.login(&app, endpoint, username, password, true).await?;
    Ok(LoginResponse { role })
}

/// ADR-0142 D1: which sign-in methods the kernel at `endpoint` offers (its
/// unauthenticated DescribeAuth). An older kernel answers "password only".
#[tauri::command(rename_all = "snake_case")]
async fn op_describe_auth(
    transport: State<'_, Transport>,
    endpoint: String,
) -> Result<transport::AuthMethods, String> {
    transport.inner().clone().describe_auth(&endpoint).await
}

/// ADR-0142 D1: sign in with the kernel's OIDC issuer — authorization code +
/// PKCE in the SYSTEM browser with a loopback redirect. Resolves when the person
/// has finished at the IdP (or the 5-minute flow times out). Tokens stay in the
/// Rust core; the webview gets the role, and the identity on `kernel://state`.
#[tauri::command(rename_all = "snake_case")]
async fn op_login_oidc(
    app: AppHandle,
    transport: State<'_, Transport>,
    endpoint: String,
    remember: bool,
) -> Result<LoginResponse, String> {
    let role = transport.inner().clone().login_oidc(&app, endpoint, remember).await?;
    Ok(LoginResponse { role })
}

/// Sign out (contract 0099 `Logout`, ADR-0130 D5): revoke the token on the
/// kernel, then tear down exactly as `op_disconnect` does. The local teardown
/// always happens; the outcome says whether the kernel also killed the token.
/// The webview offers this only when the kernel advertises `logout`.
#[tauri::command(rename_all = "snake_case")]
async fn op_logout(
    app: AppHandle,
    transport: State<'_, Transport>,
) -> Result<transport::LogoutOutcome, String> {
    let t = transport.inner().clone();
    t.logout(&app).await
}

/// Tear down the operator session (stop the feed, forget the token). The webview
/// calls this from the connection panel; reconnecting means a fresh `op_login`.
#[tauri::command(rename_all = "snake_case")]
async fn op_disconnect(app: AppHandle, transport: State<'_, Transport>) -> Result<(), String> {
    let t = transport.inner().clone();
    t.disconnect(&app).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_state(transport: State<'_, Transport>) -> Result<StateOfRecord, String> {
    let t = transport.inner().clone();
    let s = t.state.lock().await.clone();
    Ok(s)
}

#[tauri::command(rename_all = "snake_case")]
async fn op_create_session(
    transport: State<'_, Transport>,
    goal: String,
    reason: String,
) -> Result<CreateSessionResponse, String> {
    let session_id = transport
        .inner()
        .clone()
        .create_session(goal, reason)
        .await?;
    Ok(CreateSessionResponse { session_id })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_send_message(
    transport: State<'_, Transport>,
    session_id: String,
    text: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .send_message(session_id, text, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_inject_correction(
    transport: State<'_, Transport>,
    session_id: String,
    instruction: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .inject_correction(session_id, instruction, reason)
        .await?;
    Ok(CommandAck { deduped })
}

// ---- Conversations (ADR-0084 D9 OSS chat lane) -------------------------

#[tauri::command(rename_all = "snake_case")]
async fn op_open_conversation(
    transport: State<'_, Transport>,
    conversation_id: String,
    title: String,
    profile: String,
    policy: String,
    reason: String,
) -> Result<CreateSessionResponse, String> {
    let id = transport
        .inner()
        .clone()
        .open_conversation(conversation_id, title, profile, policy, reason)
        .await?;
    // Reuse the {session_id} shape as the id carrier so the webview has one id type; the
    // field is the conversation id here.
    Ok(CreateSessionResponse { session_id: id })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_send_turn(
    transport: State<'_, Transport>,
    conversation_id: String,
    text: String,
    reason: String,
) -> Result<Option<ConversationMessage>, String> {
    transport
        .inner()
        .clone()
        .send_turn(conversation_id, text, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_conversations(
    transport: State<'_, Transport>,
    limit: i32,
) -> Result<Vec<ConversationSummary>, String> {
    transport.inner().clone().list_conversations(limit).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_conversation_messages(
    transport: State<'_, Transport>,
    conversation_id: String,
    after_seq: i64,
    limit: i32,
) -> Result<Vec<ConversationMessage>, String> {
    transport
        .inner()
        .clone()
        .list_conversation_messages(conversation_id, after_seq, limit)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_close_conversation(
    transport: State<'_, Transport>,
    conversation_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .close_conversation(conversation_id, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_pause_session(
    transport: State<'_, Transport>,
    session_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .session_command(true, session_id, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_resume_session(
    transport: State<'_, Transport>,
    session_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .session_command(false, session_id, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_resolve_hitl(
    transport: State<'_, Transport>,
    intervention_id: String,
    approve: bool,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .resolve_hitl(intervention_id, approve, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_answer_approval(
    transport: State<'_, Transport>,
    id: String,
    approve: bool,
    standing: bool,
    standing_ttl_seconds: i64,
    reason: String,
) -> Result<AnswerApprovalResult, String> {
    transport
        .inner()
        .clone()
        .answer_approval(id, approve, standing, standing_ttl_seconds, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_standing_approvals(
    transport: State<'_, Transport>,
    include_inactive: bool,
) -> Result<Vec<StandingApproval>, String> {
    transport.inner().clone().list_standing_approvals(include_inactive).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_revoke_standing_approval(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().revoke_standing_approval(id, reason).await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_tool_grant(
    transport: State<'_, Transport>,
    agent_id: String,
    tool_name: String,
    granted: bool,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .set_tool_grant(agent_id, tool_name, granted, reason)
        .await?;
    Ok(CommandAck { deduped })
}

/// Ingest one document (ADR-0047 A2.4).
///
/// `content` arrives from the webview as a byte array (a JS `Uint8Array` over the
/// Tauri IPC bridge) — the webview reads the file, the core sends the bytes. It is
/// deliberately NOT a path: the webview cannot hand the kernel a filesystem path it
/// may not be able to read, and the kernel is not necessarily on this machine.
///
/// Pass `content: []` + a non-empty `text` for the text lane, or `content` + a
/// `filename` for the binary/docling lane. The kernel rejects both-or-neither.
#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
async fn op_ingest_memory(
    transport: State<'_, Transport>,
    text: String,
    content: Vec<u8>,
    filename: String,
    content_type: String,
    context: String,
    tags: Vec<String>,
    importance: f64,
    source: String,
    session_id: String,
    reason: String,
    occurred_at_unix_ms: Option<i64>,
    time_precision: Option<String>,
) -> Result<(String, bool, String, i32, Option<transport::IngestStatus>), String> {
    transport
        .inner()
        .clone()
        .ingest_memory(
            text,
            content,
            filename,
            content_type,
            context,
            tags,
            importance,
            source,
            session_id,
            reason,
            occurred_at_unix_ms,
            time_precision,
        )
        .await
}

// ---- Declared-but-unimplemented commands --------------------------------
//
// `src/ipc/client.ts` calls these, but no kernel RPC backs them yet. They
// are registered so the failure is a legible reason instead of Tauri's opaque
// "command not found", which reads like a build problem rather than a missing
// kernel capability.

/// UI-IMPL-19, resolved: the kernel exposes CloseSession as of contract 0064, so this is a
/// real command instead of a legible refusal.
#[tauri::command(rename_all = "snake_case")]
async fn op_complete_session(
    transport: State<'_, Transport>,
    session_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .close_session(session_id, reason)
        .await?;
    Ok(CommandAck { deduped })
}

/// Cancel a live run terminally (contract 0102, capability "run-cancel"). The
/// webview renders the control only when the handshake advertises the capability;
/// the kernel enforces operator-only and the mandatory reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_cancel_run(
    transport: State<'_, Transport>,
    session_id: String,
    run_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .cancel_run(session_id, run_id, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_blast_radius_preview(
    _mutation: serde_json::Value,
) -> Result<serde_json::Value, String> {
    Err(
        "not implemented: blast-radius preview needs a kernel RPC that does not \
         exist yet (UI-IMPL-29). The panel cannot show a real preview, and showing \
         an empty one would understate the blast radius"
            .into(),
    )
}

#[derive(serde::Serialize)]
pub struct FileStat {
    pub name: String,
    pub size: u64,
}

/// Stat a picked file for the ingest queue (name + size) WITHOUT reading its
/// bytes, so staging a 500 MB file costs nothing until the operator ingests.
#[tauri::command(rename_all = "snake_case")]
async fn op_stat_file(path: String) -> Result<FileStat, String> {
    let meta = std::fs::metadata(&path).map_err(|e| format!("stat {path}: {e}"))?;
    let name = std::path::Path::new(&path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());
    Ok(FileStat {
        name,
        size: meta.len(),
    })
}

/// Ingest a document the Rust core reads FROM A LOCAL PATH.
///
/// `filename` overrides the name taken from the path. It is how the operator's
/// "Keep both" reaches the kernel (ADR-0138 Amendment B1.3): the kernel keys an
/// upload by its name, so "report (2).pdf" is a second document and "report.pdf"
/// would replace the first. Absent or empty = the file's own name.
///
/// This is the file lane: the webview picks a file via the OS dialog and hands the
/// core a path, never the bytes. The core reads the file here (`fs::read`) and
/// sends the bytes to the kernel. The kernel still receives bytes, never a path —
/// it may be on another machine — so the "kernel reads no local paths" invariant
/// holds while the multi-hundred-MB file never crosses the JS/IPC boundary as a
/// number array.
#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
async fn op_ingest_file(
    transport: State<'_, Transport>,
    path: String,
    context: String,
    tags: Vec<String>,
    importance: f64,
    reason: String,
    occurred_at_unix_ms: Option<i64>,
    time_precision: Option<String>,
    filename: Option<String>,
) -> Result<(String, bool, String, i32, Option<transport::IngestStatus>), String> {
    let content = std::fs::read(&path).map_err(|e| format!("read {path}: {e}"))?;
    let filename = match filename.filter(|f| !f.trim().is_empty()) {
        Some(f) => f,
        None => std::path::Path::new(&path)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .ok_or_else(|| format!("no filename in path: {path}"))?,
    };
    let content_type = mime_from_ext(&filename);
    transport
        .inner()
        .clone()
        .ingest_memory(
            String::new(),
            content,
            filename,
            content_type,
            context,
            tags,
            importance,
            String::new(),
            String::new(),
            reason,
            occurred_at_unix_ms,
            time_precision,
        )
        .await
}

/// One document's ingest progress (contract 0111, ENG-2143). The webview polls this
/// for a large upload the kernel embeds in the background, until the state is
/// "searchable" or "failed", and only when the handshake advertises `ingest-status`.
/// `null` = no document carries the id.
#[tauri::command(rename_all = "snake_case")]
async fn op_get_ingest_status(
    transport: State<'_, Transport>,
    document_id: String,
) -> Result<Option<transport::IngestStatus>, String> {
    transport.inner().clone().get_ingest_status(document_id).await
}

/// The derivation journal (contract 0113, ENG-2139): backlog per kind, dead jobs with
/// their last error, counters. Only asked when the handshake advertises
/// `derivation-journal`.
#[tauri::command(rename_all = "snake_case")]
async fn op_get_derivation_journal(
    transport: State<'_, Transport>,
    dead_limit: i32,
) -> Result<transport::DerivationJournal, String> {
    transport.inner().clone().get_derivation_journal(dead_limit).await
}

/// Replay one failed-delivery dead letter (contract 0116, ENG-1654). Operator-only.
#[tauri::command(rename_all = "snake_case")]
async fn op_retry_watch_dead_letter(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().retry_watch_dead_letter(id, reason).await?;
    Ok(CommandAck { deduped })
}

/// Remove one dead letter (ENG-472). Operator-only, with a reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_delete_watch_dead_letter(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().delete_watch_dead_letter(id, reason).await?;
    Ok(CommandAck { deduped })
}

/// List delivery intents (contract 0118, ENG-1657); empty states = ambiguous + failed.
#[tauri::command(rename_all = "snake_case")]
async fn op_list_delivery_intents(
    transport: State<'_, Transport>,
    states: Vec<String>,
    limit: i32,
) -> Result<Vec<crate::state::DeliveryIntent>, String> {
    transport.inner().clone().list_delivery_intents(states, limit).await
}

/// List tool calls whose outcome is unknown (contract 0121, ENG-2822).
#[tauri::command(rename_all = "snake_case")]
async fn op_list_unknown_tool_calls(
    transport: State<'_, Transport>,
    limit: i32,
) -> Result<Vec<crate::state::UnknownToolCall>, String> {
    transport.inner().clone().list_unknown_tool_calls(limit).await
}

/// Resolve one unknown-outcome tool call ("took_effect" | "no_effect" | "retry").
/// Operator-only, with a reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_resolve_unknown_tool_call(
    transport: State<'_, Transport>,
    key: String,
    action: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().resolve_unknown_tool_call(key, action, reason).await?;
    Ok(CommandAck { deduped })
}

/// Resolve one ambiguous delivery intent ("confirm" | "resend"). Operator-only.
#[tauri::command(rename_all = "snake_case")]
async fn op_resolve_delivery_intent(
    transport: State<'_, Transport>,
    key: String,
    action: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().resolve_delivery_intent(key, action, reason).await?;
    Ok(CommandAck { deduped })
}

/// The sandbox Python lifecycle listing (contract 0119, ENG-2012); "" = every agent.
#[tauri::command(rename_all = "snake_case")]
async fn op_list_python_packages(
    transport: State<'_, Transport>,
    target: String,
) -> Result<crate::state::PythonPackageListing, String> {
    transport.inner().clone().list_python_packages(target).await
}

/// Remove a runtime-requested package from an agent's layer. Operator-only, with a reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_remove_python_package(
    transport: State<'_, Transport>,
    target: String,
    name: String,
    reason: String,
) -> Result<crate::state::PythonPackageAck, String> {
    transport.inner().clone().remove_python_package(target, name, reason).await
}

/// Re-run an agent's package check now (retry a failed install). Operator-only.
#[tauri::command(rename_all = "snake_case")]
async fn op_retry_python_package_install(
    transport: State<'_, Transport>,
    target: String,
    reason: String,
) -> Result<crate::state::PythonPackageAck, String> {
    transport.inner().clone().retry_python_package_install(target, reason).await
}

/// One GC pass over the sandbox Python env root. Operator-only, with a reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_prune_python_env(
    transport: State<'_, Transport>,
    reason: String,
) -> Result<crate::state::PythonGcReport, String> {
    transport.inner().clone().prune_python_env(reason).await
}

/// Requeue one dead derivation job (contract 0113). Operator-only, with a reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_requeue_derivation_job(
    transport: State<'_, Transport>,
    kind: String,
    document_id: String,
    content_digest: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .requeue_derivation_job(kind, document_id, content_digest, reason)
        .await?;
    Ok(CommandAck { deduped })
}

/// Best-effort MIME from a filename extension. Advisory only — the kernel routes
/// the chunker off the extension, not this hint.
fn mime_from_ext(filename: &str) -> String {
    let ext = std::path::Path::new(filename)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "html" | "htm" => "text/html",
        _ => "application/octet-stream",
    }
    .to_string()
}

/// Grounded, [n]-cited answer (ADR-0081). See `Transport::answer_memory`.
#[tauri::command(rename_all = "snake_case")]
async fn op_answer_memory(
    transport: State<'_, Transport>,
    query: String,
    top_k: i32,
    source: String,
    session: String,
    min_importance: f64,
) -> Result<transport::AnswerMemory, String> {
    transport
        .inner()
        .clone()
        .answer_memory(query, top_k, source, session, min_importance)
        .await
}

/// Ranked recall — evidence, not an answer. See `Transport::query_memory`.
#[tauri::command(rename_all = "snake_case")]
async fn op_query_memory(
    transport: State<'_, Transport>,
    query: String,
    top_k: i32,
    source: String,
    session: String,
    min_importance: f64,
) -> Result<MemoryQueryResult, String> {
    transport
        .inner()
        .clone()
        .query_memory(query, top_k, source, session, min_importance)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_scope(
    transport: State<'_, Transport>,
    agent_id: String,
    required_tags: Vec<String>,
    any_of_tags: Vec<String>,
    forbidden_tags: Vec<String>,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .set_scope(agent_id, required_tags, any_of_tags, forbidden_tags, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_register_mcp(
    transport: State<'_, Transport>,
    name: String,
    command: String,
    url: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .register_mcp(name, command, url, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_register_skill(
    transport: State<'_, Transport>,
    name: String,
    description: String,
    instructions: String,
    tool_grants: Vec<String>,
    scope_tags: Vec<String>,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .register_skill(
            name,
            description,
            instructions,
            tool_grants,
            scope_tags,
            reason,
        )
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_trigger_consolidation(
    transport: State<'_, Transport>,
    scope: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .trigger_consolidation(scope, reason)
        .await?;
    Ok(CommandAck { deduped })
}

/// Hot-apply numeric runtime tunables (ADR-0054). Operator-only, audited,
/// mandatory reason. See `Transport::set_runtime_config` for why partial sets
/// and unknown keys behave the way they do.
#[tauri::command(rename_all = "snake_case")]
async fn op_set_runtime_config(
    transport: State<'_, Transport>,
    params: std::collections::HashMap<String, f64>,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .set_runtime_config(params, reason)
        .await?;
    Ok(CommandAck { deduped })
}

// ── Reactive: the six watch RPCs the console never picked up ──────────────
// All on the pinned contract since the REACT-0x work; wiring needs no kernel
// change. See report.md §2b.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_watch_configs(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::state::WatchConfigFull>, String> {
    transport.inner().clone().list_watch_configs().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_register_watch(
    transport: State<'_, Transport>,
    config: crate::state::WatchConfigFull,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .register_watch(config, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_delete_watch(
    transport: State<'_, Transport>,
    watch_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .delete_watch(watch_id, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_watch_active(
    transport: State<'_, Transport>,
    watch_id: String,
    active: bool,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .set_watch_active(watch_id, active, reason)
        .await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_watch_dead_letters(
    transport: State<'_, Transport>,
    limit: i32,
) -> Result<Vec<crate::state::WatchDeadLetter>, String> {
    transport
        .inner()
        .clone()
        .list_watch_dead_letters(limit)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_watch_metrics(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::state::WatchMetrics>, String> {
    transport.inner().clone().get_watch_metrics().await
}

/// Replay the journal through a candidate config. Never executes an arm.
#[tauri::command(rename_all = "snake_case")]
async fn op_backtest_watch(
    transport: State<'_, Transport>,
    config: crate::state::WatchConfigFull,
    after_seq: u64,
) -> Result<Vec<crate::state::WatchBacktestVerdict>, String> {
    transport
        .inner()
        .clone()
        .backtest_watch(config, after_seq)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_preview_route(
    transport: State<'_, Transport>,
    task_desc: String,
    required_capabilities: Vec<String>,
    candidates: Vec<crate::state::PreviewCandidate>,
) -> Result<crate::state::PreviewRouteResult, String> {
    transport
        .inner()
        .clone()
        .preview_route(task_desc, required_capabilities, candidates)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_tools(
    transport: State<'_, Transport>,
    app: AppHandle,
) -> Result<Vec<ToolSummary>, String> {
    transport.inner().clone().list_tools(&app).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_watches(
    transport: State<'_, Transport>,
    app: AppHandle,
) -> Result<Vec<WatchConfigSummary>, String> {
    transport.inner().clone().list_watches(&app).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_node_items(
    transport: State<'_, Transport>,
    pipeline_id: String,
    node_id: String,
    limit: i32,
) -> Result<Vec<crate::state::NodeItem>, String> {
    transport.inner().clone().list_node_items(pipeline_id, node_id, limit).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_pipelines(
    transport: State<'_, Transport>,
) -> Result<Vec<PipelineSummary>, String> {
    transport.inner().clone().list_pipelines().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_pipeline(
    transport: State<'_, Transport>,
    pipeline_id: String,
    revision: Option<i32>,
) -> Result<crate::state::PipelineGraph, String> {
    transport
        .inner()
        .clone()
        .get_pipeline(pipeline_id, revision.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_validate_pipeline(
    transport: State<'_, Transport>,
    graph_json: String,
) -> Result<crate::state::PipelineValidation, String> {
    transport.inner().clone().validate_pipeline(graph_json).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_save_pipeline(
    transport: State<'_, Transport>,
    graph_json: String,
    command_id: Option<String>,
) -> Result<crate::state::PipelineSaved, String> {
    transport
        .inner()
        .clone()
        .save_pipeline(graph_json, command_id.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_transition_pipeline(
    transport: State<'_, Transport>,
    pipeline_id: String,
    revision: Option<i32>,
    to_state: String,
    command_id: Option<String>,
    reason: Option<String>,
) -> Result<crate::state::PipelineTransitioned, String> {
    transport
        .inner()
        .clone()
        .transition_pipeline(
            pipeline_id,
            revision.unwrap_or(0),
            to_state,
            command_id.unwrap_or_default(),
            reason.unwrap_or_default(),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_dry_run_pipeline(
    transport: State<'_, Transport>,
    pipeline_id: String,
    revision: Option<i32>,
    sample_limit: Option<i32>,
) -> Result<crate::state::PipelineDryRun, String> {
    transport
        .inner()
        .clone()
        .dry_run_pipeline(
            pipeline_id,
            revision.unwrap_or_default(),
            sample_limit.unwrap_or_default(),
        )
        .await
}

// ---- Access policy (ADR-0085/0086/0087) ---------------------------------
//
// The first premium UI surface. `op_explain_access` and
// `op_list_classification_tags` ride the pinned OSS contract; everything else
// rides premium's own plane over the same connection (ADR-0088). None of them is
// gated here — the kernel answers `Unimplemented` without the plugin, and the
// webview gates on the `access-policy` capability so the operator gets an empty
// state that names what to enable rather than an error.

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
async fn op_explain_access(
    transport: State<'_, Transport>,
    principal_id: String,
    principal_kind: Option<String>,
    surface_kind: Option<String>,
    surface_id: Option<String>,
    resource_kind: Option<String>,
    resource_id: Option<String>,
    tags: Option<Vec<String>>,
    effects: Option<Vec<String>>,
) -> Result<AccessDecision, String> {
    transport
        .inner()
        .clone()
        .explain_access(
            principal_id,
            principal_kind.unwrap_or_default(),
            surface_kind.unwrap_or_default(),
            surface_id.unwrap_or_default(),
            resource_kind.unwrap_or_default(),
            resource_id.unwrap_or_default(),
            tags.unwrap_or_default(),
            effects.unwrap_or_default(),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_classification_tags(
    transport: State<'_, Transport>,
) -> Result<Vec<String>, String> {
    transport.inner().clone().list_classification_tags().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_groups(transport: State<'_, Transport>) -> Result<Vec<GroupSpec>, String> {
    transport.inner().clone().list_groups().await
}

/// The vocabulary WITH closed-ness (ADR-0091). Distinct from
/// `op_list_classification_tags`, which rides the pinned OSS contract and carries
/// only the names — closed-ness is a premium concept and lives on that plane.
#[tauri::command(rename_all = "snake_case")]
async fn op_list_tags(transport: State<'_, Transport>) -> Result<Vec<TagSpec>, String> {
    transport.inner().clone().list_tags().await
}

/// The signed-in operator's own write ceiling (ENG-2161): what an upload may be
/// classified as, and whether an untagged upload would be refused.
#[tauri::command(rename_all = "snake_case")]
async fn op_get_write_ceiling(transport: State<'_, Transport>) -> Result<WriteCeiling, String> {
    transport.inner().clone().get_write_ceiling().await
}

/// Draft a policy from a description in English (ADR-0092).
///
/// This command CANNOT apply anything. It returns a proposal, and approving it
/// means the front end calling `op_save_policy` and `op_link_policy` — the same
/// commands used for hand-authored policy, so approval cannot route around a
/// validation or an audit record.
#[tauri::command(rename_all = "snake_case")]
async fn op_propose_policy(
    transport: State<'_, Transport>,
    request: String,
    simulate_limit: i32,
) -> Result<PolicyProposal, String> {
    transport
        .inner()
        .clone()
        .propose_policy(request, simulate_limit)
        .await
}

/// Enumerate ingested documents by row (contract 0070).
///
/// The read that makes labelling possible at all. Access policy acts on labels and
/// never on a document by name, so a document with no labels is not denied — it is
/// invisible to the policy model, and semantic search cannot find one because
/// "which of my documents have no labels?" has no query text. Gated in the webview
/// on the `document-listing` capability; an older kernel answers `Unimplemented`.
#[tauri::command(rename_all = "snake_case")]
async fn op_list_documents(
    transport: State<'_, Transport>,
    limit: Option<i32>,
    cursor: Option<String>,
    unlabelled_only: Option<bool>,
    id_prefix: Option<String>,
) -> Result<DocumentPage, String> {
    transport
        .inner()
        .clone()
        .list_documents(
            limit.unwrap_or(0),
            cursor.unwrap_or_default(),
            unlabelled_only.unwrap_or(false),
            id_prefix.unwrap_or_default(),
        )
        .await
}

/// Which of the operator's stored uploads an upload named `upload_name` with
/// `upload_tags` would REPLACE (contract 0100, ADR-0138 Amendment B1.3). `None` =
/// a new document. Gated in the webview on the `upload-replace` capability. The
/// kernel enforces replace-by-name whether or not this is asked: it is the UX that
/// lets the operator choose "Keep both" first, not the rule.
#[tauri::command(rename_all = "snake_case")]
async fn op_match_upload(
    transport: State<'_, Transport>,
    upload_name: String,
    upload_tags: Vec<String>,
) -> Result<Option<DocumentSummary>, String> {
    transport
        .inner()
        .clone()
        .match_upload(upload_name, upload_tags)
        .await
}

/// Apply or remove one label on a document or memory (ADR-0093).
///
/// A mandatory reason travels with it: classification changes what people can see, so
/// the audit row has to say why, not just what.
#[tauri::command(rename_all = "snake_case")]
async fn op_tag_memory(
    transport: State<'_, Transport>,
    doc_id: String,
    tag: String,
    add: bool,
    reason: String,
) -> Result<bool, String> {
    transport
        .inner()
        .clone()
        .tag_memory(doc_id, tag, add, reason)
        .await
}

// ---- Telegram ingress (ADR-0090) ------------------------------------------
//
// The token travels one way. There is no command that returns it, and none of these log
// their arguments — a console that can echo a credential leaks it to the screen, to a
// recording, and to whatever captures the log.

// ---- Today (premium TodayPlane, capability `today-queue`; ADR-0168 D9, ENG-2638) ----
//
// The signed-in person's own items. Approvals listed here are answered with
// op_answer_approval (the hub), never through this plane.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_today_items(
    transport: State<'_, Transport>,
    include_closed: bool,
) -> Result<Vec<crate::today::TodayItem>, String> {
    transport.inner().clone().today_list_items(include_closed).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_incident(transport: State<'_, Transport>, incident_id: String) -> Result<crate::today::Incident, String> {
    transport.inner().clone().today_get_incident(incident_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_ungroup_incident_item(
    transport: State<'_, Transport>,
    incident_id: String,
    item_id: String,
    reason: String,
) -> Result<crate::today::UngroupResult, String> {
    transport.inner().clone().today_ungroup_item(incident_id, item_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_close_today_item(
    transport: State<'_, Transport>,
    item_id: String,
    reason: String,
    note: String,
) -> Result<crate::today::CloseResult, String> {
    transport.inner().clone().today_close_item(item_id, reason, note).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_monitor_precision(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::today::MonitorPrecision>, String> {
    transport.inner().clone().today_list_monitor_precision().await
}

// ---- Setup checklist (ADR-0172 D8, ENG-2753) ----
//
// The setup procedures' premium planes: domain-knowledge review
// (`knowledge-review`), soft-cost confirmation (`soft-costs`) and change-log
// connection (`ingress-studio`). Each command carries a core-generated
// command_id and the person's reason.

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_list_knowledge_sets(
    transport: State<'_, Transport>,
    namespace: Option<String>,
) -> Result<Vec<crate::setup::KnowledgeSet>, String> {
    transport.inner().clone().setup_list_knowledge_sets(namespace.unwrap_or_default()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_get_knowledge_review(
    transport: State<'_, Transport>,
    namespace: Option<String>,
    set_id: String,
) -> Result<crate::setup::KnowledgeSetReview, String> {
    transport.inner().clone().setup_get_knowledge_review(namespace.unwrap_or_default(), set_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_submit_knowledge_review(
    transport: State<'_, Transport>,
    namespace: Option<String>,
    set_id: String,
    candidate_ids: Vec<String>,
    decisions: Vec<crate::setup::KnowledgeDecision>,
    reason: String,
) -> Result<crate::setup::SubmittedReview, String> {
    transport
        .inner()
        .clone()
        .setup_submit_knowledge_review(namespace.unwrap_or_default(), set_id, candidate_ids, decisions, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_list_soft_costs(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::setup::UnconfirmedCost>, String> {
    transport.inner().clone().setup_list_soft_costs().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_confirm_soft_cost(
    transport: State<'_, Transport>,
    rule_id: String,
    version: i32,
    fix: Option<crate::setup::CostFix>,
    expiry_hours: f64,
    backtest: crate::setup::CostBacktest,
    reason: String,
) -> Result<crate::setup::ConfirmedCost, String> {
    transport
        .inner()
        .clone()
        .setup_confirm_soft_cost(rule_id, version, fix, expiry_hours, backtest, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_list_metric_versions(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::metrics_setup::MetricVersion>, String> {
    transport.inner().clone().setup_list_metric_versions().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_check_metric_periods(
    transport: State<'_, Transport>,
    metric_id: String,
    version: i32,
    period_starts: Vec<String>,
    uploads: Vec<crate::metrics_setup::MetricUpload>,
) -> Result<crate::metrics_setup::MetricChecks, String> {
    transport.inner().clone().setup_check_metric_periods(metric_id, version, period_starts, uploads).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_request_metric_acceptance(
    transport: State<'_, Transport>,
    check_id: String,
    reason: String,
    expiry_hours: f64,
) -> Result<crate::metrics_setup::MetricApproval, String> {
    transport.inner().clone().setup_request_metric_acceptance(check_id, reason, expiry_hours).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_request_metric_golive(
    transport: State<'_, Transport>,
    metric_id: String,
    version: i32,
    check_ids: Vec<String>,
    expiry_hours: f64,
) -> Result<crate::metrics_setup::MetricApproval, String> {
    transport.inner().clone().setup_request_metric_golive(metric_id, version, check_ids, expiry_hours).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_list_response_times(transport: State<'_, Transport>) -> Result<crate::setup::ResponseTimes, String> {
    transport.inner().clone().setup_list_response_times().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_draft_response_time(
    transport: State<'_, Transport>,
    subject_kind: String,
    subject: String,
    value: String,
    reason: String,
) -> Result<crate::setup::ResponseTime, String> {
    transport.inner().clone().setup_draft_response_time(subject_kind, subject, value, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_confirm_response_time(
    transport: State<'_, Transport>,
    subject_kind: String,
    subject: String,
    seconds: i64,
    reason: String,
) -> Result<crate::setup::ResponseTime, String> {
    transport.inner().clone().setup_confirm_response_time(subject_kind, subject, seconds, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_reject_response_time(
    transport: State<'_, Transport>,
    subject_kind: String,
    subject: String,
    reason: String,
) -> Result<crate::setup::ResponseTime, String> {
    transport.inner().clone().setup_reject_response_time(subject_kind, subject, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_list_role_grants(transport: State<'_, Transport>) -> Result<Vec<crate::setup::RoleGrant>, String> {
    transport.inner().clone().setup_list_role_grants().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_review_role_grant(
    transport: State<'_, Transport>,
    principal_id: String,
    role: String,
    reason: String,
) -> Result<crate::setup::RoleGrant, String> {
    transport.inner().clone().setup_review_role_grant(principal_id, role, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_list_change_logs(
    transport: State<'_, Transport>,
    ingress_id: Option<String>,
) -> Result<Vec<crate::setup::ChangeLogState>, String> {
    transport.inner().clone().setup_list_change_logs(ingress_id.unwrap_or_default()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_setup_connect_change_log(
    transport: State<'_, Transport>,
    ingress_id: String,
    base_revision: i32,
    change_log_json: String,
    reason: String,
) -> Result<crate::setup::ConnectedChangeLog, String> {
    transport
        .inner()
        .clone()
        .setup_connect_change_log(ingress_id, base_revision, change_log_json, reason)
        .await
}

// ---- Decision records (premium ActionsPlane, capability `proposed-actions`; ADR-0169 D9, ENG-2697) ----
//
// Why an action was chosen, read as the signed-in person through each record's
// approval fence: a person who may not see the approved payload gets none.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_decision_records(
    transport: State<'_, Transport>,
    action_key: String,
) -> Result<Vec<crate::actions::DecisionRecord>, String> {
    transport.inner().clone().actions_list_decision_records(action_key).await
}

/// One action as the signed-in person may see it (its page, ENG-2729): an
/// Operator any action, anyone else only one the approval fence lets them see.
#[tauri::command(rename_all = "snake_case")]
async fn op_get_action(
    transport: State<'_, Transport>,
    action_key: String,
) -> Result<crate::actions::Action, String> {
    transport.inner().clone().actions_get_action(action_key).await
}

/// The action approvals waiting for the signed-in person, each with its
/// proposal's decision part, behind the same approval fence (ENG-2721).
#[tauri::command(rename_all = "snake_case")]
async fn op_list_actions_to_approve(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::actions::ActionToApprove>, String> {
    transport.inner().clone().actions_list_to_approve().await
}

// ---- Settings > Telemetry (premium TelemetryAdmin, capability `telemetry-admin`) ----
//
// The secret key travels one way, exactly like the Telegram token: no command
// returns it and none logs its arguments.

#[tauri::command(rename_all = "snake_case")]
async fn op_get_telemetry_config(
    transport: State<'_, Transport>,
) -> Result<crate::telemetry::TelemetryConfig, String> {
    transport.inner().clone().telemetry_get_config().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_telemetry_config(
    transport: State<'_, Transport>,
    config: crate::telemetry::TelemetryConfig,
    reason: String,
) -> Result<crate::telemetry::TelemetryAck, String> {
    transport.inner().clone().telemetry_set_config(config, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_telemetry_secret_key(
    transport: State<'_, Transport>,
    key: String,
    reason: String,
) -> Result<crate::telemetry::TelemetryAck, String> {
    transport.inner().clone().telemetry_set_secret_key(key, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_send_test_trace(
    transport: State<'_, Transport>,
) -> Result<crate::telemetry::TestTraceResult, String> {
    transport.inner().clone().telemetry_send_test_trace().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_status(
    transport: State<'_, Transport>,
    bot_id: Option<String>,
) -> Result<crate::telegram::TelegramStatus, String> {
    transport
        .inner()
        .clone()
        .telegram_status(bot_id.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_set_token(
    transport: State<'_, Transport>,
    token: String,
    bot_id: Option<String>,
) -> Result<crate::telegram::TelegramAck, String> {
    transport
        .inner()
        .clone()
        .telegram_set_token(bot_id.unwrap_or_default(), token)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_clear_token(
    transport: State<'_, Transport>,
    reason: String,
    bot_id: Option<String>,
) -> Result<crate::telegram::TelegramAck, String> {
    transport
        .inner()
        .clone()
        .telegram_clear_token(bot_id.unwrap_or_default(), reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_set_enabled(
    transport: State<'_, Transport>,
    enabled: bool,
    bot_id: Option<String>,
) -> Result<crate::telegram::TelegramAck, String> {
    transport
        .inner()
        .clone()
        .telegram_set_enabled(bot_id.unwrap_or_default(), enabled)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_query_logs(
    transport: State<'_, Transport>,
    filter: Option<crate::logs::LogFilter>,
    after_seq: Option<u64>,
    limit: Option<i32>,
) -> Result<crate::logs::LogPage, String> {
    transport
        .inner()
        .clone()
        .query_logs(
            filter.unwrap_or_default(),
            after_seq.unwrap_or(0),
            limit.unwrap_or(0),
        )
        .await
}

/// Start (or restart) the live tail. Records arrive on `kernel://log`.
///
/// Starting again replaces the running tail rather than adding a second one —
/// otherwise changing a filter would leave both streams emitting into the same
/// channel and the console would show a merge of two filters.
#[tauri::command(rename_all = "snake_case")]
async fn op_start_log_tail(
    app: tauri::AppHandle,
    transport: State<'_, Transport>,
    tail: State<'_, crate::logs::LogTail>,
    filter: Option<crate::logs::LogFilter>,
    after_seq: Option<u64>,
) -> Result<(), String> {
    transport.inner().clone().start_log_tail(
        app,
        tail.inner().clone(),
        filter.unwrap_or_default(),
        after_seq.unwrap_or(0),
    );
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
async fn op_stop_log_tail(tail: State<'_, crate::logs::LogTail>) -> Result<(), String> {
    tail.inner().stop();
    Ok(())
}

// ---------------------------------------------------------------------------
// Knowledge substrate (ADR-0118) — the premium query/explore plane. All four
// are request/response (nothing substrate-shaped is on the operator feed);
// the console polls nothing here — reads happen on navigation and on demand.
// The USER-facing query surface is `op_knowledge_ask` (NL → compiled AST);
// `op_knowledge_query` is internal plumbing behind curated drill-ins (entity
// cards, contradictions, receipts), never a user-facing query builder.
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
async fn op_knowledge_ask(
    transport: State<'_, Transport>,
    question: String,
) -> Result<crate::substrate::AskOutcome, String> {
    transport.inner().clone().knowledge_ask(question).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_knowledge_query(
    transport: State<'_, Transport>,
    query: crate::substrate::CompiledQuery,
) -> Result<crate::substrate::KnowledgeAnswer, String> {
    transport.inner().clone().knowledge_query(query).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_knowledge_overview(
    transport: State<'_, Transport>,
) -> Result<crate::substrate::SubstrateOverview, String> {
    transport.inner().clone().knowledge_overview().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_knowledge_dead_outbox(
    transport: State<'_, Transport>,
    source_id: Option<String>,
    limit: Option<i32>,
) -> Result<Vec<crate::substrate::DeadOutboxItem>, String> {
    transport
        .inner()
        .clone()
        .knowledge_dead_outbox(source_id.unwrap_or_default(), limit.unwrap_or(0))
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_knowledge_replay_dead_outbox(
    transport: State<'_, Transport>,
    source_id: String,
    evidence_id: String,
    reason: String,
) -> Result<crate::substrate::DeadOutboxReplayAck, String> {
    transport.inner().clone().knowledge_replay_dead_outbox(source_id, evidence_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_knowledge_entities(
    transport: State<'_, Transport>,
    query: Option<String>,
    limit: Option<i32>,
) -> Result<Vec<crate::substrate::EntityOverview>, String> {
    transport
        .inner()
        .clone()
        .knowledge_entities(query.unwrap_or_default(), limit.unwrap_or(50))
        .await
}

/// The full agent-drafted ontology change behind an `ontology_change` approval
/// (the approval's object is the draft id). Operator-only on the kernel.
#[tauri::command(rename_all = "snake_case")]
async fn op_get_ontology_draft(
    transport: State<'_, Transport>,
    draft_id: String,
) -> Result<crate::substrate::OntologyDraftView, String> {
    transport.inner().clone().ontology_draft(draft_id).await
}

/// One object page (ADR-0149 D7); `None` when the entity is not an object of a
/// declared table kind (the Explore card then falls back to the query plane).
#[tauri::command(rename_all = "snake_case")]
async fn op_get_object(
    transport: State<'_, Transport>,
    entity_id: String,
) -> Result<Option<crate::substrate::ObjectPage>, String> {
    transport.inner().clone().get_object(entity_id).await
}

/// Characteristic versions, optionally narrowed to a kind / property (ADR-0161 D3).
#[tauri::command(rename_all = "snake_case")]
async fn op_list_characteristics(
    transport: State<'_, Transport>,
    kind: Option<String>,
    property: Option<String>,
) -> Result<Vec<crate::substrate::Characteristic>, String> {
    transport.inner().clone().list_characteristics(kind.unwrap_or_default(), property.unwrap_or_default()).await
}

/// Record a characteristic version. Operator only on the kernel; it carries a
/// command id minted in the core and a reason, audited before it is recorded.
#[tauri::command(rename_all = "snake_case")]
async fn op_record_characteristic(
    transport: State<'_, Transport>,
    characteristic: crate::substrate::Characteristic,
    reason: String,
) -> Result<crate::substrate::Characteristic, String> {
    transport.inner().clone().record_characteristic(characteristic, reason).await
}

/// The live ontology's current declarations (ADR-0149 D2; ENG-1395).
#[tauri::command(rename_all = "snake_case")]
async fn op_get_ontology(transport: State<'_, Transport>) -> Result<crate::substrate::OntologyView, String> {
    transport.inner().clone().get_ontology().await
}

/// Classify (dry_run) or apply an ontology change. Operator only on the
/// kernel; an apply carries a command id minted in the core and a reason.
#[tauri::command(rename_all = "snake_case")]
async fn op_apply_ontology_change(
    transport: State<'_, Transport>,
    change_json: String,
    reason: String,
    dry_run: bool,
) -> Result<crate::substrate::OntologyApplyOutcome, String> {
    transport.inner().clone().apply_ontology_change(change_json, reason, dry_run).await
}

/// Rows the current declarations would refuse if written now (ADR-0149 D2).
#[tauri::command(rename_all = "snake_case")]
async fn op_list_ontology_violations(
    transport: State<'_, Transport>,
    limit: Option<i32>,
) -> Result<crate::substrate::OntologyViolationsView, String> {
    transport.inner().clone().ontology_violations(limit.unwrap_or(0)).await
}

/// One page of the objects list (ADR-0149 D6).
#[tauri::command(rename_all = "snake_case")]
async fn op_list_objects(
    transport: State<'_, Transport>,
    input: crate::substrate::ObjectsListInput,
) -> Result<crate::substrate::ObjectsList, String> {
    transport.inner().clone().list_objects(input).await
}

// ── Ingress Studio (ADR-0112 §13) ──
// Thin pass-throughs; every rule lives kernel-side. `op_studio_set_credential`
// follows the write-only discipline: the value crosses these functions and is
// never retained, echoed, or logged.

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_create_ingress(
    transport: State<'_, Transport>,
    ingress_id: String,
    display_name: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_create_ingress(ingress_id, display_name).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_list_ingresses(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::ingress_studio::StudioIngress>, String> {
    transport.inner().clone().studio_list_ingresses().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_get_ingress(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<crate::ingress_studio::StudioStatus, String> {
    transport.inner().clone().studio_get_ingress(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_lifecycle(
    transport: State<'_, Transport>,
    verb: String,
    ingress_id: String,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_lifecycle(verb, ingress_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_arm(
    transport: State<'_, Transport>,
    ingress_id: String,
    transport_revision: i32,
    mapping_revision: i32,
    history_transport_revision: Option<i32>,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport
        .inner()
        .clone()
        .studio_arm(
            ingress_id,
            transport_revision,
            mapping_revision,
            history_transport_revision.unwrap_or(0),
            reason,
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_rollback(
    transport: State<'_, Transport>,
    ingress_id: String,
    release_id: String,
    reason: String,
    resume: bool,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_rollback(ingress_id, release_id, reason, resume).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_save_spec(
    transport: State<'_, Transport>,
    kind: String,
    ingress_id: String,
    spec_json: String,
) -> Result<crate::ingress_studio::StudioSaveResult, String> {
    transport.inner().clone().studio_save_spec(kind, ingress_id, spec_json).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_get_revision(
    transport: State<'_, Transport>,
    kind: String,
    ingress_id: String,
    revision: i32,
) -> Result<crate::ingress_studio::StudioSpec, String> {
    transport.inner().clone().studio_get_revision(kind, ingress_id, revision).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_diff_mapping(
    transport: State<'_, Transport>,
    ingress_id: String,
    from_revision: i32,
    to_revision: i32,
) -> Result<crate::ingress_studio::StudioDiff, String> {
    transport.inner().clone().studio_diff_mapping(ingress_id, from_revision, to_revision).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_draft_mapping(
    transport: State<'_, Transport>,
    ingress_id: String,
    guidance: String,
    base_spec_json: Option<String>,
) -> Result<crate::ingress_studio::StudioDraft, String> {
    transport
        .inner()
        .clone()
        .studio_draft_mapping(ingress_id, guidance, base_spec_json.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_capture_status(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<crate::ingress_studio::StudioCaptureStatus, String> {
    transport.inner().clone().studio_capture_status(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_start_discovery(
    transport: State<'_, Transport>,
    ingress_id: String,
    intent: String,
    endpoint: String,
) -> Result<crate::ingress_studio::DiscoverySession, String> {
    transport.inner().clone().studio_start_discovery(ingress_id, intent, endpoint).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_get_discovery(
    transport: State<'_, Transport>,
    ingress_id: String,
    session_id: String,
) -> Result<crate::ingress_studio::DiscoverySession, String> {
    transport.inner().clone().studio_get_discovery(ingress_id, session_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_answer_discovery(
    transport: State<'_, Transport>,
    ingress_id: String,
    session_id: String,
    question_id: String,
    answer: String,
    expected_version: i32,
    proposal_revision: i32,
    idempotency_key: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport
        .inner()
        .clone()
        .studio_answer_discovery(
            ingress_id,
            session_id,
            question_id,
            answer,
            expected_version,
            proposal_revision,
            idempotency_key,
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_approve_origin(
    transport: State<'_, Transport>,
    ingress_id: String,
    session_id: String,
    scheme: String,
    host: String,
    port: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport
        .inner()
        .clone()
        .studio_approve_origin(ingress_id, session_id, scheme, host, port)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_accept_discovery(
    transport: State<'_, Transport>,
    ingress_id: String,
    session_id: String,
) -> Result<crate::ingress_studio::StudioSaveResult, String> {
    transport.inner().clone().studio_accept_discovery(ingress_id, session_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_comment_discovery(
    transport: State<'_, Transport>,
    ingress_id: String,
    session_id: String,
    comment: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_comment_discovery(ingress_id, session_id, comment).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_capture_samples(
    transport: State<'_, Transport>,
    ingress_id: String,
    limit: i32,
) -> Result<crate::ingress_studio::StudioCaptureSamples, String> {
    transport.inner().clone().studio_capture_samples(ingress_id, limit).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_preview(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<Vec<crate::ingress_studio::StudioPreviewEntry>, String> {
    transport.inner().clone().studio_preview(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_shadow_reprocess(
    transport: State<'_, Transport>,
    ingress_id: String,
    mapping_revision: i32,
    limit: i32,
) -> Result<String, String> {
    transport.inner().clone().studio_shadow_reprocess(ingress_id, mapping_revision, limit).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_promote_repair(
    transport: State<'_, Transport>,
    ingress_id: String,
    mapping_revision: i32,
    limit: i32,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_promote_repair(ingress_id, mapping_revision, limit, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_set_history_lane(
    transport: State<'_, Transport>,
    ingress_id: String,
    history_transport_revision: i32,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_set_history_lane(ingress_id, history_transport_revision, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_start_backfill(
    transport: State<'_, Transport>,
    ingress_id: String,
    from: String,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_start_backfill(ingress_id, from, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_get_backfill(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<crate::ingress_studio::StudioBackfillStatus, String> {
    transport.inner().clone().studio_get_backfill(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_cancel_backfill(
    transport: State<'_, Transport>,
    ingress_id: String,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_cancel_backfill(ingress_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_list_gaps(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<Vec<crate::ingress_studio::StudioGap>, String> {
    transport.inner().clone().studio_list_gaps(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_list_coverage(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<crate::ingress_studio::StudioCoverage, String> {
    transport.inner().clone().studio_list_coverage(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_confirm_coverage(
    transport: State<'_, Transport>,
    ingress_id: String,
    corrections: Vec<crate::ingress_studio::StudioCoverageEntry>,
    reason: String,
) -> Result<crate::ingress_studio::StudioCoverage, String> {
    transport.inner().clone().studio_confirm_coverage(ingress_id, corrections, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_get_repair(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<crate::ingress_studio::StudioRepairStatus, String> {
    transport.inner().clone().studio_get_repair(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_set_credential(
    transport: State<'_, Transport>,
    ingress_id: String,
    name: String,
    value: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_set_credential(ingress_id, name, value).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_clear_credential(
    transport: State<'_, Transport>,
    ingress_id: String,
    name: String,
    reason: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_clear_credential(ingress_id, name, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_set_egress_policy(
    transport: State<'_, Transport>,
    ingress_id: String,
    policy_json: String,
) -> Result<crate::ingress_studio::StudioAck, String> {
    transport.inner().clone().studio_set_egress_policy(ingress_id, policy_json).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_replay_dead_deliveries(
    transport: State<'_, Transport>,
    ingress_id: String,
    evidence_id: String,
    reason: String,
) -> Result<crate::ingress_studio::StudioReplayAck, String> {
    transport.inner().clone().studio_replay_dead_deliveries(ingress_id, evidence_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_studio_delivery_failures(
    transport: State<'_, Transport>,
    ingress_id: String,
) -> Result<Vec<crate::ingress_studio::StudioFailure>, String> {
    transport.inner().clone().studio_delivery_failures(ingress_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_list_bots(
    transport: State<'_, Transport>,
) -> Result<Vec<crate::telegram::TelegramBot>, String> {
    transport.inner().clone().telegram_list_bots().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_add_bot(
    transport: State<'_, Transport>,
    id: String,
    label: String,
    token: String,
) -> Result<crate::telegram::TelegramAck, String> {
    transport.inner().clone().telegram_add_bot(id, label, token).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_telegram_remove_bot(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<crate::telegram::TelegramAck, String> {
    transport.inner().clone().telegram_remove_bot(id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_ingresses(transport: State<'_, Transport>) -> Result<Vec<IngressSpec>, String> {
    transport.inner().clone().list_ingresses().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_register_ingress(
    transport: State<'_, Transport>,
    ingress: IngressSpec,
) -> Result<SaveOutcome, String> {
    transport.inner().clone().register_ingress(ingress).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_deregister_ingress(
    transport: State<'_, Transport>,
    agent_id: String,
) -> Result<(), String> {
    transport.inner().clone().deregister_ingress(agent_id).await
}

// ── Identity bindings + ingress activity (contract 0077) ────────────────────
//
// These were declared on the webview client but never bridged, so every panel
// built on them rendered its "this kernel does not report that" branch against a
// kernel that does. The RPCs have been served since 0077.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_principals(
    transport: State<'_, Transport>,
) -> Result<Vec<PrincipalSpec>, String> {
    transport.inner().clone().list_principals().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_identity_bindings(
    transport: State<'_, Transport>,
    surface: String,
) -> Result<Vec<IdentityBinding>, String> {
    transport.inner().clone().list_identity_bindings(surface).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_bind_identity(
    transport: State<'_, Transport>,
    binding: IdentityBinding,
    reason: String,
) -> Result<SaveOutcome, String> {
    transport.inner().clone().bind_identity(binding, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_unbind_identity(
    transport: State<'_, Transport>,
    surface: String,
    external_id: String,
    reason: String,
) -> Result<(), String> {
    transport
        .inner()
        .clone()
        .unbind_identity(surface, external_id, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_unbound_senders(
    transport: State<'_, Transport>,
    surface: String,
) -> Result<Vec<UnboundSender>, String> {
    transport.inner().clone().list_unbound_senders(surface).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_block_sender(
    transport: State<'_, Transport>,
    surface: String,
    external_id: String,
    blocked: bool,
    reason: String,
) -> Result<(), String> {
    transport
        .inner()
        .clone()
        .block_sender(surface, external_id, blocked, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_stranger_policy(
    transport: State<'_, Transport>,
    surface: String,
) -> Result<StrangerPolicy, String> {
    transport.inner().clone().get_stranger_policy(surface).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_stranger_policy(
    transport: State<'_, Transport>,
    policy: StrangerPolicy,
    reason: String,
) -> Result<SaveOutcome, String> {
    transport.inner().clone().set_stranger_policy(policy, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_ingress_activity(
    transport: State<'_, Transport>,
    surface: String,
    limit: i32,
) -> Result<IngressActivityPage, String> {
    transport.inner().clone().list_ingress_activity(surface, limit).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_save_group(
    transport: State<'_, Transport>,
    group: GroupSpec,
) -> Result<SaveOutcome, String> {
    transport.inner().clone().save_group(group).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_delete_group(transport: State<'_, Transport>, id: String) -> Result<(), String> {
    transport.inner().clone().delete_group(id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_policies(transport: State<'_, Transport>) -> Result<Vec<PolicySpec>, String> {
    transport.inner().clone().list_policies().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_save_policy(
    transport: State<'_, Transport>,
    policy: PolicySpec,
) -> Result<SaveOutcome, String> {
    transport.inner().clone().save_policy(policy).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_delete_policy(transport: State<'_, Transport>, id: String) -> Result<(), String> {
    transport.inner().clone().delete_policy(id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_links(transport: State<'_, Transport>) -> Result<Vec<LinkSpec>, String> {
    transport.inner().clone().list_links().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_link_policy(transport: State<'_, Transport>, link: LinkSpec) -> Result<(), String> {
    transport.inner().clone().link_policy(link).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_unlink_policy(
    transport: State<'_, Transport>,
    policy_id: String,
    container_kind: String,
    target_id: String,
) -> Result<(), String> {
    transport
        .inner()
        .clone()
        .unlink_policy(policy_id, container_kind, target_id)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_resultant_policy(
    transport: State<'_, Transport>,
    principal_id: String,
    principal_kind: Option<String>,
    surface_kind: Option<String>,
    surface_id: Option<String>,
) -> Result<ResultantPolicy, String> {
    transport
        .inner()
        .clone()
        .resultant_policy(
            principal_id,
            principal_kind.unwrap_or_default(),
            surface_kind.unwrap_or_default(),
            surface_id.unwrap_or_default(),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_simulate_policy(
    transport: State<'_, Transport>,
    draft_policies: Option<Vec<PolicySpec>>,
    draft_links: Option<Vec<LinkSpec>>,
    limit: Option<i32>,
) -> Result<SimulationResult, String> {
    transport
        .inner()
        .clone()
        .simulate_policy(
            draft_policies.unwrap_or_default(),
            draft_links.unwrap_or_default(),
            limit.unwrap_or(0),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_export_decisions(
    transport: State<'_, Transport>,
    limit: Option<i32>,
    denials_only: Option<bool>,
) -> Result<Vec<DecisionRecord>, String> {
    transport
        .inner()
        .clone()
        .export_decisions(limit.unwrap_or(0), denials_only.unwrap_or(false))
        .await
}

// ---- Contract 0072-0076: the surfaces the console could not reach -----------
//
// The webview never speaks gRPC: every call crosses this boundary as a Tauri
// command into `transport.rs`. Vendoring the proto gives the Rust core the
// TYPES; without a command here the TS client's `invoke` fails with "command not
// found" and the screen renders its honest-degradation copy -- which reads as
// "the kernel does not serve this" even when the kernel serves it perfectly.
//
// None of these is capability-gated here. The kernel answers `Unimplemented`
// when a source is not wired, and the webview gates on the handshake, so the
// operator gets an empty state that names what to enable rather than an error.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_generators(transport: State<'_, Transport>) -> Result<Vec<GeneratorSpec>, String> {
    transport.inner().clone().list_generators().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_role_assignments(
    transport: State<'_, Transport>,
) -> Result<Vec<RoleAssignment>, String> {
    transport.inner().clone().list_role_assignments().await
}

// ── MCP servers (contract 0097) ──────────────────────────────────────────────

#[tauri::command(rename_all = "snake_case")]
async fn op_list_mcp_servers(
    transport: State<'_, Transport>,
) -> Result<Vec<MCPServerConfigSpec>, String> {
    transport.inner().clone().list_mcp_servers().await
}

/// Create or replace an MCP server. The kernel arms it LIVE — no restart.
#[tauri::command(rename_all = "snake_case")]
async fn op_save_mcp_server(
    transport: State<'_, Transport>,
    server: MCPServerConfigSpec,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().save_mcp_server(server, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_remove_mcp_server(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().remove_mcp_server(id, reason).await
}

/// Write-only, exactly like a generator key.
#[tauri::command(rename_all = "snake_case")]
async fn op_set_mcp_server_token(
    transport: State<'_, Transport>,
    id: String,
    token: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().set_mcp_server_token(id, token).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_clear_mcp_server_token(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().clear_mcp_server_token(id, reason).await
}

/// One ephemeral connection against a possibly-unsaved spec.
#[tauri::command(rename_all = "snake_case")]
async fn op_test_mcp_server(
    transport: State<'_, Transport>,
    server: MCPServerConfigSpec,
) -> Result<MCPServerTestResult, String> {
    transport.inner().clone().test_mcp_server(server).await
}

/// Contract 0096: bind a system organ to the generator that serves it.
///
/// The TS client has called this since the RoleMap grid was built; nothing
/// served it, so clicking a radio produced `Command op_set_role_assignment not
/// found` -- the same missing-bridge failure op_save_generator once had.
#[tauri::command(rename_all = "snake_case")]
async fn op_set_role_assignment(
    transport: State<'_, Transport>,
    role: String,
    generator_id: String,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport
        .inner()
        .clone()
        .set_role_assignment(role, generator_id, reason)
        .await
}

/// One real call against the live endpoint.
///
/// A failed probe is a SUCCESSFUL command carrying `reachable: false` -- the
/// operator asked "does this work?" and got an answer. Surfacing it as an error
/// would make a working diagnostic look like a broken console.
#[tauri::command(rename_all = "snake_case")]
async fn op_test_generator(
    transport: State<'_, Transport>,
    id: String,
) -> Result<GeneratorTestResult, String> {
    transport.inner().clone().test_generator(id).await
}

/// Contract 0083: create or replace a generator.
///
/// The TS client has called this since the panes were built; nothing served it,
/// so a Save produced `Command op_save_generator not found` -- a console error
/// for a missing bridge, which reads to an operator like a broken kernel.
#[tauri::command(rename_all = "snake_case")]
async fn op_save_generator(
    transport: State<'_, Transport>,
    generator: GeneratorSpec,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().save_generator(generator, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_remove_generator(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().remove_generator(id, reason).await
}

/// Write-only, exactly like the Telegram bot token: the key goes in and only its
/// last four ever come back. There is deliberately no getter anywhere.
#[tauri::command(rename_all = "snake_case")]
async fn op_set_generator_key(
    transport: State<'_, Transport>,
    id: String,
    key: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().set_generator_key(id, key).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_clear_generator_key(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().clear_generator_key(id, reason).await
}

/// Remove stored config overrides (DeleteConfig) -- the console's "revert to
/// file" (ADR-0101 D8). Mutating: command_id generated in the transport, reason
/// mandatory, Operator-only kernel-side.
#[tauri::command(rename_all = "snake_case")]
async fn op_delete_config(
    transport: State<'_, Transport>,
    keys: Vec<String>,
    reason: String,
) -> Result<ConfigWriteResult, String> {
    transport.inner().clone().delete_config(keys, reason).await
}

/// The read half of the runtime-config surface.
///
/// `value_source` is what it exists for: it names the layer supplying each key,
/// so a field pinned by an environment variable renders read-only NAMING the pin
/// instead of accepting a write that silently does nothing.
#[tauri::command(rename_all = "snake_case")]
async fn op_get_config_schema(transport: State<'_, Transport>) -> Result<ConfigSchema, String> {
    transport.inner().clone().get_config_schema().await
}

/// Classify a typed sentence WITHOUT acting on it.
///
/// The classification is one of FIVE values (chat | plan | ingest | watch |
/// clarification) and is passed through verbatim. `ingest` in particular must
/// not be collapsed into another: it WRITES to memory, so rendering it as a read
/// makes an operator approve a write believing they approved a question.
#[tauri::command(rename_all = "snake_case")]
async fn op_classify_input(
    transport: State<'_, Transport>,
    text: String,
) -> Result<ClassifiedInput, String> {
    transport.inner().clone().classify_input(text).await
}

/// Propose a plan without committing to one: no session, no plan, no spend.
#[tauri::command(rename_all = "snake_case")]
async fn op_propose_plan(
    transport: State<'_, Transport>,
    goal: String,
    answers: Option<Vec<String>>,
) -> Result<PlanProposalResponse, String> {
    transport
        .inner()
        .clone()
        .propose_plan(goal, answers.unwrap_or_default())
        .await
}

/// Run an operator-authored plan, or validate one with `dry_run`.
#[tauri::command(rename_all = "snake_case")]
async fn op_submit_plan(
    transport: State<'_, Transport>,
    steps: Vec<AuthoredStep>,
    reason: String,
    dry_run: Option<bool>,
) -> Result<SubmitPlanResult, String> {
    transport
        .inner()
        .clone()
        .submit_plan(steps, reason, dry_run.unwrap_or(false))
        .await
}

// ---- The identity plane's review lane (contract 0098) ---------------------
//
// `ListLinkCandidates` is a plain read. The two mutations carry the operator's
// reason across the bridge and nothing else: the `command_id` is generated in
// `links.rs`, because a webview-chosen key would make a double-click
// indistinguishable from a deliberate resend.

#[tauri::command(rename_all = "snake_case")]
async fn op_links_candidates(
    transport: State<'_, Transport>,
    namespace_id: Option<String>,
    limit: Option<i32>,
) -> Result<Vec<crate::links::Link>, String> {
    transport
        .inner()
        .clone()
        .list_link_candidates(namespace_id.unwrap_or_default(), limit.unwrap_or(0))
        .await
}

/// Promote one candidate. The returned link is the APPENDED human-mechanism row,
/// not the candidate that was confirmed -- see `links.rs`.
#[tauri::command(rename_all = "snake_case")]
async fn op_links_confirm(
    transport: State<'_, Transport>,
    link_id: String,
    reason: String,
    namespace_id: Option<String>,
) -> Result<crate::links::LinkConfirmation, String> {
    transport
        .inner()
        .clone()
        .confirm_link(link_id, reason, namespace_id.unwrap_or_default())
        .await
}

/// The review inbox grouped by claim (contract 0109): each pair once, with the
/// "already confirmed via another source; extend?" flag.
#[tauri::command(rename_all = "snake_case")]
async fn op_links_pairs(
    transport: State<'_, Transport>,
    namespace_id: Option<String>,
    limit: Option<i32>,
) -> Result<Vec<crate::links::LinkPair>, String> {
    transport
        .inner()
        .clone()
        .list_link_pairs(namespace_id.unwrap_or_default(), limit.unwrap_or(0))
        .await
}

/// Confirm a claim: one appended confirmation per readable candidate row.
#[tauri::command(rename_all = "snake_case")]
async fn op_links_confirm_pair(
    transport: State<'_, Transport>,
    pair: crate::links::LinkPairKey,
    reason: String,
) -> Result<crate::links::LinkPairConfirmation, String> {
    transport.inner().clone().confirm_link_pair(pair, reason).await
}

/// Reject a claim: its readable candidates are retracted, and it is not proposed again.
#[tauri::command(rename_all = "snake_case")]
async fn op_links_reject_pair(
    transport: State<'_, Transport>,
    pair: crate::links::LinkPairKey,
    reason: String,
) -> Result<crate::links::LinkPairRejection, String> {
    transport.inner().clone().reject_link_pair(pair, reason).await
}

/// Reject one candidate. Stamps state + retracted_at; never a delete.
#[tauri::command(rename_all = "snake_case")]
async fn op_links_retract(
    transport: State<'_, Transport>,
    link_id: String,
    reason: String,
    namespace_id: Option<String>,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .retract_link(link_id, reason, namespace_id.unwrap_or_default())
        .await?;
    Ok(CommandAck { deduped })
}


// -- ADR-0139 D13/D14 + skill grants (contract 0101) --------------------------
//
// Skill lifecycle, per-agent skill grants and principal memory notes. Plain
// OperatorConsole RPCs; every mutation's command_id is generated in skills.rs /
// notes.rs, never by the webview, and carries the caller's mandatory reason.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_skills_full(
    transport: State<'_, Transport>,
    include_archived: Option<bool>,
) -> Result<Vec<skills::SkillRecord>, String> {
    transport.inner().clone().list_skills_full(include_archived.unwrap_or(false)).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_skill_proposals(
    transport: State<'_, Transport>,
    state: Option<String>,
    skill_name: Option<String>,
) -> Result<Vec<skills::SkillProposal>, String> {
    transport
        .inner()
        .clone()
        .list_skill_proposals(state.unwrap_or_default(), skill_name.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_decide_skill_proposal(
    transport: State<'_, Transport>,
    proposal_id: String,
    approve: bool,
    lock_after_approve: Option<bool>,
    reason: String,
) -> Result<skills::SkillProposalDecision, String> {
    transport
        .inner()
        .clone()
        .decide_skill_proposal(proposal_id, approve, lock_after_approve.unwrap_or(false), reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_skill_lock(
    transport: State<'_, Transport>,
    skill_name: String,
    locked: bool,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().set_skill_lock(skill_name, locked, reason).await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_skill_ledger(
    transport: State<'_, Transport>,
    skill_name: Option<String>,
) -> Result<Vec<skills::SkillLedgerEntry>, String> {
    transport.inner().clone().list_skill_ledger(skill_name.unwrap_or_default()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_rollback_skill(
    transport: State<'_, Transport>,
    skill_name: String,
    ledger_entry_id: String,
    reason: String,
) -> Result<skills::SkillRollback, String> {
    transport.inner().clone().rollback_skill(skill_name, ledger_entry_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_skill_grants(
    transport: State<'_, Transport>,
    agent_id: Option<String>,
    skill_name: Option<String>,
    include_revoked: Option<bool>,
    request_state: Option<String>,
) -> Result<skills::SkillGrants, String> {
    transport
        .inner()
        .clone()
        .list_skill_grants(
            agent_id.unwrap_or_default(),
            skill_name.unwrap_or_default(),
            include_revoked.unwrap_or(false),
            request_state.unwrap_or_default(),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_grant_skill(
    transport: State<'_, Transport>,
    agent_id: String,
    skill_name: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().grant_skill(agent_id, skill_name, reason).await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_revoke_skill_grant(
    transport: State<'_, Transport>,
    agent_id: String,
    skill_name: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().revoke_skill_grant(agent_id, skill_name, reason).await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_memory_notes(
    transport: State<'_, Transport>,
    scope: Option<String>,
    owner_id: Option<String>,
) -> Result<Vec<notes::NotesSummary>, String> {
    transport
        .inner()
        .clone()
        .list_memory_notes(scope.unwrap_or_default(), owner_id.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_memory_notes(
    transport: State<'_, Transport>,
    scope: String,
    owner_id: String,
) -> Result<notes::NotesDocument, String> {
    transport.inner().clone().get_memory_notes(scope, owner_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_memory_notes(
    transport: State<'_, Transport>,
    scope: String,
    owner_id: String,
    content: String,
    if_match: Option<String>,
    override_injection_flag: Option<bool>,
    reason: String,
) -> Result<notes::NotesWriteResult, String> {
    transport
        .inner()
        .clone()
        .set_memory_notes(
            scope,
            owner_id,
            content,
            if_match.unwrap_or_default(),
            override_injection_flag.unwrap_or(false),
            reason,
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_delete_memory_notes(
    transport: State<'_, Transport>,
    scope: String,
    owner_id: String,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport.inner().clone().delete_memory_notes(scope, owner_id, reason).await?;
    Ok(CommandAck { deduped })
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_memory_notes_budget(
    transport: State<'_, Transport>,
    scope: String,
    owner_id: Option<String>,
    budget_chars: i32,
    clear_override: Option<bool>,
    reason: String,
) -> Result<CommandAck, String> {
    let deduped = transport
        .inner()
        .clone()
        .set_memory_notes_budget(
            scope,
            owner_id.unwrap_or_default(),
            budget_chars,
            clear_override.unwrap_or(false),
            reason,
        )
        .await?;
    Ok(CommandAck { deduped })
}


// -- Integrations (capability "integrations"; integrations.rs) -----------------
// Secrets travel webview -> core -> kernel only; nothing returns one.

#[tauri::command(rename_all = "snake_case")]
async fn op_list_integration_catalog(
    transport: State<'_, Transport>,
) -> Result<integrations::IntegrationCatalog, String> {
    transport.inner().clone().list_integration_catalog().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_integrations(transport: State<'_, Transport>) -> Result<integrations::Integrations, String> {
    transport.inner().clone().list_integrations().await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
async fn op_install_integration(
    transport: State<'_, Transport>,
    catalog_id: Option<String>,
    id: Option<String>,
    settings: Option<std::collections::HashMap<String, String>>,
    secrets: Option<std::collections::HashMap<String, String>>,
    enabled: bool,
    custom: Option<integrations::IntegrationCustomSpec>,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport
        .inner()
        .clone()
        .install_integration(
            catalog_id.unwrap_or_default(),
            id.unwrap_or_default(),
            settings.unwrap_or_default(),
            secrets.unwrap_or_default(),
            enabled,
            custom,
            reason,
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_update_integration(
    transport: State<'_, Transport>,
    id: String,
    settings: std::collections::HashMap<String, String>,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().update_integration(id, settings, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_integration_secret(
    transport: State<'_, Transport>,
    id: String,
    name: String,
    value: String,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().set_integration_secret(id, name, value, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_clear_integration_secret(
    transport: State<'_, Transport>,
    id: String,
    name: String,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().clear_integration_secret(id, name, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_integration_enabled(
    transport: State<'_, Transport>,
    id: String,
    enabled: bool,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().set_integration_enabled(id, enabled, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_test_integration(
    transport: State<'_, Transport>,
    id: String,
    call_probe: Option<bool>,
) -> Result<integrations::IntegrationTestResult, String> {
    transport.inner().clone().test_integration(id, call_probe.unwrap_or(false)).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_remove_integration(
    transport: State<'_, Transport>,
    id: String,
    keep_secrets: Option<bool>,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().remove_integration(id, keep_secrets.unwrap_or(false), reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_integration_trust_tier(
    transport: State<'_, Transport>,
    id: String,
    trust_tier: String,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().set_integration_trust_tier(id, trust_tier, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_revert_integration_to_file(
    transport: State<'_, Transport>,
    id: String,
    reason: String,
) -> Result<integrations::IntegrationMutation, String> {
    transport.inner().clone().revert_integration_to_file(id, reason).await
}

// -- Accounts (premium plane AccountsAdmin, capability "accounts"; accounts.rs) --
// ADR-0141. The sign-in start URL is opened in the SYSTEM browser here and
// never returned to the webview; no message carries a token.


// ---- ADR-0142 stage 2: the org-directory plane (src/org.rs) ---------------
// Capability `org-directory`. The messages are the generated proto types
// (serde-derived in build.rs). A SCIM bearer crosses ONCE, in the create/rotate
// answer, for the show-once dialog.

#[tauri::command(rename_all = "snake_case")]
async fn op_org_list_units(
    transport: State<'_, Transport>,
) -> Result<Vec<pb::org::OrgUnit>, String> {
    transport.inner().clone().list_org_units().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_list_people(
    transport: State<'_, Transport>,
    unit_id: String, query: String, include_inactive: bool,
) -> Result<Vec<pb::org::OrgPerson>, String> {
    transport.inner().clone().list_org_people(unit_id, query, include_inactive).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_list_directory_groups(
    transport: State<'_, Transport>,
) -> Result<Vec<pb::org::DirectoryGroup>, String> {
    transport.inner().clone().list_directory_groups().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_get_chain(
    transport: State<'_, Transport>,
    principal_id: String,
) -> Result<pb::org::OrgChain, String> {
    transport.inner().clone().get_org_chain(principal_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_list_mapping_rules(
    transport: State<'_, Transport>,
) -> Result<Vec<pb::org::MappingRule>, String> {
    transport.inner().clone().list_mapping_rules().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_preview_mapping_rules(
    transport: State<'_, Transport>,
    upsert: Option<pb::org::MappingRule>, delete_id: String,
) -> Result<pb::org::MappingReport, String> {
    transport.inner().clone().preview_mapping_rules(upsert, delete_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_get_approval_settings(
    transport: State<'_, Transport>,
) -> Result<pb::org::ApprovalSettings, String> {
    transport.inner().clone().get_approval_settings().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_list_scim_connections(
    transport: State<'_, Transport>,
) -> Result<Vec<pb::org::ScimConnection>, String> {
    transport.inner().clone().list_scim_connections().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_get_reconcile_status(
    transport: State<'_, Transport>,
) -> Result<pb::org::ReconcileStatus, String> {
    transport.inner().clone().get_reconcile_status().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_save_mapping_rule(
    transport: State<'_, Transport>,
    rule: pb::org::MappingRule, reason: String,
) -> Result<pb::org::SaveMappingRuleResponse, String> {
    transport.inner().clone().save_mapping_rule(rule, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_delete_mapping_rule(
    transport: State<'_, Transport>,
    id: String, reason: String,
) -> Result<pb::org::MappingReport, String> {
    transport.inner().clone().delete_mapping_rule(id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_apply_mapping_rules(
    transport: State<'_, Transport>,
    reason: String,
) -> Result<pb::org::MappingReport, String> {
    transport.inner().clone().apply_mapping_rules(reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_create_scim_connection(
    transport: State<'_, Transport>,
    name: String, oidc_issuer: String, reason: String,
) -> Result<pb::org::ScimConnectionSecret, String> {
    transport.inner().clone().create_scim_connection(name, oidc_issuer, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_rotate_scim_token(
    transport: State<'_, Transport>,
    id: String, reason: String,
) -> Result<pb::org::ScimConnectionSecret, String> {
    transport.inner().clone().rotate_scim_token(id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_revoke_scim_connection(
    transport: State<'_, Transport>,
    id: String, reason: String,
) -> Result<pb::org::ScimConnection, String> {
    transport.inner().clone().revoke_scim_connection(id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_org_run_reconcile_now(
    transport: State<'_, Transport>,
    reason: String,
) -> Result<pb::org::ReconcileStatus, String> {
    transport.inner().clone().run_reconcile_now(reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_start_account_connect(
    app: AppHandle,
    transport: State<'_, Transport>,
    server_id: String,
) -> Result<accounts::AccountConnectStart, String> {
    use tauri_plugin_opener::OpenerExt;
    let (mut start, url) = transport.inner().clone().start_account_connect(server_id).await?;
    match accounts::openable_url(&url) {
        Ok(()) => match app.opener().open_url(url, None::<&str>) {
            Ok(()) => start.opened = true,
            Err(e) => start.open_error = format!("could not open the system browser: {e}"),
        },
        Err(e) => start.open_error = e,
    }
    Ok(start)
}

#[tauri::command(rename_all = "snake_case")]
async fn op_get_account_connect_flow(
    transport: State<'_, Transport>,
    flow_id: String,
) -> Result<accounts::AccountConnectFlow, String> {
    transport.inner().clone().get_account_connect_flow(flow_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_my_accounts(transport: State<'_, Transport>) -> Result<accounts::AccountList, String> {
    transport.inner().clone().list_my_accounts().await
}

/// ADR-0141 D3: consumers (ingresses) stopped by an unusable account, addressed
/// to the caller (attention.rs).
#[tauri::command(rename_all = "snake_case")]
async fn op_list_my_attention(transport: State<'_, Transport>) -> Result<Vec<attention::AttentionItem>, String> {
    transport.inner().clone().list_my_attention().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_disconnect_my_account(
    transport: State<'_, Transport>,
    server_id: String,
    reason: Option<String>,
) -> Result<accounts::AccountMutation, String> {
    transport.inner().clone().disconnect_my_account(server_id, reason.unwrap_or_default()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_accounts(
    transport: State<'_, Transport>,
    server_id: Option<String>,
    principal_id: Option<String>,
) -> Result<accounts::AccountList, String> {
    transport
        .inner()
        .clone()
        .list_accounts(server_id.unwrap_or_default(), principal_id.unwrap_or_default())
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_revoke_account(
    transport: State<'_, Transport>,
    server_id: String,
    principal_id: String,
    reason: String,
) -> Result<accounts::AccountMutation, String> {
    transport.inner().clone().revoke_account(server_id, principal_id, reason).await
}

// Phase 2 (ADR-0141): confirmation, org accounts, provider OAuth clients.
// Secrets (org keys, client secrets) travel webview -> core -> kernel once.

#[tauri::command(rename_all = "snake_case")]
async fn op_confirm_my_account(
    transport: State<'_, Transport>,
    server_id: String,
    account: String,
) -> Result<accounts::AccountMutation, String> {
    transport.inner().clone().confirm_my_account(server_id, account).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_org_accounts(
    transport: State<'_, Transport>,
    provider: Option<String>,
    consumer_id: Option<String>,
) -> Result<Vec<accounts::OrgAccount>, String> {
    transport
        .inner()
        .clone()
        .list_org_accounts(provider.unwrap_or_default(), consumer_id.unwrap_or_default())
        .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
async fn op_create_org_account(
    transport: State<'_, Transport>,
    provider: String,
    external_account: String,
    display_name: String,
    secret: String,
    grants: Option<Vec<accounts::AccountGrant>>,
    scopes: Option<Vec<String>>,
    reason: String,
) -> Result<accounts::OrgAccountMutation, String> {
    transport
        .inner()
        .clone()
        .create_org_account(
            provider,
            external_account,
            display_name,
            secret,
            grants.unwrap_or_default(),
            scopes.unwrap_or_default(),
            reason,
        )
        .await
}

/// Organisation OAuth install (ADR-0141, Operator): the kernel's single-use
/// start URL is opened in the SYSTEM browser here and never reaches the
/// webview, exactly like a personal sign-in.
#[tauri::command(rename_all = "snake_case")]
async fn op_start_org_account_install(
    app: AppHandle,
    transport: State<'_, Transport>,
    provider: String,
    account_id: Option<String>,
    consumers: Option<Vec<accounts::AccountGrant>>,
    reason: String,
) -> Result<accounts::AccountConnectStart, String> {
    use tauri_plugin_opener::OpenerExt;
    let (mut start, url) = transport
        .inner()
        .clone()
        .start_org_account_install(provider, account_id.unwrap_or_default(), consumers.unwrap_or_default(), reason)
        .await?;
    match accounts::openable_url(&url) {
        Ok(()) => match app.opener().open_url(url, None::<&str>) {
            Ok(()) => start.opened = true,
            Err(e) => start.open_error = format!("could not open the system browser: {e}"),
        },
        Err(e) => start.open_error = e,
    }
    Ok(start)
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_systems(transport: State<'_, Transport>) -> Result<accounts::SystemList, String> {
    transport.inner().clone().list_systems().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_account_consumers(
    transport: State<'_, Transport>,
    account_id: String,
) -> Result<accounts::AccountConsumers, String> {
    transport.inner().clone().list_account_consumers(account_id).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_update_org_account(
    transport: State<'_, Transport>,
    account_id: String,
    display_name: String,
    reason: String,
) -> Result<accounts::OrgAccountMutation, String> {
    transport.inner().clone().update_org_account(account_id, display_name, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_rotate_org_account(
    transport: State<'_, Transport>,
    account_id: String,
    secret: String,
    reason: String,
) -> Result<accounts::OrgAccountMutation, String> {
    transport.inner().clone().rotate_org_account(account_id, secret, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_revoke_org_account(
    transport: State<'_, Transport>,
    account_id: String,
    reason: String,
) -> Result<accounts::OrgAccountMutation, String> {
    transport.inner().clone().revoke_org_account(account_id, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_bind_org_account(
    transport: State<'_, Transport>,
    account_id: String,
    grant: accounts::AccountGrant,
    reason: String,
) -> Result<accounts::OrgAccountMutation, String> {
    transport.inner().clone().bind_org_account(account_id, grant, reason).await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_unbind_org_account(
    transport: State<'_, Transport>,
    account_id: String,
    purpose: String,
    consumer_id: String,
    slot: String,
    reason: String,
) -> Result<accounts::OrgAccountMutation, String> {
    transport
        .inner()
        .clone()
        .unbind_org_account(account_id, purpose, consumer_id, slot, reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_list_provider_clients(transport: State<'_, Transport>) -> Result<accounts::ProviderClients, String> {
    transport.inner().clone().list_provider_clients().await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_set_provider_client(
    transport: State<'_, Transport>,
    provider: String,
    client_id: String,
    client_secret: Option<String>,
    reason: String,
) -> Result<accounts::ProviderClientMutation, String> {
    transport
        .inner()
        .clone()
        .set_provider_client(provider, client_id, client_secret.unwrap_or_default(), reason)
        .await
}

#[tauri::command(rename_all = "snake_case")]
async fn op_clear_provider_client(
    transport: State<'_, Transport>,
    provider: String,
    reason: String,
) -> Result<accounts::ProviderClientMutation, String> {
    transport.inner().clone().clear_provider_client(provider, reason).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Transport::default())
        // Holds the running log tail so a restart replaces it rather than
        // stacking a second stream onto the same event channel.
        .manage(crate::logs::LogTail::default())
        .invoke_handler(tauri::generate_handler![
            op_login,
            op_login_saved,
            op_describe_auth,
            op_login_oidc,
            op_org_list_units,
            op_org_list_people,
            op_org_list_directory_groups,
            op_org_get_chain,
            op_org_list_mapping_rules,
            op_org_preview_mapping_rules,
            op_org_get_approval_settings,
            op_org_list_scim_connections,
            op_org_get_reconcile_status,
            op_org_save_mapping_rule,
            op_org_delete_mapping_rule,
            op_org_apply_mapping_rules,
            op_org_create_scim_connection,
            op_org_rotate_scim_token,
            op_org_revoke_scim_connection,
            op_org_run_reconcile_now,
            op_logout,
            op_saved_connection,
            op_disconnect,
            op_get_state,
            op_create_session,
            op_send_message,
            op_inject_correction,
            op_open_conversation,
            op_send_turn,
            op_list_conversations,
            op_list_conversation_messages,
            op_close_conversation,
            op_pause_session,
            op_resume_session,
            op_resolve_hitl,
            op_answer_approval,
            op_list_standing_approvals,
            op_revoke_standing_approval,
            op_set_tool_grant,
            op_set_scope,
            op_register_mcp,
            op_register_skill,
            op_trigger_consolidation,
            op_set_runtime_config,
            op_list_watch_configs,
            op_register_watch,
            op_delete_watch,
            op_set_watch_active,
            op_list_watch_dead_letters,
            op_get_watch_metrics,
            op_backtest_watch,
            op_preview_route,
            op_list_tools,
            op_list_watches,
            op_list_pipelines,
            op_list_node_items,
            op_dry_run_pipeline,
            op_get_pipeline,
            op_validate_pipeline,
            op_save_pipeline,
            op_transition_pipeline,
            op_ingest_memory,
            op_ingest_file,
            op_get_ingest_status,
            op_get_derivation_journal,
            op_requeue_derivation_job,
            op_retry_watch_dead_letter,
            op_delete_watch_dead_letter,
            op_list_delivery_intents,
            op_resolve_delivery_intent,
            op_list_unknown_tool_calls,
            op_resolve_unknown_tool_call,
            op_list_python_packages,
            op_remove_python_package,
            op_retry_python_package_install,
            op_prune_python_env,
            op_stat_file,
            op_query_memory,
            op_answer_memory,
            op_complete_session,
            op_cancel_run,
            op_blast_radius_preview,
            op_get_config_schema,
            op_delete_config,
            op_list_generators,
            op_list_role_assignments,
            op_set_role_assignment,
            op_list_mcp_servers,
            op_save_mcp_server,
            op_remove_mcp_server,
            op_set_mcp_server_token,
            op_clear_mcp_server_token,
            op_test_mcp_server,
            op_test_generator,
            op_save_generator,
            op_remove_generator,
            op_set_generator_key,
            op_clear_generator_key,
            op_classify_input,
            op_propose_plan,
            op_submit_plan,
            op_explain_access,
            op_list_classification_tags,
            op_list_groups,
            op_list_tags,
            op_get_write_ceiling,
            op_list_documents,
            op_match_upload,
            op_tag_memory,
            op_propose_policy,
            op_list_ingresses,
            op_telegram_status,
            op_telegram_set_token,
            op_telegram_clear_token,
            op_telegram_set_enabled,
            op_list_today_items,
            op_close_today_item,
            op_get_incident,
            op_ungroup_incident_item,
            op_setup_list_knowledge_sets,
            op_setup_get_knowledge_review,
            op_setup_submit_knowledge_review,
            op_setup_list_soft_costs,
            op_setup_confirm_soft_cost,
            op_setup_list_metric_versions,
            op_setup_check_metric_periods,
            op_setup_request_metric_acceptance,
            op_setup_request_metric_golive,
            op_setup_list_change_logs,
            op_setup_connect_change_log,
            op_setup_list_response_times,
            op_setup_draft_response_time,
            op_setup_confirm_response_time,
            op_setup_reject_response_time,
            op_setup_list_role_grants,
            op_setup_review_role_grant,
            op_list_monitor_precision,
            op_list_decision_records,
            op_list_actions_to_approve,
            op_get_action,
            op_get_telemetry_config,
            op_set_telemetry_config,
            op_set_telemetry_secret_key,
            op_send_test_trace,
            op_query_logs,
            op_start_log_tail,
            op_stop_log_tail,
            op_knowledge_ask,
            op_knowledge_query,
            op_knowledge_overview,
            op_knowledge_dead_outbox,
            op_knowledge_replay_dead_outbox,
            op_knowledge_entities,
            op_get_ontology_draft,
            op_get_object,
            op_list_characteristics,
            op_record_characteristic,
            op_get_ontology,
            op_apply_ontology_change,
            op_list_ontology_violations,
            op_list_objects,
            op_telegram_list_bots,
            op_telegram_add_bot,
            op_telegram_remove_bot,
            op_studio_create_ingress,
            op_studio_list_ingresses,
            op_studio_get_ingress,
            op_studio_lifecycle,
            op_studio_arm,
            op_studio_rollback,
            op_studio_save_spec,
            op_studio_get_revision,
            op_studio_diff_mapping,
            op_studio_draft_mapping,
            op_studio_capture_status,
            op_studio_capture_samples,
            op_studio_start_discovery,
            op_studio_get_discovery,
            op_studio_answer_discovery,
            op_studio_approve_origin,
            op_studio_accept_discovery,
            op_studio_comment_discovery,
            op_studio_preview,
            op_studio_shadow_reprocess,
            op_studio_promote_repair,
            op_studio_get_repair,
            op_studio_set_history_lane,
            op_studio_start_backfill,
            op_studio_get_backfill,
            op_studio_cancel_backfill,
            op_studio_list_gaps,
            op_studio_list_coverage,
            op_studio_confirm_coverage,
            op_studio_set_credential,
            op_studio_clear_credential,
            op_studio_set_egress_policy,
            op_studio_delivery_failures,
            op_studio_replay_dead_deliveries,
            op_register_ingress,
            op_deregister_ingress,
            op_list_principals,
            op_list_identity_bindings,
            op_bind_identity,
            op_unbind_identity,
            op_list_unbound_senders,
            op_block_sender,
            op_get_stranger_policy,
            op_set_stranger_policy,
            op_list_ingress_activity,
            op_save_group,
            op_delete_group,
            op_list_policies,
            op_save_policy,
            op_delete_policy,
            op_list_links,
            op_link_policy,
            op_unlink_policy,
            op_resultant_policy,
            op_simulate_policy,
            op_export_decisions,
            op_links_candidates,
            op_links_confirm,
            op_links_retract,
            op_links_pairs,
            op_links_confirm_pair,
            op_links_reject_pair,
            op_list_skills_full,
            op_list_skill_proposals,
            op_decide_skill_proposal,
            op_set_skill_lock,
            op_list_skill_ledger,
            op_rollback_skill,
            op_list_skill_grants,
            op_grant_skill,
            op_revoke_skill_grant,
            op_list_memory_notes,
            op_get_memory_notes,
            op_set_memory_notes,
            op_delete_memory_notes,
            op_set_memory_notes_budget,
            op_list_integration_catalog,
            op_list_integrations,
            op_install_integration,
            op_update_integration,
            op_set_integration_secret,
            op_clear_integration_secret,
            op_set_integration_enabled,
            op_test_integration,
            op_remove_integration,
            op_revert_integration_to_file,
            op_set_integration_trust_tier,
            op_start_account_connect,
            op_get_account_connect_flow,
            op_list_my_accounts,
            op_list_my_attention,
            op_disconnect_my_account,
            op_list_accounts,
            op_revoke_account,
            op_confirm_my_account,
            op_list_org_accounts,
            op_create_org_account,
            op_update_org_account,
            op_rotate_org_account,
            op_revoke_org_account,
            op_bind_org_account,
            op_unbind_org_account,
            op_list_provider_clients,
            op_set_provider_client,
            op_clear_provider_client,
            op_start_org_account_install,
            op_list_systems,
            op_list_account_consumers,
        ])
        .setup(|_app| {
            #[cfg(all(feature = "dev-bridge", debug_assertions))]
            dev_bridge::start(_app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
