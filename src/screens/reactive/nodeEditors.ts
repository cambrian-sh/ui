import type { GraphNode } from "@/ipc/types";

/**
 * What is EDITABLE on each node kind, and as what.
 *
 * The mirror discipline of `nodeVocabulary.ts` applies: this file names keys
 * and input shapes so a form can render before any kernel call returns, and it
 * decides NOTHING — every rule about a value lives in the compiler, which the
 * canvas asks on each change. A key listed here that the compiler refuses
 * still lands in the draft; the refusal names the constraint and the fix.
 *
 * What is deliberately NOT here is as load-bearing as what is:
 *
 * - `apply_mapping` (and the legacy identity keys on `save_to_memory`):
 *   `ingress_id` + `mapping_revision` name WHICH transform runs — pinned at
 *   arm time. A free-text box over them would let a typo silently apply a
 *   different transform to live data. They stay visible in the inspector and
 *   change through the studio's lifecycle, not through a form — which is why
 *   `apply_mapping` has NO editable surface at all.
 * - `decide`'s prompt edits reset approval kernel-side; the form carries the
 *   key anyway because authoring it IS the point — the reset is the kernel's
 *   rule to enforce, not this file's to pre-empt.
 */

export type EditorFieldKind =
  /** One CEL expression. Gets the field picker. */
  | "expression"
  /** Plain text: a channel, a stream name, a worker id. */
  | "string"
  /** A number: caps, limits. */
  | "number"
  /** One of a closed set the runtime defines. */
  | "select"
  /** A list of plain strings: drops, tags, an allowlist. */
  | "stringList"
  /** A list of CEL expressions: switch cases. Each gets the picker. */
  | "exprList"
  /** field → CEL expression: a map's `set`. Values get the picker. */
  | "exprRecord";

export interface EditorField {
  key: string;
  label: string;
  kind: EditorFieldKind;
  /** For `select`: the closed set, verbatim from the runtime. */
  options?: string[];
  /** One sentence of guidance, in the operator's terms. */
  hint?: string;
  /**
   * A boolean expression — a CONDITION. These get the row builder
   * (field · comparison · value) with the raw expression one toggle away;
   * non-boolean expressions (a template, a URL, a computed field) are prose
   * with holes in it, which rows cannot say, so they stay textual.
   */
  boolean?: boolean;
}

/**
 * The editable surface of one kind, in reading order: the field that IS the
 * node first, footnotes after — the same ranking `configLines` renders by.
 */
