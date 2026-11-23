//! An action's decision records (ADR-0169 D9, A1; ENG-2697).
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
