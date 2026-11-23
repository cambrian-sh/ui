/* The Today queue plane's IPC (ADR-0168 D9; ENG-2638; capability `today-queue`).
 * Spread into `ipc` in client.ts; the mock twin is ipc/today-mock.ts.
 *
 * Every method invokes a Tauri command in src-tauri/src/today.rs (+ lib.rs).
 * The caller is the signed-in person; approvals are answered with
 * `answerApproval` (the hub), never here. `command_id` is generated in the
 * Rust core.
 */

import { invoke } from '@tauri-apps/api/core';
import type * as d from './types-today';

export const todayClient = {
  /** The signed-in person's items: open and cleared monitor items, and approvals they may answer. */
  listTodayItems: (includeClosed = false): Promise<d.TodayItem[]> =>
    invoke<d.TodayItem[]>('op_list_today_items', { include_closed: includeClosed }),
  /** Close one of your monitor items with a reason; `note` is the audit reason. */
  closeTodayItem: (itemId: string, reason: d.CloseReason, note = ''): Promise<d.TodayCloseResult> =>
    invoke<d.TodayCloseResult>('op_close_today_item', { item_id: itemId, reason, note }),
  /** One incident as you may see it: the visible members with their evidence (ADR-0168 D6). */
  getIncident: (incidentId: string): Promise<d.Incident> => invoke<d.Incident>('op_get_incident', { incident_id: incidentId }),
  /** Take an item out of an incident with a reason; it never rejoins it. */
  ungroupIncidentItem: (incidentId: string, itemId: string, reason: string): Promise<d.UngroupResult> =>
    invoke<d.UngroupResult>('op_ungroup_incident_item', { incident_id: incidentId, item_id: itemId, reason }),
  /** Precision of the monitors you own (every monitor for an Operator), noisiest first. */
  listMonitorPrecision: (): Promise<d.MonitorPrecision[]> =>
    invoke<d.MonitorPrecision[]>('op_list_monitor_precision'),
};
