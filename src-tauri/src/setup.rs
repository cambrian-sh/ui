//! The setup checklist's planes (ADR-0172 D8; ENG-2753).
//!
//! Three premium planes the setup procedures added, mounted on the same kernel
//! server and reached over the same connection and bearer token as the operator
//! console (ADR-0073/0088):
//!
//! - `cambrian.premium.knowledge.KnowledgeReview` (capability
//!   `knowledge-review`, ENG-2750): drafted domain knowledge, reviewed per set;
//! - `cambrian.premium.planning.SoftCosts` (capability `soft-costs`,
//!   ENG-2751): soft costs no person has confirmed, confirmed or fixed;
//! - `cambrian.premium.changelog.ChangeLogSetup` (on the Ingress Studio's
//!   server, capability `ingress-studio`, ENG-2752): each source's change log;
//! - `cambrian.premium.org.OrgDirectoryAdmin` (capability `org-directory`,
//!   ENG-2754): response times per person and role, drafted then confirmed by
//!   a person, and the review of roles mapping rules granted (ADR-0168 D3).
//!
//! A kernel without a plane does not advertise its capability; the checklist
//! then shows that procedure as not available and never calls it. Every
//! command carries a core-generated `command_id` (kernel dedupe) and the
//! person's reason as the audit reason.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tonic::service::interceptor::InterceptedService;
use tonic::transport::Channel;
use tonic::Request;

use crate::pb;
use crate::transport::{map_status, new_command_id, AuthInterceptor, Transport, MAX_MESSAGE_BYTES};

use pb::changelog::change_log_setup_client::ChangeLogSetupClient;
use pb::knowledge::knowledge_review_client::KnowledgeReviewClient;
use pb::org::org_directory_admin_client::OrgDirectoryAdminClient;
use pb::planning::soft_costs_client::SoftCostsClient;

type Authed = InterceptedService<Channel, AuthInterceptor>;

/// Unix milliseconds of a proto timestamp; 0 when absent.
fn ms(t: Option<prost_types::Timestamp>) -> i64 {
    t.map(|t| t.seconds * 1000 + i64::from(t.nanos) / 1_000_000).unwrap_or(0)
}

/// A proto timestamp from unix milliseconds; absent for 0.
fn ts(ms: i64) -> Option<prost_types::Timestamp> {
    if ms == 0 {
        return None;
    }
    Some(prost_types::Timestamp { seconds: ms.div_euclid(1000), nanos: (ms.rem_euclid(1000) * 1_000_000) as i32 })
}

// ---- Domain knowledge (ENG-2750) ----

/// One knowledge set with its review counts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeSet {
    pub set_id: String,
    pub title: String,
    pub scope: String,
    pub revision: i32,
    pub area_owner: String,
    pub drafting: String,
    /// Candidates no decision covers yet.
    pub open: i32,
    /// Candidates the caller may not read.
    pub hidden: i32,
}

impl From<pb::knowledge::KnowledgeSet> for KnowledgeSet {
    fn from(s: pb::knowledge::KnowledgeSet) -> Self {
        Self {
            set_id: s.set_id,
            title: s.title,
            scope: s.scope,
            revision: s.revision,
            area_owner: s.area_owner,
            drafting: s.drafting,
            open: s.open,
            hidden: s.hidden,
        }
    }
}

/// One value of a candidate, or of an amendment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeValue {
    pub predicate: String,
    #[serde(rename = "type")]
    pub value_type: String,
    pub text: String,
    pub number: f64,
    pub date_unix_ms: i64,
    pub entity_ref: String,
    pub decimal: String,
}

impl From<pb::knowledge::KnowledgeValue> for KnowledgeValue {
    fn from(v: pb::knowledge::KnowledgeValue) -> Self {
        Self {
            predicate: v.predicate,
            value_type: v.r#type,
            text: v.text,
            number: v.number,
            date_unix_ms: ms(v.date),
            entity_ref: v.entity_ref,
            decimal: v.decimal,
        }
    }
}

