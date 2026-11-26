//! An action's decision records (ADR-0169 D9, A1; ENG-2697), and the action
//! approvals waiting for the signed-in person with each proposal's decision part
//! (ENG-2721).
//!
//! Premium `cambrian.premium.actions.ActionsPlane`, mounted by the actions plugin
//! on the same kernel server, over the same connection and bearer token as the
//! operator console (ADR-0073/0088). A kernel without the action executor does
//! not advertise the `proposed-actions` capability; the view then stays hidden
//! and every RPC here would answer `Unimplemented`.
//!
//! The caller is the signed-in person. Each record is read through its approval
//! fence on the kernel: a person who may not see the approved payload gets an
//! empty list, the same answer as for an unknown key.

use serde::{Deserialize, Serialize};
use tonic::service::interceptor::InterceptedService;
use tonic::transport::Channel;
use tonic::Request;

use crate::pb;
use crate::transport::{map_status, AuthInterceptor, Transport, MAX_MESSAGE_BYTES};

use pb::actions::actions_plane_client::ActionsPlaneClient;

type ActionsClient = ActionsPlaneClient<InterceptedService<Channel, AuthInterceptor>>;

/// Unix milliseconds of a proto timestamp; 0 when absent.
fn ms(t: Option<prost_types::Timestamp>) -> i64 {
    t.map(|t| t.seconds * 1000 + i64::from(t.nanos) / 1_000_000)
        .unwrap_or(0)
}

/// One option considered.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecisionOption {
    pub id: String,
    pub summary: String,
    pub r#ref: String,
}

/// The expected outcome with its check date and where it is read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExpectedOutcome {
    pub measure: String,
    pub statement: String,
    /// Absent when the expectation is not a number (never a made-up 0).
    pub value: Option<f64>,
    pub unit: String,
    pub check_at_unix_ms: i64,
    pub entity: String,
    pub property: String,
    pub better: String,
}

/// One result of the do-nothing forecast's run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForecastResult {
    pub name: String,
    pub value_json: String,
    pub has_estimate: bool,
    pub kind: String,
    pub interval: String,
    pub coverage: f64,
    pub lower: f64,
    pub upper: f64,
}

/// The do-nothing forecast as frozen at approval.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrozenForecast {
    pub method: String,
    pub citation_id: String,
    pub computation_id: String,
    pub generation: String,
    pub validation_report: String,
    pub results: Vec<ForecastResult>,
    pub computed_at_unix_ms: i64,
}

/// One decision record: an action approved under one authority.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecisionRecord {
    pub id: String,
    pub action_key: String,
    pub namespace: String,
    pub action_type: String,
    pub approval_id: String,
    pub standing_id: String,
    pub decided_by: String,
    pub decided_at_unix_ms: i64,
    pub objective: String,
    pub options: Vec<DecisionOption>,
    pub choice: String,
    pub evidence: Vec<String>,
    pub expected: ExpectedOutcome,
    /// Absent when no forecast could be admitted; `no_forecast` says why.
    pub forecast: Option<FrozenForecast>,
    pub no_forecast: String,
    pub learning_excluded: bool,
    pub missing: Vec<String>,
}

/// A proposal's decision part as the approver reads it before approving: the
/// alternatives considered, the expected outcome and its check date, and the
/// citation of the do-nothing forecast ("" when none was stated).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecisionPart {
    pub options: Vec<DecisionOption>,
    pub expected: ExpectedOutcome,
    pub do_nothing_forecast: String,
}

/// One action approval the signed-in person may answer. The kernel lists only
/// approvals whose approval fence admits them, so the decision part rides the
/// same fence as the decision record.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActionToApprove {
    pub approval_id: String,
    /// The approval class: the per-action approval or the second-channel check.
    pub class: String,
    pub action_key: String,
    pub action_type: String,
    pub preview: String,
    pub claim: String,
    pub reasons: Vec<String>,
    pub raised_at_unix_ms: i64,
    pub expires_at_unix_ms: i64,
    /// Absent when the proposal stated none, and on a second-channel check.
    pub decision: Option<DecisionPart>,
}

