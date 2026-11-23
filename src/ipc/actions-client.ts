/* The proposed-actions plane's IPC (ADR-0169 D9; ENG-2697; capability
 * `proposed-actions`). Spread into `ipc` in client.ts; the mock twin is
 * ipc/actions-mock.ts.
 *
 * Every method invokes a Tauri command in src-tauri/src/actions.rs (+ lib.rs).
 * The caller is the signed-in person; the kernel reads each record through
 * its approval fence.
 */

import { invoke } from '@tauri-apps/api/core';
import type * as d from './types-actions';

export const actionsClient = {
  /** The decision records of one action you may see, oldest first; empty when none is visible. */
  listDecisionRecords: (actionKey: string): Promise<d.DecisionRecord[]> =>
    invoke<d.DecisionRecord[]>('op_list_decision_records', { action_key: actionKey }),
  /** The action approvals you may answer, each with its proposal's decision part (ENG-2721). */
  listActionsToApprove: (): Promise<d.ActionToApprove[]> => invoke<d.ActionToApprove[]>('op_list_actions_to_approve'),
};