impl From<KnowledgeValue> for pb::knowledge::KnowledgeValue {
    fn from(v: KnowledgeValue) -> Self {
        Self {
            predicate: v.predicate,
            r#type: v.value_type,
            text: v.text,
            number: v.number,
            date: ts(v.date_unix_ms),
            entity_ref: v.entity_ref,
            decimal: v.decimal,
        }
    }
}

/// A span of a preserved source file a candidate cites.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeCitation {
    pub evidence_id: String,
    pub span: String,
}

/// One drafted item of a set.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeCandidate {
    pub candidate_id: String,
    pub kind: String,
    pub entity_id: String,
    pub values: Vec<KnowledgeValue>,
    pub evidence_id: String,
    pub citations: Vec<KnowledgeCitation>,
    pub asserted_by: String,
    pub asserted_at_unix_ms: i64,
    /// "" while open; the decision once one covers it.
    pub decided: String,
    pub classification: Vec<String>,
}

/// A set and its candidates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeSetReview {
    pub set: Option<KnowledgeSet>,
    pub candidates: Vec<KnowledgeCandidate>,
}

/// A person's decision on one candidate: keep, fix (with `amend`) or reject.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeDecision {
    pub candidate_id: String,
    pub action: String,
    #[serde(default)]
    pub amend: Vec<KnowledgeValue>,
    #[serde(default)]
    pub citations: Vec<KnowledgeCitation>,
}

/// The approval a submitted review raised.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmittedReview {
    pub approval_id: String,
    pub state: String,
    pub beneficiary: String,
    pub preview: String,
    pub deduped: bool,
}

/// The decisions a review may carry.
pub const KNOWLEDGE_ACTIONS: [&str; 3] = ["keep", "fix", "reject"];

// ---- Soft costs (ENG-2751) ----

/// A soft rule whose cost no person has confirmed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnconfirmedCost {
    pub rule_id: String,
    pub version: i32,
    pub owner: String,
    pub expression: String,
    pub amount: String,
    pub currency: String,
    pub unit: String,
    pub source: String,
    pub classification: Vec<String>,
    pub evidence_refs: Vec<String>,
}

impl From<pb::planning::UnconfirmedCost> for UnconfirmedCost {
    fn from(c: pb::planning::UnconfirmedCost) -> Self {
        Self {
            rule_id: c.rule_id,
            version: c.version,
            owner: c.owner,
            expression: c.expression,
            amount: c.amount,
            currency: c.currency,
            unit: c.unit,
            source: c.source,
            classification: c.classification,
            evidence_refs: c.evidence_refs,
        }
    }
}

/// A person's figure replacing the drafted one, with the reason.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CostFix {
    pub amount: String,
    pub currency: String,
    pub unit: String,
    pub note: String,
}

/// The bounded rule backtest every rule activation carries (ADR-0163 D6).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CostBacktest {
    pub entities: Vec<String>,
    pub from_unix_ms: i64,
    pub to_unix_ms: i64,
    pub step: String,
    pub max_evaluations: i32,
}

/// The activation a confirmation raised; the rule owner's approval confirms.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConfirmedCost {
    pub rule: String,
    pub approval_id: String,
    pub state: String,
    pub beneficiary: String,
    pub preview: String,
    pub joined: bool,
    pub deduped: bool,
}

// ---- Change log (ENG-2752) ----

/// One ingress's change-log coverage line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChangeLogCoverage {
    pub kind: String,
    pub property: String,
    pub coverage: String,
    pub known_gaps: String,
    pub confirmed: bool,
}

/// One ingress's change-log state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChangeLogState {
    pub ingress_id: String,
    pub display_name: String,
    pub state: String,
    pub mapping_revision: i32,
    pub declared: bool,
    pub match_path: String,
    pub match_equals: String,
    pub fields: BTreeMap<String, String>,
    pub known_gaps: String,
    pub delivered: String,
    pub adapter_models: Vec<String>,
    pub coverage: Vec<ChangeLogCoverage>,
    pub change_log_json: String,
}

