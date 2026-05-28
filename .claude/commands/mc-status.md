---
description: Print a one-screen text snapshot of the current project's mission-control.config.json — no dashboard needed.
---

# /mc status

Read `mission-control.config.json` at the project root and print these lines (and nothing else):

```
PROJECT     <project_name>
PHASE       <current_phase>
HEALTH      <overall_health>/100
COMPONENTS  <total>  ·  healthy: <n>  warning: <n>  broken: <n>
FINDINGS    <open_total>  ·  CRITICAL: <n>  WARNING: <n>  SUGGESTION: <n>
SYNCED      <relative time since last_synced_at>
```

Then list the top 3 open findings, one line each:
```
- [CRITICAL] <component_id> · <issue>
- [WARNING]  <component_id> · <issue>
- [SUGGESTION] <component_id> · <issue>
```

If `mc.pending.json` exists at the project root, append one final line:
```
⚠ PENDING actions in mc.pending.json — run /mc reconcile to clear.
```

Do not write or modify anything. This is read-only.
