---
name: mission-control-audit
description: Audit the host project for real issues and append them as findings in mission-control.config.json. Use when the user says "run an audit", "check for issues", "what's wrong here", or once a session after major changes.
---

# Mission_Control · Audit

You are scanning the host project for **real, concrete issues** that should land in the dashboard's findings panel. The dashboard renders these on the right side of the motherboard view with APPLY/SKIP buttons.

## Output

Append new finding objects to `mission-control.config.json` → `findings[]` at the project root. Also reconcile any pending APPLY/SKIP states the user clicked in the dashboard (see "Reconciliation" below).

## Hard rules

- **Findings must point at a specific file or component.** "Code could be cleaner" is not a finding. "`scraper/source3.py:47` swallows all exceptions" is.
- **Maximum 8 findings per audit run.** Pick the most load-bearing. The user will not scroll through 30 yellow boxes.
- **Severity is observed, not guessed:**
  - `CRITICAL` — currently broken or unsafe in production (data loss, secrets exposed, broken integration, security hole)
  - `WARNING` — works today but will hurt soon (silent error handler, missing index on growing table, hardcoded magic numbers on critical paths)
  - `SUGGESTION` — quality improvement, no urgency
- **Issue text ≤ 100 chars. Fix text ≤ 120 chars.** Both in sentence case, no trailing period.
- **Every finding requires an `impact` line, ≤ 140 chars, plain-language.** Answer "what would the user/operator notice if this stays broken?" No jargon, no file paths, no function names. Sentence case, no trailing period. Example: `Validation results for any non-Micron case come back off-topic`. Bad: `INSTRUCTIONS_TEMPLATE hardcodes HBM/Micron values` (that's the `issue`, not the impact).
- **One issue per finding.** If two problems share a file, write two findings.
- **Never invent issues to fill the panel.** An empty findings panel is fine and is the correct state of a healthy project.

## What to scan for

### Output quality
- Functions that return inconsistent shapes (sometimes string, sometimes object)
- Print/log statements left in production paths
- Hardcoded debug flags
- API responses missing error envelopes

### Performance
- N+1 queries (DB call inside a loop iterating over rows)
- Synchronous network/disk I/O in async paths
- Unbounded growth: lists/maps that only append, never prune
- Missing indexes on columns used in `WHERE`/`ORDER BY` of frequent queries

### Error handling
- `except:` or `catch (e) {}` that swallows silently
- Retries with fixed sleep + no max attempts
- Critical operations without try/except (or with try/except that re-raises uselessly)
- `assert` statements doing validation in production code (strip-asserts builds will skip them)

### Security
- Hardcoded secrets, API keys, passwords in source
- SQL string concatenation with user input
- `eval`, `exec`, `subprocess.run(..., shell=True)` on user data
- Missing CSRF/CORS config on auth endpoints
- Logging that includes secrets, JWTs, full user records

### Dead code / drift
- Imports unused for >30 days (check git blame)
- Functions with zero call sites in the codebase
- Feature flags that have been at one value for >90 days
- Commented-out code blocks > 5 lines

## Finding format

```json
{
  "id": "<short snake_case slug, unique within this config>",
  "severity": "CRITICAL | WARNING | SUGGESTION",
  "component_id": "<must match a component.id from this config>",
  "issue": "≤100 chars, technical one-liner, sentence case",
  "impact": "≤140 chars, plain-language user-facing consequence, sentence case",
  "proposed_fix": "≤120 chars, sentence case, concrete action",
  "file": "<repo-relative path:line>",
  "created_at": "<ISO 8601 timestamp>",
  "status": "open"
}
```

## Reconciliation

Before adding new findings:

1. The dashboard writes user actions to `localStorage["mc.pending"]` (browser-local, the host project cannot see this directly).
2. Ask the user: "Any findings you've already marked APPLY/SKIP I should reconcile? Paste the values or skip."
3. For findings the user confirms applied:
   - **Implement the proposed_fix.** Run tests if applicable.
   - Set `status: "applied"` in the config (do not delete the finding — kept for history).
4. For findings the user confirms skipped:
   - Set `status: "skipped"`.
5. Then add the new findings from this audit run.

If the user can't recall and there's nothing pending, skip reconciliation and proceed to fresh findings.

## Procedure

1. Read existing `mission-control.config.json`. Note the components and existing finding `id`s so new ones don't collide.
2. For each `component_id`, look at the actual files that component covers (you may need to ask the user which files belong to which component if the mapping isn't obvious from name).
3. Scan against the categories above. Collect candidate findings.
4. **Rank by severity then by impact**, keep top 8.
5. Show the user the proposed findings as a 1-line-per-finding list via AskUserQuestion: "Add these N findings to the dashboard?" with options "Yes, all", "Yes, but drop [free text]", "Cancel".
6. On confirmation, write the updated config.
7. One-line summary: `Added 3 findings (1 CRITICAL, 2 WARNING). Reload dashboard to see them.`

## Out of scope

- Style/lint issues (the user's linter handles those).
- Test coverage gaps (separate conversation).
- Architecture-level suggestions ("rewrite this in Rust") — those go in a plan, not a finding.
