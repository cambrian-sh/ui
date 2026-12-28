# Studio redesign playbook

How to redesign a Cambrian Studio screen so it matches the screens already done.
Status (what is done, what is next, who holds it) lives in HQ tickets tagged
`studio-redesign`, not here. This file is the how.

## Direction (decided with Doruk, 2026-10)

- **Themes.** Light and dark are the defaults and follow the OS. Nocturne (the
  original lavender palette) stays as an option. Every change is checked in both
  light and dark.
- **Palette "Emerald".** Green is the primary button and live state. Sky blue is
  for links, focus and selection. Flat colour only: no gradients, no
  multi-colour decoration. Primary buttons are coloured, never near-black or
  near-white.
- **Feel.** Notion/Vercel-style: calm, neutral surfaces, colour only where it
  carries meaning (state, action, selection).
- **No feature may be lost.** A redesign changes how a screen looks and reads,
  never what it can do. Every control, state and message stays reachable.
- **Doruk sees before/after images** for every screen group before the next one
  starts. He may send inspiration screenshots per section; follow them when given.
- **Vocabulary.** A kernel "session" is shown to users as a "task". Wire names,
  RPCs and types keep "session". Don't invent new product terms in copy.

## Tokens (`src/design-system/styles/tokens.css`)

Use tokens, never raw colours.

| Need | Token |
| --- | --- |
| Page, panel, raised chip | `--bg-canvas`, `--bg-surface`, `--bg-elevated` |
| Text | `--fg-primary`, `--fg-secondary`, `--fg-muted` |
| Primary action, active tab underline | `--button-primary-bg` |
| Live / running dot | `--status-live` |
| Warning, error, ok | `--status-warn`, `--status-err`, `--status-ok` |
| Link text | `--color-accent-500` |
| Selected row | `--list-row-bg-selected`; hover `--list-row-bg-hover` |
| Focused input border | `--input-border-focus` |
| Card border | `--card-border`; hairlines `--border-subtle` |
| Side padding of a page | `--page-gutter` (1.5rem) |
| Radii | `--radius-sm` 4, `--radius-md`, `--radius-lg` 8, `--radius-xl` 12 |

`--elevation-1` is only a 1px ring. For a soft lift use a small explicit shadow.

## Type utilities (`styles/type.css`)

`type-page-title`, `type-page-description`, `type-section-title`, `type-label`,
`type-status`, `type-figure`. Body text is 13–14px sans; secondary lines 12–12.5px.
Monospace is for ids, code, versions and raw values only, never for labels or prose.

## Shared components (`@/design-system/components`)

`PageHeader` (title, description, meta, actions, children), `SectionHeader`,
`Stat`, `Callout` (tone, title, action), `KeyValue`, `Badge` (variant, dot),
`Card` (tone, interactive), `EmptyState` (icon, className), `ChatInput`,
`Button`, `Tabs`. Reach for these before writing a new styled block.

## Patterns

- **One `PageHeader` per screen**, as the page's `h1`. Holdings or summary
  figures go in its `children` (see Knowledge).
- **Tabs** are underline tabs: `-mb-px border-b-2 py-2.5 text-[13px] font-medium`,
  active `border-[var(--button-primary-bg)] text-[var(--fg-primary)]`, idle
  `border-transparent text-[var(--fg-muted)]`. Not tinted pills.
- **Reading columns** are centred:
  `mx-auto w-full max-w-[780px..880px] px-[var(--page-gutter)]`.
- **Composer / ask boxes** are one rounded-xl box holding the field and a small
  send button, with a focus-within ring of 3px at 22% of `--input-border-focus`.
- **Lists** are bordered `--radius-lg` containers; rows separated by
  `border-b … last:border-b-0` on the row element itself (not a child).
- **Notices** use `Callout`. Plugin skew/absent notices come from `PluginSurface`
  and already sit inside the gutter.
- **Lowercase wire strings** (states, kinds) are shown capitalised with
  `inline-block first-letter:uppercase`, so the DOM text, and the tests that read
  it, stay unchanged.
- **Chips** for tags and types: `rounded-full border border-[var(--border-subtle)]
  px-2 py-0.5 text-[11px]`, sentence case.

## Screens already redesigned

Shell and nav, Home, Inbox, Tasks and the task page, Plans in flight, Chat,
Memory, Knowledge (Ask, Explore, Contradictions). Use them as the reference for
anything not covered above. The Knowledge Objects and Ontology tabs were added
after that work and are not yet redesigned.

## Workflow for one screen group

1. Claim the group's HQ ticket. Read the screen's code and tests first.
2. Start the mock: `VITE_USE_MOCK_IPC=1 bun run dev` (port 1420). Other edge
   states: `?scenario=empty|degraded|viewer|disconnected`.
3. Take "before" shots from the unchanged code:
   `python3 scripts/redesign/shots.py routes before "scope,telegram"`.
4. Redesign. Keep every behaviour; fix real bugs you find and log them on the
   ticket (the earlier groups found four).
5. Check: `bunx tsc --noEmit -p .` and `bunx vitest run` must both pass. When a
   copy change breaks a test, update the test to the new copy, never delete it.
6. Take "after" shots into `after/`, then
   `python3 scripts/redesign/shots.py compare before after cmp light-scope.png …`
   and send the composites to Doruk.
7. Commit on a branch (never `main`), one commit per group, and don't push
   without asking. Never commit `DESIGN.md`, `.omo/` or `.scratch/`.
8. Close the ticket with the commit, the screens covered and the checks run.

## Known traps

- A mock method that uses `this` breaks when passed unbound
  (`useKernelQuery(key, ipc.foo)`); wrap it: `() => ipc.foo()`. The real client's
  methods are arrow functions, so this only shows up in the mock.
- `formatTokenCount` already appends "tokens".
- The Plans in flight 1–9 hotkey test is flaky in a full run and passes alone.