/// One action as its page shows it (ENG-2729). The kernel returns it only to
/// an Operator or to a person the approval fence lets see its payload.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Action {
    pub key: String,
    pub namespace: String,
    pub action_type: String,
    pub operation: String,
    /// The object the action is about, and the target record it resolved to.
    pub subject: String,
    pub target_system: String,
    pub target_kind: String,
    pub target_record: String,
    pub target_version: String,
    pub payload_json: String,
    pub evidence: Vec<String>,
    pub decision_objective: String,
    pub proposed_by: String,
    pub agent_id: String,
    pub beneficiary: String,
    pub cost: f64,
    pub currency: String,
    pub state: String,
    pub detail: String,
    pub approval_id: String,
    pub standing_id: String,
    pub second_channel_id: String,
    pub claim: String,
    pub risk_level: String,
    pub risk_reasons: Vec<String>,
    pub attempts: i32,
    pub created_at_unix_ms: i64,
    pub updated_at_unix_ms: i64,
    /// Absent when the proposal stated no decision part.
    pub decision: Option<DecisionPart>,
}

impl From<pb::actions::Action> for Action {
    fn from(a: pb::actions::Action) -> Self {
        let target = a.target.unwrap_or_default();
        let resolved = a.resolved_target.unwrap_or_default();
        let risk = a.assessment.unwrap_or_default();
        Self {
            key: a.key,
            namespace: a.namespace,
            action_type: a.r#type,
            operation: a.operation,
            subject: target.subject,
            target_system: if resolved.system.is_empty() { target.system } else { resolved.system },
            target_kind: if resolved.kind.is_empty() { target.kind } else { resolved.kind },
            target_record: resolved.record_id,
            target_version: resolved.version,
            payload_json: a.payload_json,
            evidence: a.evidence,
            decision_objective: a.decision_objective,
            proposed_by: a.proposed_by,
            agent_id: a.agent_id,
            beneficiary: a.beneficiary,
            cost: a.cost,
            currency: a.currency,
            state: a.state,
            detail: a.detail,
            approval_id: a.approval_id,
            standing_id: a.standing_id,
            second_channel_id: a.second_channel_id,
            claim: a.claim,
            risk_level: risk.level,
            risk_reasons: risk.reasons,
            attempts: a.attempts,
            created_at_unix_ms: ms(a.created_at),
            updated_at_unix_ms: ms(a.updated_at),
            decision: a.decision.map(Into::into),
        }
    }
}

impl From<pb::actions::DecisionPart> for DecisionPart {
    fn from(d: pb::actions::DecisionPart) -> Self {
        Self {
            options: d.options.into_iter().map(Into::into).collect(),
            expected: d.expected.unwrap_or_default().into(),
            do_nothing_forecast: d.do_nothing_forecast,
        }
    }
}

impl From<pb::actions::ActionToApprove> for ActionToApprove {
    fn from(a: pb::actions::ActionToApprove) -> Self {
        Self {
            approval_id: a.approval_id,
            class: a.class,
            action_key: a.action_key,
            action_type: a.action_type,
            preview: a.preview,
            claim: a.claim,
            reasons: a.reasons,
            raised_at_unix_ms: ms(a.raised_at),
            expires_at_unix_ms: ms(a.expires_at),
            decision: a.decision.map(Into::into),
        }
    }
}

impl From<pb::actions::DecisionOption> for DecisionOption {
    fn from(o: pb::actions::DecisionOption) -> Self {
        Self {
            id: o.id,
            summary: o.summary,
            r#ref: o.r#ref,
        }
    }
}

impl From<pb::actions::ExpectedOutcome> for ExpectedOutcome {
    fn from(x: pb::actions::ExpectedOutcome) -> Self {
        Self {
            measure: x.measure,
            statement: x.statement,
            value: x.value,
            unit: x.unit,
            check_at_unix_ms: ms(x.check_at),
            entity: x.entity,
            property: x.property,
            better: x.better,
        }
    }
}

impl From<pb::actions::FrozenForecast> for FrozenForecast {
    fn from(f: pb::actions::FrozenForecast) -> Self {
        Self {
            method: f.method,
            citation_id: f.citation_id,
            computation_id: f.computation_id,
            generation: f.generation,
            validation_report: f.validation_report,
            results: f
                .results
                .into_iter()
                .map(|r| ForecastResult {
                    name: r.name,
                    value_json: r.value_json,
                    has_estimate: r.has_estimate,
                    kind: r.kind,
                    interval: r.interval,
                    coverage: r.coverage,
                    lower: r.lower,
                    upper: r.upper,
                })
                .collect(),
            computed_at_unix_ms: ms(f.computed_at),
        }
    }
}

