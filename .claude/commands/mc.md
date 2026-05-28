---
description: Mission_Control dispatcher — routes to adopt | audit | reconcile | status | publish based on the first argument.
---

# /mc

Dispatcher for Mission_Control. The user typed `/mc <subcommand>` — read `$ARGUMENTS` to decide which skill to invoke.

| Subcommand | Skill to load | Purpose |
| --- | --- | --- |
| `adopt` | `mission-control/skills/analyzer.md` (then chain `publish`) | Scan this project, propose 5–12 components, write `mission-control.config.json`, mirror to the central dashboard |
| `audit` | `mission-control/skills/audit.md` (then chain `publish`) | Find up to 8 real issues, append them as findings |
| `reconcile` | the Reconciliation section of `mission-control/skills/audit.md` (then chain `publish`) | Pick up `mc.pending.json`, apply APPLY/SKIP actions the user clicked in the dashboard, implement applied fixes |
| `status` | inline (no skill) | Print one-screen snapshot: project name, current phase, overall health %, component counts by status, top 3 open findings, pending-action flag if `mc.pending.json` exists |
| `publish` | inline (no skill) | Copy this project's `mission-control.config.json` to the central mirror at `$MC_ROOT/configs/<id>.json`, stamp `last_synced_at`, register in `$MC_ROOT/projects.json` if new |

## Behaviour

1. Read `$ARGUMENTS`. The first word is the subcommand.
2. If `$ARGUMENTS` is empty or the word isn't in the table, print a one-line list of the five subcommands and stop.
3. Otherwise load the matching skill (or run the inline procedure) and execute it.
4. **Always present user decisions via `AskUserQuestion`** — never as prose. Confirm in one line, then act.
5. After any subcommand that writes the config, chain into `publish` automatically. Do not ask for confirmation between the chained steps.

## Environment

`$MC_ROOT` should point at the Mission_Control repo on the user's machine. If unset, ask the user once and remember the answer in the conversation. Default for Windows users: `~/Mission_Control`.
