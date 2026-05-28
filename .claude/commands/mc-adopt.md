---
description: Add Mission_Control to the current project — scan code, propose components, write mission-control.config.json, mirror to the central dashboard.
---

# /mc adopt

Load and execute `mission-control/skills/analyzer.md` against the current working directory.

After it finishes:
1. Append the contents of `mission-control/skills/session-protocol.md` to the project's `CLAUDE.md` (create the file if missing).
2. Chain into `/mc publish` to register the project in the central dashboard's `projects.json` and copy the config to `$MC_ROOT/configs/<id>.json`.
3. Tell the user in one line: "Mission_Control adopted. Dashboard: `$MC_ROOT/mission-control/`."