impl From<pb::changelog::ChangeLogState> for ChangeLogState {
    fn from(s: pb::changelog::ChangeLogState) -> Self {
        Self {
            ingress_id: s.ingress_id,
            display_name: s.display_name,
            state: s.state,
            mapping_revision: s.mapping_revision,
            declared: s.declared,
            match_path: s.match_path,
            match_equals: s.match_equals,
            fields: s.fields.into_iter().collect(),
            known_gaps: s.known_gaps,
            delivered: s.delivered,
            adapter_models: s.adapter_models,
            coverage: s
                .coverage
                .into_iter()
                .map(|c| ChangeLogCoverage {
                    kind: c.kind,
                    property: c.property,
                    coverage: c.coverage,
                    known_gaps: c.known_gaps,
                    confirmed: c.confirmed,
                })
                .collect(),
            change_log_json: s.change_log_json,
        }
    }
}

/// The outcome of a connection: the new mapping revision and the state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectedChangeLog {
    pub mapping_revision: i32,
    pub state: Option<ChangeLogState>,
    pub deduped: bool,
}

// ---- Response times and role review (ENG-2754) ----

/// One drafted or confirmed response time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResponseTimeValue {
    pub seconds: i64,
    /// "directory" (imported) or "setup" (entered on this screen).
    pub source: String,
    pub by: String,
    pub at_unix_ms: i64,
    pub reason: String,
}

impl From<pb::org::ResponseTimeValue> for ResponseTimeValue {
    fn from(v: pb::org::ResponseTimeValue) -> Self {
        Self { seconds: v.seconds, source: v.source, by: v.by, at_unix_ms: v.at_unix_ms, reason: v.reason }
    }
}

/// A person's or a role's response time: the waiting draft and the time in force.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResponseTime {
    /// "person" or "role".
    pub subject_kind: String,
    pub subject: String,
    pub display_name: String,
    pub draft: Option<ResponseTimeValue>,
    pub confirmed: Option<ResponseTimeValue>,
    pub version: i32,
}

impl From<pb::org::ResponseTime> for ResponseTime {
    fn from(r: pb::org::ResponseTime) -> Self {
        Self {
            subject_kind: r.subject_kind,
            subject: r.subject,
            display_name: r.display_name,
            draft: r.draft.map(Into::into),
            confirmed: r.confirmed.map(Into::into),
            version: r.version,
        }
    }
}

/// Every response time, and the directory attribute person drafts come from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResponseTimes {
    /// "" when the deployment names no attribute.
    pub attribute: String,
    pub times: Vec<ResponseTime>,
}

/// A role a mapping rule granted a person, and its review.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RoleGrant {
    pub principal_id: String,
    pub display_name: String,
    pub role: String,
    pub reviewed: bool,
    pub reviewed_by: String,
    pub reviewed_at_unix_ms: i64,
    pub note: String,
}

impl From<pb::org::RoleGrant> for RoleGrant {
    fn from(g: pb::org::RoleGrant) -> Self {
        Self {
            principal_id: g.principal_id,
            display_name: g.display_name,
            role: g.role,
            reviewed: g.reviewed,
            reviewed_by: g.reviewed_by,
            reviewed_at_unix_ms: g.reviewed_at_unix_ms,
            note: g.note,
        }
    }
}

/// The two subject kinds a response time may have.
pub const SUBJECT_KINDS: [&str; 2] = ["person", "role"];

fn need_subject(kind: &str, subject: &str) -> Result<(), String> {
    if !SUBJECT_KINDS.contains(&kind) {
        return Err(format!("subject kind {kind:?} must be person or role"));
    }
    if subject.trim().is_empty() {
        return Err(format!("a {kind} is required"));
    }
    Ok(())
}

fn need_reason(reason: &str) -> Result<(), String> {
    if reason.trim().is_empty() {
        return Err("a reason is required".into());
    }
    Ok(())
}