impl From<pb::actions::DecisionRecord> for DecisionRecord {
    fn from(r: pb::actions::DecisionRecord) -> Self {
        Self {
            id: r.id,
            action_key: r.action_key,
            namespace: r.namespace,
            action_type: r.action_type,
            approval_id: r.approval_id,
            standing_id: r.standing_id,
            decided_by: r.decided_by,
            decided_at_unix_ms: ms(r.decided_at),
            objective: r.objective,
            options: r.options.into_iter().map(Into::into).collect(),
            choice: r.choice,
            evidence: r.evidence,
            expected: r.expected.unwrap_or_default().into(),
            forecast: r.forecast.map(Into::into),
            no_forecast: r.no_forecast,
            learning_excluded: r.learning_excluded,
            missing: r.missing,
        }
    }
}

impl Transport {
    async fn actions_client(&self) -> Result<ActionsClient, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(ActionsPlaneClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    /// The decision records of one action the signed-in person may see,
    /// oldest first. An empty key is refused here, before any call.
    pub async fn actions_list_decision_records(
        &self,
        action_key: String,
    ) -> Result<Vec<DecisionRecord>, String> {
        let action_key = action_key.trim().to_string();
        if action_key.is_empty() {
            return Err("an action key is required".into());
        }
        let mut client = self.actions_client().await?;
        let r = client
            .list_decision_records(Request::new(pb::actions::ListDecisionRecordsRequest {
                action_key,
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.records.into_iter().map(Into::into).collect())
    }

    /// One action, as the signed-in person may see it. NotFound (an error)
    /// for an unknown key and for an action the fence hides alike.
    pub async fn actions_get_action(&self, action_key: String) -> Result<Action, String> {
        let action_key = action_key.trim().to_string();
        if action_key.is_empty() {
            return Err("an action key is required".into());
        }
        let mut client = self.actions_client().await?;
        let a = client
            .get_action(Request::new(pb::actions::GetActionRequest { action_key }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(a.into())
    }

    /// The action approvals the signed-in person may answer, oldest first,
    /// each with its proposal's decision part.
    pub async fn actions_list_to_approve(&self) -> Result<Vec<ActionToApprove>, String> {
        let mut client = self.actions_client().await?;
        let r = client
            .list_actions_to_approve(Request::new(pb::actions::ListActionsToApproveRequest {}))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.items.into_iter().map(Into::into).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ts(seconds: i64) -> Option<prost_types::Timestamp> {
        Some(prost_types::Timestamp { seconds, nanos: 0 })
    }

    #[test]
    fn record_maps_every_field() {
        let p = pb::actions::DecisionRecord {
            id: "decision:1".into(),
            action_key: "action:1".into(),
            namespace: "default".into(),
            action_type: "expedite_order@1".into(),
            approval_id: "apr-1".into(),
            standing_id: String::new(),
            decided_by: "ops-lead".into(),
            decided_at: ts(1_800_000_000),
            objective: "objective/otd".into(),
            options: vec![pb::actions::DecisionOption {
                id: "action".into(),
                summary: "expedite".into(),
                r#ref: "expedite_order@1".into(),
            }],
            choice: "action".into(),
            evidence: vec!["ev_1".into()],
            expected: Some(pb::actions::ExpectedOutcome {
                measure: "on_time_delivery".into(),
                statement: "back to 95%".into(),
                value: Some(95.0),
                unit: "%".into(),
                check_at: ts(1_802_000_000),
                entity: "machine/M7".into(),
                property: String::new(),
                better: "higher".into(),
            }),
            forecast: Some(pb::actions::FrozenForecast {
                method: "trend_forecast@1".into(),
                citation_id: "cit-1".into(),
                computation_id: "comp-1".into(),
                stamp_key: "s".into(),
                generation: "gen".into(),
                validation_report: "investigations/x.md".into(),
                results: vec![pb::actions::ForecastResult {
                    name: "forecast".into(),
                    value_json: "82".into(),
                    has_estimate: true,
                    kind: "model".into(),
                    interval: "prediction".into(),
                    coverage: 0.95,
                    lower: 78.0,
                    upper: 86.0,
                }],
                computed_at: ts(1_799_000_000),
            }),
            no_forecast: String::new(),
            learning_excluded: false,
            missing: vec![],
            created_at: ts(1_800_000_000),
            evaluations: vec![],
            cited_report_versions: vec![],
            cited_claim_revisions: vec![],
            cited_model_versions: vec![],
            cited_model_uses: vec![],
        };
        let r: DecisionRecord = p.into();
        assert_eq!(r.decided_at_unix_ms, 1_800_000_000_000);
        assert_eq!(r.expected.value, Some(95.0));
        assert_eq!(r.expected.check_at_unix_ms, 1_802_000_000_000);
        assert_eq!(r.options[0].r#ref, "expedite_order@1");
        let f = r.forecast.as_ref().unwrap();
        assert_eq!(f.results[0].upper, 86.0);
        assert_eq!(f.computed_at_unix_ms, 1_799_000_000_000);
        let v = serde_json::to_value(&r).unwrap();
        for k in [
            "action_key",
            "decided_at_unix_ms",
            "expected",
            "forecast",
            "learning_excluded",
            "missing",
        ] {
            assert!(v.get(k).is_some(), "missing {k}");
        }
        assert_eq!(v["options"][0]["ref"], "expedite_order@1");
    }

    #[test]
    fn action_maps_its_target_risk_and_decision() {
        let a: Action = pb::actions::Action {
            key: "action:1".into(),
            r#type: "expedite_order@1".into(),
            target: Some(pb::actions::ActionTarget {
                subject: "sale_order/7".into(),
                system: "erp:odoo".into(),
                kind: "sale.order".into(),
            }),
            resolved_target: Some(pb::actions::ResolvedTarget {
                record_id: "sale.order/7".into(),
                version: "ev_7".into(),
                ..Default::default()
            }),
            payload_json: "{\"priority\":\"urgent\"}".into(),
            state: "proposed".into(),
            approval_id: "apr-1".into(),
            assessment: Some(pb::actions::RiskAssessment {
                level: "medium".into(),
                reasons: vec!["outside content".into()],
                ..Default::default()
            }),
            created_at: ts(1_800_000_000),
            decision: Some(pb::actions::DecisionPart {
                do_nothing_forecast: "cit-1".into(),
                ..Default::default()
            }),
            ..Default::default()
        }
        .into();
        assert_eq!(a.action_type, "expedite_order@1");
        assert_eq!(a.subject, "sale_order/7");
        assert_eq!(a.target_system, "erp:odoo");
        assert_eq!(a.target_kind, "sale.order");
        assert_eq!(a.target_record, "sale.order/7");
        assert_eq!(a.target_version, "ev_7");
        assert_eq!(a.risk_level, "medium");
        assert_eq!(a.created_at_unix_ms, 1_800_000_000_000);
        assert_eq!(a.decision.as_ref().unwrap().do_nothing_forecast, "cit-1");
        let none: Action = pb::actions::Action { key: "action:2".into(), ..Default::default() }.into();
        assert_eq!(none.decision, None);
        assert_eq!(none.risk_level, "");
    }

    #[test]
    fn approval_maps_its_decision_part() {
        let a: ActionToApprove = pb::actions::ActionToApprove {
            approval_id: "apr-1".into(),
            class: "action_approval".into(),
            action_key: "action:1".into(),
            action_type: "expedite_order@1".into(),
            preview: "Approve expedite_order@1".into(),
            raised_at: ts(1_800_000_000),
            decision: Some(pb::actions::DecisionPart {
                options: vec![pb::actions::DecisionOption {
                    id: "reroute".into(),
                    summary: "move to M9".into(),
                    r#ref: "reroute_order@1".into(),
                }],
                expected: Some(pb::actions::ExpectedOutcome {
                    statement: "back to 95%".into(),
                    value: Some(95.0),
                    check_at: ts(1_802_000_000),
                    ..Default::default()
                }),
                do_nothing_forecast: "cit-1".into(),
                ..Default::default()
            }),
            ..Default::default()
        }
        .into();
        assert_eq!(a.raised_at_unix_ms, 1_800_000_000_000);
        let d = a.decision.as_ref().unwrap();
        assert_eq!(d.do_nothing_forecast, "cit-1");
        assert_eq!(d.options[0].r#ref, "reroute_order@1");
        assert_eq!(d.expected.check_at_unix_ms, 1_802_000_000_000);
        let v = serde_json::to_value(&a).unwrap();
        assert_eq!(v["decision"]["expected"]["value"], 95.0);

        let none: ActionToApprove = pb::actions::ActionToApprove {
            approval_id: "apr-2".into(),
            ..Default::default()
        }
        .into();
        assert_eq!(none.decision, None);
        assert!(serde_json::to_value(&none).unwrap()["decision"].is_null());
    }

    #[test]
    fn a_record_without_forecast_or_value_keeps_them_absent() {
        let r: DecisionRecord = pb::actions::DecisionRecord {
            id: "decision:2".into(),
            no_forecast: "the proposal named no do-nothing forecast".into(),
            learning_excluded: true,
            ..Default::default()
        }
        .into();
        assert_eq!(r.forecast, None);
        assert_eq!(r.expected.value, None);
        assert_eq!(r.expected.check_at_unix_ms, 0);
        assert!(r.learning_excluded);
    }
}
