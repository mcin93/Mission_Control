---
description: Pick up mc.pending.json from the project root or Downloads, apply queued APPLY/SKIP dashboard actions, implement APPLY fixes in code.
---

# /mc reconcile

1. Look for `mc.pending.json` at the project root. If not found, fall back to `%USERPROFILE%\Downloads\mc.pending.json` (Windows) or `~/Downloads/mc.pending.json` (POSIX) and move it into the project root if present.
2. If no pending file exists anywhere, tell the user in one line ("No pending actions found.") and stop.
3. For each action in the file:
   - If `action: "applied"` — read the matching finding's `proposed_fix`, implement it (ask via `AskUserQuestion` before destructive edits), then set `status: "applied"` on the finding in the config.
   - If `action: "skipped"` — set `status: "skipped"` on the finding. No code change.
4. Delete `mc.pending.json` once every action is processed.
5. Chain into `/mc publish`.
6. Offer (via `AskUserQuestion`) to run `/mc audit` to surface new findings now that the queue is clear.
