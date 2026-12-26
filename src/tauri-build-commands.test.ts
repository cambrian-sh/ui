// @vitest-environment node
/**
 * CAMBR-DF305: Tauri runs `beforeDevCommand` and `beforeBuildCommand` from
 * the ui/ root before it starts or packages the app. When such a command
 * runs a package.json script as `bun <script>`, a Bun built-in with the same
 * name wins: `bun build` ran Bun's own bundler, which stopped with "Missing
 * entrypoints", so `cargo tauri build` had no `dist/` to package. Only
 * `bun run <script>` always runs the script.
 */
import { describe, it, expect } from 'vitest';

// The webview tsconfig carries no Node types, so `node:fs` is loaded through
// a string-typed specifier, as command-parity.test.ts does (ENG-2037). Paths
// are relative to the ui/ package root, where vitest runs.
type Fs = { readFileSync(file: string, encoding: 'utf8'): string };
const fsModule: string = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as Fs;

type TauriBuild = { beforeDevCommand: string; beforeBuildCommand: string; frontendDist: string };
const tauriBuild = (JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as { build: TauriBuild }).build;
const scripts = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts;

// bunSteps splits a command such as "bun install && bun run build" into its
// bun steps, each as its words after "bun".
function bunSteps(command: string): string[][] {
  return command
    .split('&&')
    .map((step) => step.trim().split(/\s+/))
    .filter((words) => words[0] === 'bun')
    .map((words) => words.slice(1));
}

describe('Tauri build commands (CAMBR-DF305)', () => {
  const commands = {
    beforeDevCommand: tauriBuild.beforeDevCommand,
    beforeBuildCommand: tauriBuild.beforeBuildCommand,
  };

  it('CAMBR-DF305 runs every package script through bun run, so no Bun built-in shadows it', () => {
    for (const [name, command] of Object.entries(commands)) {
      for (const words of bunSteps(command)) {
        if (words[0] === 'run') {
          expect(scripts, `${name}: "bun run ${words[1]}" names no package script`).toHaveProperty([words[1]]);
          continue;
        }
        expect(scripts[words[0]], `${name}: "bun ${words.join(' ')}" must be "bun run ${words[0]}"`).toBeUndefined();
      }
    }
  });

  it('CAMBR-DF305 builds the web part into the folder Tauri packages', () => {
    const runs = bunSteps(tauriBuild.beforeBuildCommand).filter((w) => w[0] === 'run').map((w) => w[1]);
    expect(runs).toContain('build');
    expect(scripts.build).toMatch(/vite build/);
    // vite writes to dist/ by default; Tauri's frontendDist is relative to src-tauri/.
    expect(tauriBuild.frontendDist).toBe('../dist');
  });
});