impl Transport {
    async fn knowledge_client(&self) -> Result<KnowledgeReviewClient<Authed>, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(KnowledgeReviewClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    async fn soft_costs_client(&self) -> Result<SoftCostsClient<Authed>, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(SoftCostsClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    async fn change_log_client(&self) -> Result<ChangeLogSetupClient<Authed>, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(ChangeLogSetupClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    async fn org_setup_client(&self) -> Result<OrgDirectoryAdminClient<Authed>, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(OrgDirectoryAdminClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    /// Every person and role response time, drafts and confirmed.
    pub async fn setup_list_response_times(&self) -> Result<ResponseTimes, String> {
        let mut client = self.org_setup_client().await?;
        let r = client
            .list_response_times(Request::new(pb::org::ListResponseTimesRequest {}))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(ResponseTimes { attribute: r.attribute, times: r.response_times.into_iter().map(Into::into).collect() })
    }

    /// Enter a draft time for a role or a person: hours ("4") or a duration ("90m").
    pub async fn setup_draft_response_time(
        &self,
        subject_kind: String,
        subject: String,
        value: String,
        reason: String,
    ) -> Result<ResponseTime, String> {
        need_reason(&reason)?;
        need_subject(&subject_kind, &subject)?;
        if value.trim().is_empty() {
            return Err("a response time is required".into());
        }
        let mut client = self.org_setup_client().await?;
        let r = client
            .draft_response_time(Request::new(pb::org::DraftResponseTimeRequest {
                command_id: new_command_id(),
                reason,
                subject_kind,
                subject,
                value,
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }

    /// Confirm the waiting draft; `seconds` is the value the person saw.
    pub async fn setup_confirm_response_time(
        &self,
        subject_kind: String,
        subject: String,
        seconds: i64,
        reason: String,
    ) -> Result<ResponseTime, String> {
        need_reason(&reason)?;
        need_subject(&subject_kind, &subject)?;
        let mut client = self.org_setup_client().await?;
        let r = client
            .confirm_response_time(Request::new(pb::org::ConfirmResponseTimeRequest {
                command_id: new_command_id(),
                reason,
                subject_kind,
                subject,
                seconds,
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }

    /// Drop the waiting draft; a confirmed time stays.
    pub async fn setup_reject_response_time(&self, subject_kind: String, subject: String, reason: String) -> Result<ResponseTime, String> {
        need_reason(&reason)?;
        need_subject(&subject_kind, &subject)?;
        let mut client = self.org_setup_client().await?;
        let r = client
            .reject_response_time_draft(Request::new(pb::org::RejectResponseTimeDraftRequest {
                command_id: new_command_id(),
                reason,
                subject_kind,
                subject,
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }

    /// Every role a mapping rule granted, with its review.
    pub async fn setup_list_role_grants(&self) -> Result<Vec<RoleGrant>, String> {
        let mut client = self.org_setup_client().await?;
        let r = client
            .list_role_grants(Request::new(pb::org::ListRoleGrantsRequest {}))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.grants.into_iter().map(Into::into).collect())
    }

    /// Record that the person reviewed a rule-derived role; the grant is unchanged.
    pub async fn setup_review_role_grant(&self, principal_id: String, role: String, reason: String) -> Result<RoleGrant, String> {
        need_reason(&reason)?;
        let mut client = self.org_setup_client().await?;
        let r = client
            .review_role_grant(Request::new(pb::org::ReviewRoleGrantRequest {
                command_id: new_command_id(),
                reason,
                principal_id,
                role,
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }

    /// The knowledge sets the caller may read, with their open counts.
    pub async fn setup_list_knowledge_sets(&self, namespace: String) -> Result<Vec<KnowledgeSet>, String> {
        let mut client = self.knowledge_client().await?;
        let r = client
            .list_knowledge_sets(Request::new(pb::knowledge::ListKnowledgeSetsRequest { namespace }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.sets.into_iter().map(Into::into).collect())
    }

    /// One set's candidates as the caller may read them.
    pub async fn setup_get_knowledge_review(&self, namespace: String, set_id: String) -> Result<KnowledgeSetReview, String> {
        let mut client = self.knowledge_client().await?;
        let r = client
            .get_knowledge_set_review(Request::new(pb::knowledge::GetKnowledgeSetReviewRequest { namespace, set_id }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(KnowledgeSetReview {
            set: r.set.map(Into::into),
            candidates: r
                .candidates
                .into_iter()
                .map(|c| KnowledgeCandidate {
                    candidate_id: c.candidate_id,
                    kind: c.kind,
                    entity_id: c.entity_id,
                    values: c.values.into_iter().map(Into::into).collect(),
                    evidence_id: c.evidence_id,
                    citations: c
                        .citations
                        .into_iter()
                        .map(|x| KnowledgeCitation { evidence_id: x.evidence_id, span: x.span })
                        .collect(),
                    asserted_by: c.asserted_by,
                    asserted_at_unix_ms: ms(c.asserted_at),
                    decided: c.decided,
                    classification: c.classification,
                })
                .collect(),
        })
    }

    /// One review of a set: the person's decisions, raised as one approval for
    /// the area owner. The actions are checked here too, so a typo never
    /// reaches the kernel as a command.
    pub async fn setup_submit_knowledge_review(
        &self,
        namespace: String,
        set_id: String,
        candidate_ids: Vec<String>,
        decisions: Vec<KnowledgeDecision>,
        reason: String,
    ) -> Result<SubmittedReview, String> {
        need_reason(&reason)?;
        if let Some(d) = decisions.iter().find(|d| !KNOWLEDGE_ACTIONS.contains(&d.action.as_str())) {
            return Err(format!("decision {:?} must be keep, fix or reject", d.action));
        }
        let mut client = self.knowledge_client().await?;
        let r = client
            .submit_knowledge_review(Request::new(pb::knowledge::SubmitKnowledgeReviewRequest {
                namespace,
                set_id,
                candidate_ids,
                decisions: decisions
                    .into_iter()
                    .map(|d| pb::knowledge::KnowledgeDecision {
                        candidate_id: d.candidate_id,
                        action: d.action,
                        amend: d.amend.into_iter().map(Into::into).collect(),
                        citations: d
                            .citations
                            .into_iter()
                            .map(|c| pb::knowledge::KnowledgeCitation { evidence_id: c.evidence_id, span: c.span })
                            .collect(),
                    })
                    .collect(),
                reason,
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(SubmittedReview {
            approval_id: r.approval_id,
            state: r.state,
            beneficiary: r.beneficiary,
            preview: r.preview,
            deduped: r.deduped,
        })
    }

    /// The soft costs no person has confirmed, as the caller may read them.
    pub async fn setup_list_soft_costs(&self) -> Result<Vec<UnconfirmedCost>, String> {
        let mut client = self.soft_costs_client().await?;
        let r = client
            .list_unconfirmed_costs(Request::new(pb::planning::ListUnconfirmedCostsRequest {}))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.costs.into_iter().map(Into::into).collect())
    }

    /// Confirm a drafted cost as it is (`fix` None) or with the person's
    /// figure; the rule owner's approval of the raised activation confirms it.
    pub async fn setup_confirm_soft_cost(
        &self,
        rule_id: String,
        version: i32,
        fix: Option<CostFix>,
        expiry_hours: f64,
        backtest: CostBacktest,
        reason: String,
    ) -> Result<ConfirmedCost, String> {
        need_reason(&reason)?;
        let mut client = self.soft_costs_client().await?;
        let r = client
            .confirm_cost(Request::new(pb::planning::ConfirmCostRequest {
                rule_id,
                version,
                fix: fix.map(|f| pb::planning::CostFix { amount: f.amount, currency: f.currency, unit: f.unit, note: f.note }),
                expiry_hours,
                backtest: Some(pb::planning::Backtest {
                    entities: backtest.entities,
                    from: ts(backtest.from_unix_ms),
                    to: ts(backtest.to_unix_ms),
                    step: backtest.step,
                    max_evaluations: backtest.max_evaluations,
                }),
                reason,
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(ConfirmedCost {
            rule: r.rule,
            approval_id: r.approval_id,
            state: r.state,
            beneficiary: r.beneficiary,
            preview: r.preview,
            joined: r.joined,
            deduped: r.deduped,
        })
    }

    /// Every ingress's change-log state ("" = all).
    pub async fn setup_list_change_logs(&self, ingress_id: String) -> Result<Vec<ChangeLogState>, String> {
        let mut client = self.change_log_client().await?;
        let r = client
            .list_change_logs(Request::new(pb::changelog::ListChangeLogsRequest { ingress_id }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.ingresses.into_iter().map(Into::into).collect())
    }

    /// Connect (or change) an ingress's change log as a new mapping revision
    /// over `base_revision`.
    pub async fn setup_connect_change_log(
        &self,
        ingress_id: String,
        base_revision: i32,
        change_log_json: String,
        reason: String,
    ) -> Result<ConnectedChangeLog, String> {
        need_reason(&reason)?;
        let mut client = self.change_log_client().await?;
        let r = client
            .connect_change_log(Request::new(pb::changelog::ConnectChangeLogRequest {
                ingress_id,
                base_revision,
                change_log_json,
                reason,
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(ConnectedChangeLog { mapping_revision: r.mapping_revision, state: r.state.map(Into::into), deduped: r.deduped })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamps_round_trip_and_zero_is_absent() {
        assert_eq!(ts(0), None);
        assert_eq!(ms(ts(1_700_000_000_123)), 1_700_000_000_123);
        assert_eq!(ms(None), 0);
    }

    #[test]
    fn a_value_keeps_its_type_both_ways() {
        let p = pb::knowledge::KnowledgeValue {
            predicate: "severity".into(),
            r#type: "number".into(),
            number: 7.0,
            ..Default::default()
        };
        let v: KnowledgeValue = p.clone().into();
        assert_eq!(v.value_type, "number");
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["type"], "number");
        let back: pb::knowledge::KnowledgeValue = v.into();
        assert_eq!(back, p);
    }

    #[test]
    fn change_log_state_maps_every_field() {
        let mut fields = std::collections::HashMap::new();
        fields.insert("model".to_string(), "res_model".to_string());
        let s: ChangeLogState = pb::changelog::ChangeLogState {
            ingress_id: "odoo".into(),
            display_name: "Odoo".into(),
            state: "ARMED".into(),
            mapping_revision: 4,
            declared: true,
            fields,
            coverage: vec![pb::changelog::ChangeLogCoverage {
                kind: "sale_order".into(),
                property: "state".into(),
                coverage: "full".into(),
                known_gaps: String::new(),
                confirmed: true,
            }],
            ..Default::default()
        }
        .into();
        assert_eq!(s.mapping_revision, 4);
        assert_eq!(s.fields.get("model").map(String::as_str), Some("res_model"));
        assert!(s.coverage[0].confirmed);
    }

    #[test]
    fn a_response_time_keeps_its_draft_and_confirmed_value() {
        let r: ResponseTime = pb::org::ResponseTime {
            subject_kind: "role".into(),
            subject: "shift_lead".into(),
            draft: Some(pb::org::ResponseTimeValue { seconds: 3600, source: "setup".into(), ..Default::default() }),
            confirmed: None,
            version: 2,
            ..Default::default()
        }
        .into();
        assert_eq!(r.draft.as_ref().map(|d| d.seconds), Some(3600));
        assert!(r.confirmed.is_none());
        assert!(need_subject("team", "x").is_err());
        assert!(need_subject("role", " ").is_err());
        assert!(need_subject("person", "ana").is_ok());
    }

    #[test]
    fn only_three_knowledge_actions_exist() {
        assert_eq!(KNOWLEDGE_ACTIONS, ["keep", "fix", "reject"]);
    }
}
