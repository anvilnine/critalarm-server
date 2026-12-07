# Crit Alarm: rules for every agent

You are building Crit Alarm. Read, in this order, before touching code:
1. docs/api.md          is the contract. Build to this. Never edit it inside a task. (In the app and site repos it is a generated copy; the source is critalarm-server/docs/api.md.)
2. docs/ARCHITECTURE.md is how the pieces fit and the folder layout.
3. The task file you were given. It is self-contained; it includes the product commitments that apply to you.

Commitments made to Apple that no task may break: critical delivery defaults OFF per topic; every topic has a token; the app never generates alerts and never inspects content; the alarm stops on acknowledge; the user can disable critical delivery per topic or in Settings.

## Non-negotiables
- Critical delivery on a topic defaults to OFF. Never change this default.
- Every topic has a token. There are no public topics.
- The `incident` package does not import from `push` or `relay`. It emits events.
- Timers are database rows, never in-memory only.
- Do not add features not in your task. If you think one is needed, write it in the PR description under "Suggested follow-ups" and stop.
- Do not invent API routes, fields, or headers. If api.md does not cover what you need, stop and report; do not guess.

## Tests
A test earns its place by catching a bug a person would ship. If you cannot name that bug, do not
write the test. Slow, noisy suites cost every agent on every run.

- Write tests for: state transitions (the incident machine, alarm and acknowledge, cubits that
  decide what the user can do), the API client and routes against `api.md`, money and access
  decisions, storage and migrations, security and trust checks, parsing of outside input, time
  logic on a fake clock, and the four Apple commitments above.
- Never write: widget or screen tests, tests that pin copy, colors, sizes, durations or animation
  timings, tests of generated code (`freezed`, JSON), getters, enum values or anything the
  analyzer already proves, tests that read repo source files, tests of dev-only screens and
  tools, tests that wait on real timers.
  Exceptions: a check that keeps two copies in step where the compiler cannot (Dart and native
  constants, the router and the link parser, translation tables), and the guard on an action that
  cannot be undone, such as deleting an account.
- One unit, one test file. Add cases to the unit's existing file. A new file only for a new unit.
- A flaky test is fixed or deleted in the same branch that found it. Never rerun it until green.
- Server: every state transition in the incident machine has a test using a fake clock. Every
  ntfy header alias has a test. Every error code in api.md section 1.8 has a test.
- Run only the tests for what you changed (`make test-changed` in the app, the touched files with
  `npx vitest run <files>` in the server). The full suite runs once per merge, by the orchestrator.
- UI is verified by screenshot. Attach one to the PR for any screen you touch.

## Code
- TypeScript strict. No `any`. Node 22.
- Flutter: follow the design system in the repo. Cubit/Bloc, go_router, freezed, as the template does. Do not introduce a state-management library.
- Astro: follow the template. No new frameworks.
- Small commits with plain messages. One task = one branch = one PR.

## Definition of done
- The acceptance list in the task file passes.
- The touched tests, the analyzer or type check, and the build pass. The full suite is the
  orchestrator's, once per merge.
- PR description has: what was built, how to verify it by hand, screenshots for UI, suggested follow-ups.
- Nothing outside the task's file scope was changed. If you had to, say why.
- Your temp files are deleted, and the report ends with `agent-finish <branch>` output whose only
  open line is the unmerged PR (workspace `AGENTS.md` rule 10).

## Running under /goal
- Your task file ends with a `/goal` line. That line is your stopping condition. Nothing else is.
- The evaluator judges from what you show in the transcript. After every meaningful step, paste the command you ran and its output: test summary, `git diff --name-only`, build result. Work you did not show did not happen.
- Do not declare done. Show the evidence and let the evaluator decide.
- If you hit the turn cap without meeting the condition, write BLOCKED.md with what remains and stop.

## When stuck
Write what you tried and what blocked you in the PR or a `BLOCKED.md` in the task folder. Do not work around a blocker by changing the contract or another package.

---

## This repo

`critalarm-server`. Public, AGPL-3.0. The server and the relay are the same
binary; which one you get is the `MODE` setting, `selfhosted`, `relay` or
`hosted` (ARCHITECTURE §3, api.md §3.4).

**Stack.** Node 22, TypeScript strict, Hono, SQLite through `better-sqlite3`.
One long-lived process, because the incident repeat loop is a timer scan over
database rows. No build step in dev: `tsx` runs the TypeScript directly.

**Commands.**

| What | Command |
|---|---|
| Test | `npm test` |
| Build | `npm run build` (this is `tsc --noEmit`; nothing is emitted, the runtime is `tsx`) |
| Type check | `npm run type-check` |
| Run it | `npm start`, listens on `PORT` or 8080 |

**Folder layout** (ARCHITECTURE §12). `ls src/` is the check; this is it as of
`v0.1.9`:

```
src/
  ingress/       ntfy-compatible handlers
  incident/      state machine, timer scan. no push imports.
  relay/         client (forward) + server (accept), both, switched by config
  push/          apns.ts, fcm.ts, dispatcher.ts
  store/         better-sqlite3, migrations
  tier/          caps, revenuecat webhook and reconcile
  auth/          better-auth, sign-in link and switch, account merge
  admin/         admin token routes
  stats/         counts for the site
  check/         the weekly check: routes, the scan, what it stores
  v1/            topics, tokens, incidents, account routes
  config.ts
  main.ts        entry point
  cli.ts         the operator command (critalarm account delete)
docs/api.md      the contract
Dockerfile       node:22-alpine, multi-arch
docker-compose.yml
```

**Where the docs are.**

- `docs/api.md` is the contract, and this repo is its home. Every other repo
  holds a generated copy. No PR may change it. If it is wrong, stop and say so.
- `docs/ARCHITECTURE.md` is the technical extract. Change it when the design
  changes, not to describe code you just wrote.
- `CHANGELOG.md` tracks the contract's version, not the binary's.
- There is no `docs/design-system/` here. The server has no UI.

**Public repo.** Never commit a key, a `.p8`, a service account, a `.env`, or a
price. Push credentials live in the deployment, not here.
