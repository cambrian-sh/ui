//! The setup checklist's Metrics procedure (ADR-0179 D6, D7; ADR-0172 D8;
//! ENG-2907).
//!
//! The premium `cambrian.premium.metrics.MetricsSetup` plane (capability
//! `metrics-setup`, mounted by the packages plugin on the same kernel server,
//! reached over the same connection and bearer token as the operator console):
//! every installed metric version with its go-live state, period checks
//! against the source system's own report, acceptance of a mismatched period
//! by a finance-role approver and the go-live request to the holders of the
//! metric's owner role. Approvals are answered in the inbox, never here. Every
//! command carries a core-generated `command_id` (kernel dedupe).

use serde::{Deserialize, Serialize};
use tonic::service::interceptor::InterceptedService;
use tonic::transport::Channel;
use tonic::Request;

use crate::pb;
use crate::transport::{map_status, new_command_id, AuthInterceptor, Transport, MAX_MESSAGE_BYTES};

use pb::metrics::metrics_setup_client::MetricsSetupClient;

type Authed = InterceptedService<Channel, AuthInterceptor>;

/// Unix milliseconds of a proto timestamp; 0 when absent.
fn ms(t: Option<prost_types::Timestamp>) -> i64 {
    t.map(|t| t.seconds * 1000 + i64::from(t.nanos) / 1_000_000).unwrap_or(0)
}

/// How a version reconciles with its source report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricReconciliation {
    pub source: String,
    pub connector: String,
    pub report: String,
    pub grain: String,
    pub tolerance_abs: String,
    pub tolerance_rel: f64,
    pub currency_rounding: i32,
    /// The deployment reads the connector's report; otherwise every figure
    /// is uploaded.
    pub connector_reads_report: bool,
}

/// One period's comparison with the source report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricPeriodCheck {
    pub check_id: String,
    pub period_start_unix_ms: i64,
    pub period_end_unix_ms: i64,
    pub run_id: String,
    pub cambrian_value: String,
    pub source_value: String,
    pub source_kind: String,
    pub difference: String,
    pub matched: bool,
    pub reason: String,
    pub checked_by: String,
    pub checked_at_unix_ms: i64,
    pub accepted_by: String,
    pub accepted_reason: String,
    pub acceptance_pending: bool,
}

impl From<pb::metrics::PeriodCheck> for MetricPeriodCheck {
    fn from(c: pb::metrics::PeriodCheck) -> Self {
        Self {
            check_id: c.check_id,
            period_start_unix_ms: ms(c.period_start),
            period_end_unix_ms: ms(c.period_end),
            run_id: c.run_id,
            cambrian_value: c.cambrian_value,
            source_value: c.source_value,
            source_kind: c.source_kind,
            difference: c.difference,
            matched: c.matched,
            reason: c.reason,
            checked_by: c.checked_by,
            checked_at_unix_ms: ms(c.checked_at),
            accepted_by: c.accepted_by,
            accepted_reason: c.accepted_reason,
            acceptance_pending: c.acceptance_pending,
        }
    }
}

/// One installed metric version and where it stands on the go-live gate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricVersion {
    pub r#ref: String,
    pub metric_id: String,
    pub version: i32,
    pub name: String,
    pub label: String,
    pub description: String,
    pub metric_type: String,
    pub owner_role: String,
    pub package: String,
    pub reconciliation: Option<MetricReconciliation>,
    /// not_checked | mismatched | waiting_for_finance | ready |
    /// waiting_for_go_live | live | no_reconciliation
    pub state: String,
    pub checks: Vec<MetricPeriodCheck>,
    pub pending_approval_id: String,
}

impl From<pb::metrics::MetricVersion> for MetricVersion {
    fn from(v: pb::metrics::MetricVersion) -> Self {
        Self {
            r#ref: v.r#ref,
            metric_id: v.metric_id,
            version: v.version,
            name: v.name,
            label: v.label,
            description: v.description,
            metric_type: v.r#type,
            owner_role: v.owner_role,
            package: v.package,
            reconciliation: v.reconciliation.map(|r| MetricReconciliation {
                source: r.source,
                connector: r.connector,
                report: r.report,
                grain: r.grain,
                tolerance_abs: r.tolerance_abs,
                tolerance_rel: r.tolerance_rel,
                currency_rounding: r.currency_rounding,
                connector_reads_report: r.connector_reads_report,
            }),
            state: v.state,
            checks: v.checks.into_iter().map(Into::into).collect(),
            pending_approval_id: v.pending_approval_id,
        }
    }
}

/// A figure taken from the source system's report for one period.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricUpload {
    pub period_start: String,
    pub value: String,
    pub evidence: String,
}

/// The checks a CheckPeriods command recorded.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricChecks {
    pub checks: Vec<MetricPeriodCheck>,
    pub deduped: bool,
}

/// An approval the gate raised on the hub.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricApproval {
    pub approval_id: String,
    pub state: String,
    pub preview: String,
    pub deduped: bool,
}

impl From<pb::metrics::ApprovalRaised> for MetricApproval {
    fn from(a: pb::metrics::ApprovalRaised) -> Self {
        Self { approval_id: a.approval_id, state: a.state, preview: a.preview, deduped: a.deduped }
    }
}

