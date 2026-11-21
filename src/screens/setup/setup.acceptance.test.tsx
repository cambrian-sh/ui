/**
 * Acceptance test E2 of ADR-0172 (operations brain packages and setup,
 * accepted 2026-11-21, rev 2278): the setup screens in the operator console.
 * Written before the feature code (M11-T1, ENG-2558; working procedure: tests
 * written and agreed before code). The other ADR-0172 tests are in
 * cambrian-premium packages/acceptance_adr0172_test.go and cambrian-benchmarks
 * src/cambrian_bench/opsbrain_acceptance_a12.py.
 *
 * The setup screens do not exist yet (M11-T10). The test skips by default,
 * naming that ticket; with CAMBRIAN_ACCEPTANCE_RED=1 in the environment it runs
 * and fails naming the missing behaviour. The intended assertions are precise
 * comments; screen names are proposals the build ticket may change.
 *
 * Open owner question (listed on ENG-2558): who writes the hidden answer key
 * the time and errors are measured against.
 */
import { describe, expect, it } from "vitest";

const pending = "ENG-2567 (M11-T10 setup procedures in the operator console)";
const red = import.meta.env.CAMBRIAN_ACCEPTANCE_RED === "1";

describe("ADR-0172 setup screens", () => {
  // E2 Setup: a Cambrian team member maps an unseen test database to the
  // ontology, links identities, marks each property's history coverage,
  // connects a change log and confirms drafted domain knowledge through the
  // setup interface; time taken and errors are measured against a hidden
  // answer key (D8).
  //
  // Intended: each procedure (mappings, identity links, history coverage,
  // change log, domain knowledge, soft costs, roles) renders as a checklist
  // with the drafts, the evidence and confirm/fix/reject actions; nothing a
  // draft proposes is active until confirmed; the run records time per
  // procedure and errors against the hidden answer key, recorded with a run id.
  it.skipIf(!red)(`A12-E2 setup through the interface, measured (pending ${pending})`, () => {
    expect.fail(`ADR-0172 E2: no setup screens; pending ${pending}`);
  });
});
