// @vitest-environment node
/**
 * CAMBR-FT123: the vendored operator contract carries the derivation journal's
 * paused counts. Core's GetDerivationJournal reports jobs that wait on a spend
 * budget (most often the kernel's own) as `paused`, per kind and as a counter.
 * The UI speaks the vendored copy (proto/operator.proto, compiled by build.rs),
 * so a copy without the fields would drop the counts on the way to Studio.
 * Showing them in Studio is CAMBR-FT124.
 */
import { describe, it, expect } from 'vitest';

// The webview tsconfig carries no Node types; see command-parity.test.ts.
type Fs = { readFileSync(file: string, encoding: 'utf8'): string };
const fsModule: string = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as Fs;

function messageBody(proto: string, name: string): string {
  const start = proto.indexOf(`message ${name} {`);
  expect(start, `message ${name} is missing`).toBeGreaterThanOrEqual(0);
  return proto.slice(start, proto.indexOf('\n}', start));
}

describe('CAMBR-FT123 vendored operator contract', () => {
  const proto = readFileSync('proto/operator.proto', 'utf8');

  it('Scenario: ENGINE-REQ-36 The operator sees the pause (backlog per kind)', () => {
    expect(messageBody(proto, 'DerivationBacklogOp')).toMatch(/^\s*int32 paused = 6;$/m);
  });

  it('Scenario: ENGINE-REQ-36 The operator sees the pause (journal counter)', () => {
    expect(messageBody(proto, 'DerivationJournalCountersOp')).toMatch(/^\s*uint64 paused = 8;$/m);
  });
});
