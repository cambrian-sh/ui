//! The Today page's plane (ADR-0168 D9; ENG-2638).
//!
//! Premium `cambrian.premium.today.TodayPlane`, mounted by the reactive plugin on
//! the same kernel server, over the same connection and bearer token as the
//! operator console (ADR-0073/0088). A kernel without the queue does not
//! advertise the `today-queue` capability; the page then says so and every RPC
//! here would answer `Unimplemented`.
//!
//! The caller is the signed-in person: no request names anyone else. Approvals
//! listed here are answered on the hub (`op_answer_approval`), never through this
//! plane. Closing an item carries a core-generated `command_id` (kernel dedupe)
//! and the person's note as the audit reason.

use serde::{Deserialize, Serialize};
use tonic::service::interceptor::InterceptedService;
use tonic::transport::Channel;
use tonic::Request;

use crate::pb;
use crate::transport::{map_status, new_command_id, AuthInterceptor, Transport, MAX_MESSAGE_BYTES};

use pb::today::today_plane_client::TodayPlaneClient;

type TodayClient = TodayPlaneClient<InterceptedService<Channel, AuthInterceptor>>;

/// Unix milliseconds of a proto timestamp; 0 when absent.
fn ms(t: Option<prost_types::Timestamp>) -> i64 {
    t.map(|t| t.seconds * 1000 + i64::from(t.nanos) / 1_000_000).unwrap_or(0)
}

/// An estimate with its uncertainty and the method that made it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Estimate {
    pub value: f64,
    pub low: f64,
    pub high: f64,
    pub method: String,
}

/// What ranking reads within a class. An unstated input is absent (`None`, 0,
/// empty), never a made-up number; `loss_status` is `not_estimated` unless a
/// declared method estimated the loss.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RankInputs {
    pub deadline_unix_ms: i64,
    pub loss: Option<Estimate>,
    pub loss_status: String,
    pub confidence: Option<f64>,
    pub actionability: String,
}

/// Why an item cannot be checked.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reason {
    pub kind: String,
    pub input: String,
    pub detail: String,
}

/// One Today item: a monitor item or an approval waiting for the person, by
/// reference (`kind`, `ref_id`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TodayItem {
    pub id: String,
    pub kind: String,
    pub ref_id: String,
    pub person: String,
    pub title: String,
    pub object_id: String,
    pub class: String,
    pub rank: RankInputs,
    pub evidence: Vec<String>,
    pub rule: String,
    pub monitor_id: String,
    pub monitor_version: i32,
    pub state: String,
    pub cannot_check: bool,
    pub reasons: Vec<Reason>,
    pub opened_at_unix_ms: i64,
    pub updated_at_unix_ms: i64,
    pub closed_at_unix_ms: i64,
    pub closed_by: String,
    pub close_reason: String,
    /// The method-run citation the loss estimate rests on (ADR-0164 D5);
    /// "" when no loss method ran or the loss is withheld (ENG-2718).
    pub loss_citation: String,
    /// Why the loss method gave no estimate (a blocked run, an unknown
    /// input); "" when it gave one or did not run.
    pub loss_cause: String,
    /// The incident the item joined by its monitor's declared group
    /// (ADR-0168 D6, ENG-2520); "" when none.
    pub incident_id: String,
}

impl From<pb::today::TodayItem> for TodayItem {
    fn from(i: pb::today::TodayItem) -> Self {
        let rank = i.rank.unwrap_or_default();
        Self {
            id: i.id,
            kind: i.kind,
            ref_id: i.r#ref,
            person: i.person,
            title: i.title,
            object_id: i.object_id,
            class: i.class,
            rank: RankInputs {
                deadline_unix_ms: ms(rank.deadline),
                loss: rank.loss.map(|l| Estimate { value: l.value, low: l.low, high: l.high, method: l.method }),
                loss_status: rank.loss_status,
                confidence: rank.confidence,
                actionability: rank.actionability,
            },
            evidence: i.evidence,
            rule: i.rule,
            monitor_id: i.monitor_id,
            monitor_version: i.monitor_version,
            state: i.state,
            cannot_check: i.cannot_check,
            reasons: i
                .reasons
                .into_iter()
                .map(|r| Reason { kind: r.kind, input: r.input, detail: r.detail })
                .collect(),
            opened_at_unix_ms: ms(i.opened_at),
            updated_at_unix_ms: ms(i.updated_at),
            closed_at_unix_ms: ms(i.closed_at),
            closed_by: i.closed_by,
            close_reason: i.close_reason,
            loss_citation: i.loss_citation,
            loss_cause: i.loss_cause,
            incident_id: i.incident_id,
        }
    }
}