export function editorFields(kind: string): EditorField[] {
  switch (kind) {
    case "choice":
      return [
        {
          key: "condition",
          label: "when",
          kind: "expression",
          boolean: true,
          hint: "True goes down `true`, everything else down `false`. Both ports must be wired or terminated with a reason.",
        },
      ];
    case "switch":
      return [
        {
          key: "cases",
          label: "cases",
          kind: "exprList",
          hint: "First match wins, in this order; no match falls to `default`. A switch with no cases is refused.",
        },
      ];
    case "map":
      return [
        {
          key: "set",
          label: "set",
          kind: "exprRecord",
          hint: "Each field is computed, then drops are removed — fixed order, so a set may read a field a drop removes.",
        },
        {
          key: "drop",
          label: "drop",
          kind: "stringList",
          hint: "Top-level fields to remove, with everything under them.",
        },
      ];
    case "split":
      return [
        {
          key: "over",
          label: "over",
          kind: "expression",
          hint: "One item becomes one per member of this list. Downstream, `item` is the member.",
        },
        { key: "max_items", label: "max items", kind: "number" },
      ];
    case "foreach":
      return [
        { key: "over", label: "over", kind: "expression" },
        { key: "max_iterations", label: "max iterations", kind: "number" },
      ];
    case "repeat_until":
      return [
        {
          key: "until",
          label: "until",
          kind: "expression",
          boolean: true,
          hint: "The stated end. The cap below is what makes this pipeline's work computable before it runs.",
        },
        { key: "max_iterations", label: "cap", kind: "number" },
        { key: "next_state_from", label: "next state from", kind: "string" },
      ];
    case "aggregate":
      return [
        {
          key: "mode",
          label: "mode",
          kind: "select",
          // The runtime's own vocabulary (applyAggregate). `count` is the
          // default when unset.
          options: ["count", "collect", "sum", "min", "max", "avg"],
        },
        {
          key: "field",
          label: "field",
          kind: "string",
          hint: "For sum/min/max/avg: the numeric field to fold. Items missing it contribute nothing.",
        },
      ];
    case "save_to_memory":
      return [
        { key: "stream", label: "stream", kind: "string" },
        {
          key: "key",
          label: "key",
          kind: "expression",
          hint: "Saves are idempotent on this. Two items deriving the same key collapse into one record — the collision a dry run checks.",
        },
        { key: "tags", label: "tags", kind: "stringList" },
      ];
    case "notify":
      return [
        { key: "channel", label: "to", kind: "string" },
        { key: "template", label: "says", kind: "expression" },
        {
          key: "delivery_mode",
          label: "delivery",
          kind: "select",
          options: ["at_least_once", "at_most_once"],
          hint: "at_least_once: duplicates possible, nothing lost. at_most_once: no duplicates, work can be lost. There is no safe default.",
        },
      ];
    case "emit_event":
      return [{ key: "event_type", label: "event", kind: "string" }];
    case "dispatch_agent":
      return [
        { key: "agent_id", label: "agent", kind: "string" },
        { key: "capability", label: "capability", kind: "string" },
        {
          key: "delivery_mode",
          label: "delivery",
          kind: "select",
          options: ["at_least_once", "at_most_once"],
        },
      ];
    case "start_plan":
      return [{ key: "goal", label: "goal", kind: "expression" }];
    case "decide":
      return [
        {
          key: "prompt",
          label: "asks",
          kind: "expression",
          hint: "Editing this resets any approval — an approval that survived a prompt edit would approve a different prompt.",
        },
        {
          key: "read_fields",
          label: "may read",
          kind: "stringList",
          hint: "The allowlist. Every field here is a field an author of the payload can use to talk to the model — narrower is safer.",
        },
        { key: "model", label: "model", kind: "string" },
      ];
    case "fetch":
      return [
        { key: "url", label: "url", kind: "expression" },
        { key: "method", label: "method", kind: "string" },
      ];
    case "run_turn":
      return [{ key: "worker", label: "worker", kind: "string" }];
    // The agent form (ADR-0167 D2; premium pipeline/agentform.go
    // ParseAgentForm). form_schema is a JSON schema object, which no field
    // kind here can say; it stays visible in the inspector and is authored
    // with the workflow, not typed into a box.
    case "agent_form":
      return [
        { key: "agent", label: "agent", kind: "string", hint: "Required: the agent that fills the form." },
        { key: "block", label: "block", kind: "string", hint: "Required: the block this form fills." },
        {
          key: "tools",
          label: "tools",
          kind: "stringList",
          hint: "The only tools the agent may call in this step. The kernel refuses any other.",
        },
        { key: "max_attempts", label: "tries", kind: "number", hint: "How many tries before the step stops for a person." },
        { key: "instructions", label: "instructions", kind: "string" },
      ];
    // The analysis step (ADR-0167 D2; premium pipeline/platformstep.go). Every
    // key other than action belongs to the action; run_method reads method.
    case "platform_step":
      return [
        {
          key: "action",
          label: "action",
          kind: "string",
          hint: "Required: a platform action this deployment registers, such as run_method.",
        },
        { key: "method", label: "method", kind: "string", hint: "For run_method: the method as id@version." },
      ];
    // Write-back (ADR-0169 D2; premium actions/writeback.go). The action type
    // is pinned by version; the executor refuses a type it does not know.
    case "write_back":
      return [
        { key: "action_type", label: "action", kind: "string", hint: "Required: the declared action as id@version." },
        { key: "system", label: "system", kind: "string", hint: "Required: the source system to write to." },
        { key: "kind", label: "record kind", kind: "string", hint: "Required: the kind of record in that system." },
        { key: "operation", label: "operation", kind: "string", hint: "Leave empty when the action has only one." },
        {
          key: "on_behalf_of",
          label: "for",
          kind: "string",
          hint: "Required: the person the pipeline proposes for. The target is found with their read access.",
        },
        { key: "subject_field", label: "subject in", kind: "string", hint: "The item field holding the record's id." },
        { key: "parameters_field", label: "parameters in", kind: "string" },
        { key: "standing_authorization", label: "standing authorisation", kind: "string" },
      ];
    // The rule-reference step (ADR-0163 D8; premium pipeline/ruleref.go). The
    // pin is editable, unlike a mapping's: arming refuses a pin that is not an
    // approved, active version, so a typo is refused, never run.
    case "rule":
      return [
        {
          key: "rule_id",
          label: "rule",
          kind: "string",
          hint: "Required: the rule to check. What it says lives in the rule store, approved there.",
        },
        {
          key: "rule_version",
          label: "version",
          kind: "number",
          hint: "Required: the approved version this pipeline is pinned to. A newer approval does not change it.",
        },
        {
          key: "subjects",
          label: "for objects",
          kind: "stringList",
          hint: "Fixed object ids to check. Use this, the item field below, or both.",
        },
        { key: "subject_field", label: "objects in", kind: "string" },
        {
          key: "view",
          label: "view",
          kind: "select",
          options: ["observed", "reconstructed"],
          hint: "The as-of view the rule reads its inputs in; observed when unset.",
        },
      ];
    // The wait steps (ADR-0167 D2, D15). The runtime reads these keys in
    // premium pipeline/stepwait.go parseWaitConfig; the compiler refuses a
    // missing deadline or a timer with not exactly one of its three times.
    case "timer":
      return [
        {
          key: "after",
          label: "after",
          kind: "string",
          hint: "A delay such as \"30m\" or \"72h\". Set exactly one of after, at or at time in.",
        },
        {
          key: "at",
          label: "at",
          kind: "string",
          hint: "A fixed time, RFC 3339 (2026-12-01T09:00:00Z).",
        },
        {
          key: "at_field",
          label: "at time in",
          kind: "string",
          hint: "The item field that holds the time.",
        },
      ];
    case "human_wait":
      return [
        {
          key: "prompt",
          label: "asks",
          kind: "string",
          hint: "What the person is asked. They answer in the approval hub.",
        },
        {
          key: "expires_after",
          label: "deadline",
          kind: "string",
          hint: "Required: how long to wait, such as \"72h\". No answer by then goes down `expired`.",
        },
        { key: "beneficiary_person", label: "on behalf of", kind: "string" },
        { key: "action_class", label: "approval class", kind: "string" },
      ];
    case "data_wait":
      return [
        {
          key: "kind",
          label: "kind",
          kind: "string",
          hint: "Required: the kind of data whose arrival ends the wait.",
        },
        { key: "logical_source", label: "from", kind: "string" },
        {
          key: "object_id",
          label: "object",
          kind: "string",
          hint: "One object, or leave empty and name the item field below.",
        },
        { key: "object_id_field", label: "object in", kind: "string" },
        {
          key: "request_id",
          label: "request",
          kind: "string",
          hint: "The data request this wait answers. Set this or request in, not both.",
        },
        { key: "request_id_field", label: "request in", kind: "string" },
        {
          key: "expires_after",
          label: "deadline",
          kind: "string",
          hint: "Required: how long to wait, such as \"72h\". No data by then goes down `expired`.",
        },
      ];
    default:
      return [];
  }
}

/** Read a config value in the shape the editor for it expects. */
export function editorValue(node: GraphNode, field: EditorField): unknown {
  const raw = node.config?.[field.key];
  switch (field.kind) {
    case "stringList":
    case "exprList":
      return Array.isArray(raw) ? raw : [];
    case "exprRecord":
      return typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? raw
        : {};
    case "number":
      return typeof raw === "number" ? raw : "";
    default:
      return typeof raw === "string" ? raw : "";
  }
}
