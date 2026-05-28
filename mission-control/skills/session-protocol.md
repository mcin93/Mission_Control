# Mission_Control session protocol

> This block is appended to a host project's `CLAUDE.md` during Mission_Control adoption. It tells Claude Code how to behave in future sessions on this project.

---

## Mission_Control is active in this project

This project has Mission_Control adopted. The dashboard config lives at `./mission-control.config.json`. The kit lives at `./mission-control/`. The user can open the dashboard with `mission-control/start.bat` (Windows) or `mission-control/start.sh` (POSIX).

**Visual over textual is the rule.** Before asking the user a long question or writing a long summary:
- Update the config
- Then ask in one line, or offer 2–4 short choices via AskUserQuestion

If a reply needs more than 3 short sentences, it probably belongs in the dashboard.

### When to refresh `mission-control.config.json`

Refresh **as a normal part of work**, not as a separate task. Specifically:

- **New component added** → add an entry to `components[]` and any new `connections[]`
- **Component finished** → set its `status: "healthy"` and `progress: 100`
- **Component started but in-progress** → set `progress` to a reasonable percentage
- **Bug discovered** → flip `status` to `warning` or `broken` AND append a finding via the audit skill
- **Component removed from the code** → delete the entry from `components[]` and any connections referencing it
- **Phase change** (e.g., moved from "scaffolding" to "polish") → update `current_phase`

Recompute `overall_health = 100 − 10*broken_count − 3*warning_count`, clamp to [0,100], after any status change.

### When to add findings

Whenever you encounter a real, concrete issue while working — security, performance, error handling, dead code, output quality — append a finding via `mission-control/skills/audit.md`. Don't batch them up; add them when you find them.

### When to RUN the audit skill

When the user says "run an audit", "check for issues", "what's wrong here", or after a major architectural change. The skill scans systematically and adds up to 8 ranked findings.

### Reconciling APPLY/SKIP

The dashboard surfaces APPLY/SKIP buttons next to each finding. Clicks go to browser localStorage (the host project can't read them directly). At the start of a session, ask the user once: "Any APPLY/SKIP actions queued from the dashboard?" If yes, process them per `mission-control/skills/audit.md` → Reconciliation.

### Publish to the central dashboard

Every time you update this project's `mission-control.config.json`, also copy it to:

```
$MC_ROOT/configs/<project-id>.json
```

…where `$MC_ROOT` is the env var pointing at the user's Mission_Control checkout (default `~/Mission_Control`), and `<project-id>` matches the entry in `$MC_ROOT/projects.json`. The central dashboard at `$MC_ROOT/mission-control/` reads from `configs/` to show this project in its dropdown.

If `$MC_ROOT/projects.json` does not yet have an entry for this project, append one:

```json
{ "id": "<project-id>", "name": "<Display name>", "config_path": "configs/<project-id>.json" }
```

This publish step is part of the same Claude turn as the config update — never leave the central dashboard stale.

### What NOT to do

- Do not edit files inside this project's `mission-control/`. That's the kit; it's read-only from the host project's perspective.
- Do not rename component `id`s after first creation. They are the join keys for findings and connections.
- Do not invent findings to fill the panel. An empty findings list is the correct state of a healthy project.
- Do not commit `mission-control.config.json` if the project is public and the components reveal sensitive architecture. Otherwise, commit it — it's part of the project.