/// The outcome of a close: the item as it now stands; `deduped` when the
/// command had already run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CloseResult {
    pub item: Option<TodayItem>,
    pub deduped: bool,
}

/// One monitor's record from its closed items. With nothing closed
/// `has_data` is false and the rates mean nothing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MonitorPrecision {
    pub monitor_id: String,
    pub owner: String,
    pub latest_version: i32,
    pub closed: i32,
    pub fixed: i32,
    pub false_alarm: i32,
    pub cleared_by_itself: i32,
    pub has_data: bool,
    pub precision: f64,
    pub false_alarm_rate: f64,
}

impl From<pb::today::MonitorPrecision> for MonitorPrecision {
    fn from(p: pb::today::MonitorPrecision) -> Self {
        Self {
            monitor_id: p.monitor_id,
            owner: p.owner,
            latest_version: p.latest_version,
            closed: p.closed,
            fixed: p.fixed,
            false_alarm: p.false_alarm,
            cleared_by_itself: p.cleared_by_itself,
            has_data: p.has_data,
            precision: p.precision,
            false_alarm_rate: p.false_alarm_rate,
        }
    }
}

/// What one item was grouped on (ADR-0168 D6). Details about a member the
/// caller may not see are withheld by the kernel; basis and gap stay.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GroupingEvidence {
    /// shared_object, linked_object or relationship.
    pub basis: String,
    pub with_item_id: String,
    pub objects: Vec<String>,
    pub link_id: String,
    pub link_relation: String,
    pub relationship: String,
    pub relationship_revision: i32,
    pub gap_seconds: f64,
    /// The two monitor versions whose declarations matched.
    pub versions: Vec<String>,
}

/// One member item of an incident and the evidence it was grouped on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IncidentMember {
    pub item_id: String,
    pub monitor_id: String,
    /// "" when the caller may not see the object.
    pub object_id: String,
    pub joined_at_unix_ms: i64,
    pub evidence: Option<GroupingEvidence>,
    pub ungrouped: bool,
    pub ungrouped_at_unix_ms: i64,
    pub ungrouped_by: String,
    pub ungroup_reason: String,
}

/// Items of several monitors grouped as one problem, as the caller may see it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Incident {
    pub incident_id: String,
    pub group: String,
    pub opened_at_unix_ms: i64,
    pub members: Vec<IncidentMember>,
    /// Member items the caller may not see.
    pub hidden: i32,
}

impl From<pb::today::Incident> for Incident {
    fn from(i: pb::today::Incident) -> Self {
        Self {
            incident_id: i.incident_id,
            group: i.group,
            opened_at_unix_ms: ms(i.opened_at),
            members: i
                .members
                .into_iter()
                .map(|m| IncidentMember {
                    item_id: m.item_id,
                    monitor_id: m.monitor_id,
                    object_id: m.object_id,
                    joined_at_unix_ms: ms(m.joined_at),
                    evidence: m.evidence.map(|e| GroupingEvidence {
                        basis: e.basis,
                        with_item_id: e.with_item_id,
                        objects: e.objects,
                        link_id: e.link_id,
                        link_relation: e.link_relation,
                        relationship: e.relationship,
                        relationship_revision: e.relationship_revision,
                        gap_seconds: e.gap_seconds,
                        versions: e.versions,
                    }),
                    ungrouped: m.ungrouped,
                    ungrouped_at_unix_ms: ms(m.ungrouped_at),
                    ungrouped_by: m.ungrouped_by,
                    ungroup_reason: m.ungroup_reason,
                })
                .collect(),
            hidden: i.hidden,
        }
    }
}

