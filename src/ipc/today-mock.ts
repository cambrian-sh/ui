/* Mock twin of ipc/today-client.ts (dev mock mode, VITE_USE_MOCK_IPC=1, tests
 * and screenshots): a planner's Today with a late order, a cannot-check item
 * and an approval waiting for them.
 */

import type * as d from './types-today';

const H = 3_600_000;

export function createTodayMock() {
  const now = Date.now();
  const rank = (deadline: number): d.TodayRankInputs => ({
    deadline_unix_ms: deadline,
    loss: null,
    loss_status: 'not_estimated',
    confidence: null,
    actionability: '',
  });
  const items: d.TodayItem[] = [
    {
      id: 'monitor_episode:mep_late_so7', kind: 'monitor_episode', ref_id: 'mep_late_so7', person: 'user:alice',
      title: 'Orders slipping past their promised date', object_id: 'sale_order/SO-0007', class: 'other',
      rank: rank(now + 2 * H), evidence: ['ev_0b6f6f2e-41c4-4f6e-9a1e-2f3d4c5b6a71'], rule: 'order.late@1',
      monitor_id: 'late-orders', monitor_version: 1, state: 'open', cannot_check: false, reasons: [],
      opened_at_unix_ms: now - 2 * H, updated_at_unix_ms: now - H, closed_at_unix_ms: 0, closed_by: '', close_reason: '', loss_citation: '', loss_cause: '', incident_id: 'inc_so7',
    },
    {
      id: 'monitor_episode:mep_late_so9', kind: 'monitor_episode', ref_id: 'mep_late_so9', person: 'user:alice',
      title: 'Orders slipping past their promised date', object_id: 'sale_order/SO-0009', class: 'data_quality',
      rank: rank(now + 3 * H), evidence: [], rule: 'order.late@1', monitor_id: 'late-orders', monitor_version: 1,
      state: 'open', cannot_check: true,
      reasons: [{ kind: 'stale', input: 'promised_date', detail: 'last read 3 days ago; the limit is 1 day' }],
      opened_at_unix_ms: now - H, updated_at_unix_ms: now - H, closed_at_unix_ms: 0, closed_by: '', close_reason: '', loss_citation: '', loss_cause: '', incident_id: '',
    },
    {
      id: 'approval:appr-move-so7', kind: 'approval', ref_id: 'appr-move-so7', person: 'user:alice',
      title: 'Move the delivery date of SO-0007 to 3 Dec in Odoo', object_id: 'action/act-so7', class: 'other',
      rank: rank(now + 6 * H), evidence: [], rule: '', monitor_id: '', monitor_version: 0, state: 'pending',
      cannot_check: false, reasons: [], opened_at_unix_ms: now - 0.5 * H, updated_at_unix_ms: now - 0.5 * H,
      closed_at_unix_ms: 0, closed_by: '', close_reason: '', loss_citation: '', loss_cause: '', incident_id: '',
    },
  ];
  let closed = 0;
  const incident: d.Incident = {
    incident_id: 'inc_so7', group: 'order-trouble', opened_at_unix_ms: now - 2 * H, hidden: 1,
    members: [
      {
        item_id: 'monitor_episode:mep_late_so7', monitor_id: 'late-orders', object_id: 'sale_order/SO-0007', joined_at_unix_ms: now - 2 * H,
        evidence: {
          basis: 'shared_object', with_item_id: 'monitor_episode:mep_credit_so7', objects: ['sale_order/SO-0007'], link_id: '', link_relation: '',
          relationship: '', relationship_revision: 0, gap_seconds: 1800, versions: ['late-orders@1', 'credit-hold@2'],
        },
        ungrouped: false, ungrouped_at_unix_ms: 0, ungrouped_by: '', ungroup_reason: '',
      },
      {
        item_id: 'monitor_episode:mep_credit_so7', monitor_id: 'credit-hold', object_id: 'sale_order/SO-0007', joined_at_unix_ms: now - 2 * H,
        evidence: {
          basis: 'shared_object', with_item_id: 'monitor_episode:mep_late_so7', objects: ['sale_order/SO-0007'], link_id: '', link_relation: '',
          relationship: '', relationship_revision: 0, gap_seconds: 1800, versions: ['credit-hold@2', 'late-orders@1'],
        },
        ungrouped: false, ungrouped_at_unix_ms: 0, ungrouped_by: '', ungroup_reason: '',
      },
    ],
  };

  return {
    async listTodayItems(includeClosed = false): Promise<d.TodayItem[]> {
      return items.filter((i) => includeClosed || i.state !== 'closed').map((i) => ({ ...i }));
    },
    async closeTodayItem(itemId: string, reason: d.CloseReason, _note = ''): Promise<d.TodayCloseResult> {
      const it = items.find((i) => i.id === itemId);
      if (!it) throw new Error(`NotFound: no such item ${itemId}`);
      if (it.kind === 'approval') throw new Error('FailedPrecondition: an approval is answered on the approval hub');
      if (it.state === 'closed') return { item: { ...it }, deduped: true };
      Object.assign(it, { state: 'closed', close_reason: reason, closed_by: it.person, closed_at_unix_ms: Date.now() });
      closed++;
      return { item: { ...it }, deduped: false };
    },
    async getIncident(incidentId: string): Promise<d.Incident> {
      if (incidentId !== incident.incident_id) throw new Error(`NotFound: no incident ${incidentId}`);
      return { ...incident, members: incident.members.map((m) => ({ ...m })) };
    },
    async ungroupIncidentItem(incidentId: string, itemId: string, reason: string): Promise<d.UngroupResult> {
      if (!reason.trim()) throw new Error('InvalidArgument: a reason is required');
      if (incidentId !== incident.incident_id) throw new Error(`NotFound: no incident ${incidentId}`);
      const m = incident.members.find((x) => x.item_id === itemId);
      if (!m) throw new Error(`NotFound: ${itemId} is not in ${incidentId}`);
      if (m.ungrouped) return { incident: await this.getIncident(incidentId), deduped: true };
      Object.assign(m, { ungrouped: true, ungrouped_at_unix_ms: Date.now(), ungrouped_by: 'user:alice', ungroup_reason: reason });
      const it = items.find((i) => i.id === itemId);
      if (it) it.incident_id = '';
      return { incident: await this.getIncident(incidentId), deduped: false };
    },
    async listMonitorPrecision(): Promise<d.MonitorPrecision[]> {
      const fixed = 7 + items.filter((i) => i.close_reason === 'fixed').length;
      const falseAlarm = 2 + items.filter((i) => i.close_reason === 'false_alarm').length;
      const total = 12 + closed;
      return [
        {
          monitor_id: 'late-orders', owner: 'user:alice', latest_version: 1, closed: total, fixed, false_alarm: falseAlarm,
          cleared_by_itself: total - fixed - falseAlarm, has_data: true, precision: fixed / total, false_alarm_rate: falseAlarm / total,
        },
      ];
    },
  };
}