/// A period start must be a date (YYYY-MM-DD); the kernel checks the grain.
fn need_dates(starts: &[String]) -> Result<(), String> {
    if starts.is_empty() {
        return Err("name at least one period".into());
    }
    for s in starts {
        let ok = s.len() == 10
            && s.chars().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() });
        if !ok {
            return Err(format!("period start {s:?} is not YYYY-MM-DD"));
        }
    }
    Ok(())
}

impl Transport {
    async fn metrics_client(&self) -> Result<MetricsSetupClient<Authed>, String> {
        let (channel, interceptor) = self.authed_channel().await?;
        Ok(MetricsSetupClient::with_interceptor(channel, interceptor)
            .max_decoding_message_size(MAX_MESSAGE_BYTES)
            .max_encoding_message_size(MAX_MESSAGE_BYTES))
    }

    /// Every installed metric version with its go-live state.
    pub async fn setup_list_metric_versions(&self) -> Result<Vec<MetricVersion>, String> {
        let mut client = self.metrics_client().await?;
        let r = client
            .list_metric_versions(Request::new(pb::metrics::ListMetricVersionsRequest {}))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.versions.into_iter().map(Into::into).collect())
    }

    /// Check periods of a version against its source report.
    pub async fn setup_check_metric_periods(
        &self,
        metric_id: String,
        version: i32,
        period_starts: Vec<String>,
        uploads: Vec<MetricUpload>,
    ) -> Result<MetricChecks, String> {
        need_dates(&period_starts)?;
        if uploads.iter().any(|u| u.evidence.trim().is_empty()) {
            return Err("every uploaded figure says where it comes from".into());
        }
        let mut client = self.metrics_client().await?;
        let r = client
            .check_periods(Request::new(pb::metrics::CheckPeriodsRequest {
                metric_id,
                version,
                period_starts,
                uploads: uploads
                    .into_iter()
                    .map(|u| pb::metrics::Upload { period_start: u.period_start, value: u.value, evidence: u.evidence })
                    .collect(),
                reason: String::new(),
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(MetricChecks { checks: r.checks.into_iter().map(Into::into).collect(), deduped: r.deduped })
    }

    /// Ask a finance-role approver to accept a mismatched period.
    pub async fn setup_request_metric_acceptance(
        &self,
        check_id: String,
        reason: String,
        expiry_hours: f64,
    ) -> Result<MetricApproval, String> {
        if reason.trim().is_empty() {
            return Err("a written reason is required".into());
        }
        let mut client = self.metrics_client().await?;
        let r = client
            .request_period_acceptance(Request::new(pb::metrics::RequestPeriodAcceptanceRequest {
                check_id,
                reason,
                expiry_hours,
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }

    /// Ask the holders of the metric's owner role to put a version live.
    pub async fn setup_request_metric_golive(
        &self,
        metric_id: String,
        version: i32,
        check_ids: Vec<String>,
        expiry_hours: f64,
    ) -> Result<MetricApproval, String> {
        if check_ids.is_empty() {
            return Err("a go-live rests on at least one checked period".into());
        }
        let mut client = self.metrics_client().await?;
        let r = client
            .request_go_live(Request::new(pb::metrics::RequestGoLiveRequest {
                metric_id,
                version,
                check_ids,
                expiry_hours,
                reason: String::new(),
                command_id: new_command_id(),
            }))
            .await
            .map_err(map_status)?
            .into_inner();
        Ok(r.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_maps_its_state_reconciliation_and_checks() {
        let v: MetricVersion = pb::metrics::MetricVersion {
            r#ref: "sales.gross_margin@2".into(),
            metric_id: "sales.gross_margin".into(),
            version: 2,
            r#type: "derived".into(),
            owner_role: "finance_controller".into(),
            state: "mismatched".into(),
            reconciliation: Some(pb::metrics::Reconciliation {
                source: "connector".into(),
                report: "invoice_analysis.margin".into(),
                grain: "month".into(),
                currency_rounding: 2,
                ..Default::default()
            }),
            checks: vec![pb::metrics::PeriodCheck {
                check_id: "mchk_1".into(),
                period_start: Some(prost_types::Timestamp { seconds: 1_772_323_200, nanos: 0 }),
                matched: false,
                acceptance_pending: true,
                ..Default::default()
            }],
            ..Default::default()
        }
        .into();
        assert_eq!(v.metric_type, "derived");
        assert_eq!(v.reconciliation.as_ref().map(|r| r.currency_rounding), Some(2));
        assert_eq!(v.checks[0].period_start_unix_ms, 1_772_323_200_000);
        assert!(v.checks[0].acceptance_pending);
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["ref"], "sales.gross_margin@2");
    }

    #[test]
    fn period_starts_are_dates() {
        assert!(need_dates(&["2026-03-01".into()]).is_ok());
        assert!(need_dates(&[]).is_err());
        assert!(need_dates(&["2026-3-1".into()]).is_err());
        assert!(need_dates(&["March".into()]).is_err());
    }
}