/// The outcome of an ungroup: the incident as it now stands.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UngroupResult {
    pub incident: Option<Incident>,
    pub deduped: bool,
}

/// The closing reasons a person may give.
pub const CLOSE_REASONS: [&str; 3] = ["fixed", "false_alarm", "cleared_by_itself"];

impl Transport {
    async fn today_client(&self) -> Result<TodayClient, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(TodayPlaneClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    /// The signed-in person's items.
    pub async fn today_list_items(&self, include_closed: bool) -> Result<Vec<TodayItem>, String> {
        let mut client = self.today_client().await?;
        let r = client
            .list_today_items(Request::new(pb::today::ListTodayItemsRequest { include_closed, limit: 0 }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.items.into_iter().map(Into::into).collect())
    }

    /// Close one of the person's monitor items with a reason. The reason is
    /// checked here too, so a typo never reaches the kernel as a command.
    pub async fn today_close_item(&self, item_id: String, reason: String, note: String) -> Result<CloseResult, String> {
        if !CLOSE_REASONS.contains(&reason.as_str()) {
            return Err(format!("closing reason {reason:?} must be fixed, false_alarm or cleared_by_itself"));
        }
        let mut client = self.today_client().await?;
        let r = client
            .close_today_item(Request::new(pb::today::CloseTodayItemRequest {
                item_id,
                reason,
                command_id: new_command_id(),
                note,
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(CloseResult { item: r.item.map(Into::into), deduped: r.deduped })
    }

    /// One incident as the person may see it: the visible members with their
    /// evidence, and how many are hidden.
    pub async fn today_get_incident(&self, incident_id: String) -> Result<Incident, String> {
        let mut client = self.today_client().await?;
        let r = client
            .get_incident(Request::new(pb::today::GetIncidentRequest { incident_id }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }

    /// Take an item out of an incident with a reason; it never rejoins that
    /// incident. The kernel lets the person the item is addressed to, or an
    /// Operator, do it.
    pub async fn today_ungroup_item(&self, incident_id: String, item_id: String, reason: String) -> Result<UngroupResult, String> {
        if reason.trim().is_empty() {
            return Err("a reason is required".into());
        }
        let mut client = self.today_client().await?;
        let r = client
            .ungroup_incident_item(Request::new(pb::today::UngroupIncidentItemRequest {
                incident_id,
                item_id,
                reason,
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(UngroupResult { incident: r.incident.map(Into::into), deduped: r.deduped })
    }

    /// The precision of the monitors the person owns (every monitor for an
    /// Operator), noisiest first.
    pub async fn today_list_monitor_precision(&self) -> Result<Vec<MonitorPrecision>, String> {
        let mut client = self.today_client().await?;
        let r = client
            .list_monitor_precision(Request::new(pb::today::ListMonitorPrecisionRequest { monitor_id: String::new() }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.monitors.into_iter().map(Into::into).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incident_maps_members_and_withheld_evidence() {
        let i: Incident = pb::today::Incident {
            incident_id: "inc_1".into(),
            group: "line-heat".into(),
            opened_at: Some(prost_types::Timestamp { seconds: 1_700_000_000, nanos: 0 }),
            members: vec![
                pb::today::IncidentMember {
                    item_id: "monitor_episode:mep_a".into(),
                    monitor_id: "heat".into(),
                    object_id: "machine/m1".into(),
                    evidence: Some(pb::today::GroupingEvidence {
                        basis: "shared_object".into(),
                        objects: vec!["machine/m1".into()],
                        gap_seconds: 60.0,
                        ..Default::default()
                    }),
                    ..Default::default()
                },
                pb::today::IncidentMember {
                    item_id: "monitor_episode:mep_b".into(),
                    ungrouped: true,
                    ungroup_reason: "different cause".into(),
                    ..Default::default()
                },
            ],
            hidden: 1,
        }
        .into();
        assert_eq!(i.opened_at_unix_ms, 1_700_000_000_000);
        assert_eq!(i.members[0].evidence.as_ref().map(|e| e.basis.as_str()), Some("shared_object"));
        assert!(i.members[1].evidence.is_none() && i.members[1].ungrouped);
        assert_eq!(i.hidden, 1);
    }

    fn ts(seconds: i64) -> Option<prost_types::Timestamp> {
        Some(prost_types::Timestamp { seconds, nanos: 0 })
    }

    #[test]
    fn item_maps_every_field_and_absent_inputs_stay_absent() {
        let p = pb::today::TodayItem {
            id: "monitor_episode:mep_1".into(),
            kind: "monitor_episode".into(),
            r#ref: "mep_1".into(),
            person: "user:planner".into(),
            title: "Late orders".into(),
            object_id: "sale_order/7".into(),
            class: "other".into(),
            rank: Some(pb::today::RankInputs {
                deadline: ts(1_700_000_000),
                loss: None,
                loss_status: "not_estimated".into(),
                confidence: None,
                actionability: String::new(),
            }),
            evidence: vec!["ev_1".into()],
            rule: "order.late@1".into(),
            monitor_id: "late".into(),
            monitor_version: 2,
            state: "open".into(),
            cannot_check: true,
            reasons: vec![pb::today::Reason { kind: "stale".into(), input: "slip_days".into(), detail: "old".into() }],
            opened_at: ts(1_699_990_000),
            updated_at: ts(1_699_995_000),
            closed_at: None,
            closed_by: String::new(),
            close_reason: String::new(),
            receivers: vec![],
            no_allowed_receiver: false,
            withheld: false,
            loss_citation: "cit-2".into(),
            loss_cause: "the method run was blocked: exposure is unknown".into(),
            incident_id: "inc_1".into(),
        };
        let i: TodayItem = p.into();
        assert_eq!(i.ref_id, "mep_1");
        assert_eq!(i.rank.deadline_unix_ms, 1_700_000_000_000);
        assert_eq!(i.rank.loss, None);
        assert_eq!(i.rank.confidence, None);
        assert_eq!(i.rank.loss_status, "not_estimated");
        assert_eq!(i.closed_at_unix_ms, 0);
        assert_eq!(i.monitor_version, 2);
        assert_eq!(i.reasons[0].kind, "stale");
        assert!(i.cannot_check);
        assert_eq!(i.loss_citation, "cit-2");
        assert_eq!(i.incident_id, "inc_1");
        assert_eq!(i.loss_cause, "the method run was blocked: exposure is unknown");
        let v = serde_json::to_value(&i).unwrap();
        for k in ["ref_id", "object_id", "rank", "monitor_version", "close_reason", "loss_citation", "loss_cause"] {
            assert!(v.get(k).is_some(), "missing {k}");
        }
    }

    #[test]
    fn an_item_without_rank_inputs_maps_to_empty_inputs() {
        let i: TodayItem = pb::today::TodayItem { id: "approval:a1".into(), ..Default::default() }.into();
        assert_eq!(i.rank.deadline_unix_ms, 0);
        assert_eq!(i.rank.loss_status, "");
    }

    #[test]
    fn precision_maps_every_field() {
        let p: MonitorPrecision = pb::today::MonitorPrecision {
            monitor_id: "late".into(),
            owner: "user:planner".into(),
            latest_version: 2,
            closed: 4,
            fixed: 2,
            false_alarm: 1,
            cleared_by_itself: 1,
            has_data: true,
            precision: 0.5,
            false_alarm_rate: 0.25,
        }
        .into();
        assert_eq!(p.closed, 4);
        assert_eq!(p.precision, 0.5);
        assert_eq!(p.false_alarm_rate, 0.25);
        assert!(p.has_data);
    }

    #[test]
    fn only_the_three_closing_reasons_exist() {
        assert_eq!(CLOSE_REASONS, ["fixed", "false_alarm", "cleared_by_itself"]);
    }
}
