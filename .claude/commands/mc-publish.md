---
description: Copy this project's mission-control.config.json to the central dashboard mirror and register it in projects.json if new.
---

# /mc publish

1. Resolve `$MC_ROOT`. If unset, ask the user once via `AskUserQuestion` ("Where is your Mission_Control repo checked out?") with reasonable defaults (`~/Mission_Control`, `C:\Mission_Control`) and remember the answer for the rest of the conversation.
2. Read `mission-control.config.json` at the project root.
3. Stamp `last_synced_at` with the current ISO 8601 UTC timestamp.
4. Copy the file to `$MC_ROOT/configs/<id>.json`, where `<id>` matches the `id` field used in `$MC_ROOT/projects.json`.
5. If `<id>` is not yet in `$MC_ROOT/projects.json`, append:
   ```json
   { "id": "<id>", "name": "<project_name>", "config_path": "configs/<id>.json" }
   ```
6. Tell the user in one line: "Published to dashboard. Reload to see changes."

Do not chain anything after this — `publish` is the terminal step.
