/**
 * CAMBR-DF299: ui's `web` CI job must pass on GitHub, and HQ's commit gate must
 * run the same type check, so that a fault in one shows in the other.
 *
 * The job failed for three reasons, each checked here against the files that
 * decide it:
 * - `.github/workflows/ci.yml` took `bun-version: latest`, so a new Bun release
 *   (1.4.5, 1.5.0) refused the frozen lockfile with no change in ui.
 * - `vite.config.ts` uses Node (`node:path`, `process`, `__dirname`), but the
 *   program that checks it (`tsconfig.node.json`) had no Node types and no
 *   `lib`, so `bun run typecheck` failed in a clean checkout.
 * - The commit gate in `.hq/repo.yaml` ran only `tsc --noEmit`, the first half of
 *   `bun run typecheck`, so HQ never checked `vite.config.ts`.
 *
 * The end-to-end proof is the job's own commands in a clean Linux container;
 * this test keeps the configuration from drifting back.
 */
import { describe, expect, it } from 'vitest';
import ciYml from '../../.github/workflows/ci.yml?raw';
import repoYaml from '../../.hq/repo.yaml?raw';
import packageJson from '../../package.json?raw';
import tsconfigNode from '../../tsconfig.node.json?raw';

/** The text of one top-level job in ci.yml, up to the next job. */
function job(yml: string, name: string): string {
  const m = yml.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`));
  if (!m) throw new Error(`job ${name} not found in ci.yml`);
  return m[1];
}

/** The command of one commit gate in .hq/repo.yaml. */
function gateCommand(yaml: string, name: string): string {
  const m = yaml.match(
    new RegExp(`- name: ${name}\\n\\s+command: (.+)`),
  );
  if (!m) throw new Error(`gate ${name} not found in .hq/repo.yaml`);
  return m[1];
}

describe('CAMBR-DF299 the web CI job and the commit gate', () => {
  it('pins the Bun version of the web job', () => {
    const web = job(ciYml, 'web');
    const version = web.match(/bun-version:\s*(\S+)/);
    expect(version, 'the web job names no bun-version').not.toBeNull();
    expect(version![1]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('gives the program that checks vite.config.ts the Node types', () => {
    const pkg = JSON.parse(packageJson) as {
      devDependencies?: Record<string, string>;
    };
    expect(pkg.devDependencies?.['@types/node']).toBeDefined();

    const options = (
      JSON.parse(tsconfigNode) as {
        compilerOptions: { types?: string[]; lib?: string[] };
      }
    ).compilerOptions;
    expect(options.types).toContain('node');
    expect(options.lib, 'tsconfig.node.json sets no lib').toBeDefined();
  });

  it('runs the same type check in the commit gate as in CI', () => {
    expect(job(ciYml, 'web')).toContain('bun run typecheck');
    expect(gateCommand(repoYaml, 'typecheck')).toContain('bun run typecheck');
  });
});
