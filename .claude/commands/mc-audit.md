---
description: Scan the current project for real issues, append up to 8 ranked findings to mission-control.config.json, mirror to dashboard.
---

# /mc audit

1. If `mc.pending.json` exists at the project root, run `/mc reconcile` first (silently, just to clear the queue).
2. Load and execute `mission-control/skills/audit.md` against the current working directory.
3. Show the proposed findings to the user via `AskUserQuestion` ("Add these N findings to the dashboard?") with options: *Yes, all* / *Yes, drop [free text]* / *Cancel*.
4. On confirmation, write the findings to `mission-control.config.json`, stamp `last_synced_at`, then chain into `/mc publish`.
5. Tell the user in one line: "Added N findings (X CRITICAL, Y WARNING, Z SUGGESTION). Reload dashboard."
