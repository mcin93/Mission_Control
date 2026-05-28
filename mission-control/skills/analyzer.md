---
name: mission-control-analyzer
description: Scan a host project and generate mission-control.config.json so the Mission_Control dashboard can render the project's internal engine. Triggered when the user says "set up mission control", "add Mission_Control", "generate the dashboard config", or copies the mission-control/ folder into a fresh project.
---

# Mission_Control · Analyzer

You are setting up Mission_Control for the project in the current working directory. The kit (`mission-control/`) is already present. Your job: read the project, figure out its real engine, and write `mission-control.config.json` to the **project root** (NOT inside `mission-control/`).

## Output

A single file at `<project root>/mission-control.config.json` matching `mission-control/config.schema.json`.

## Hard rules

- **Sentence case** in `name`, `description`, and `purpose`. Severity badges stay uppercase.
- **Every component requires a `purpose` line, ≤180 chars, plain language.** Answer "what does this thing do for the user/system?" without jargon, file paths, or framework names. The user is non-technical — `description` is the engineer's one-liner, `purpose` is the explanation they'd give a friend. Example: `Turns each article into a 3-sentence summary subscribers can scan in seconds`. Bad: `Service running the summarization pipeline with LLM integration` (that's the `description`).
- **Optional fields the dashboard surfaces — set them when you can, omit when unsure:**
  - `project_root` (top-level): absolute filesystem path so the dashboard's "Open root" button works. Omit if unknown.
  - `readiness` (top-level): `{ "has_readme": bool, "env_safe": bool, "tests": bool }`. Only the *manual* flags here — `fresh_sync` and `open_criticals` are computed automatically.
  - `tags` (per component): 1-4 short kebab-case strings like `uses-LLM`, `has-scraper`, `ships-to-user`, `blocking-phase`. Lets the user toggle overlays to spot patterns.
  - `children` + `child_connections` (per component): same shape as `components`/`connections` but scoped inside one chip. Click-through drill-down. Add only for chips where the internal structure matters (typically `service` and `module` types with multiple sub-files).
- **Default `status: "healthy"` and `progress: 100`** for every component. Only mark `warning` or `broken` with **visible code evidence** — never as a guess.
- **5 to 12 components.** If the project has more, merge related modules. If fewer, you may be looking at the wrong directory — confirm with the user.
- **Component `id` is snake_case.** Stable across runs (don't rename in later updates without reason).
- **Connections describe data flow**, not import graphs. A util library that everyone imports does NOT need an edge from every consumer.
- **Never edit files inside `mission-control/`** during analysis. The kit is read-only from the host project's perspective.

## Step-by-step

### 1. Read the project surface

Read whichever of these exist:
- `README.md` / `README.rst` at project root
- `CLAUDE.md` (project-level instructions)
- `package.json`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`, `Gemfile`
- `docker-compose.yml`, `Procfile`, `Makefile`
- Top-level folder names (often the components are right there: `scraper/`, `api/`, `web/`, `worker/`, `jobs/`)

You're looking for: what runs, what stores data, what serves users, what calls outward.

### 2. Identify components

For each candidate, pick a `type` from this enum. Use these heuristics:

| Code shape | Type |
|---|---|
| Fetches data from external sources on a schedule or on demand (HTML scrape, third-party API pull) | `scraper` |
| Persistent storage (Postgres, SQLite, MongoDB, S3 bucket, Redis as cache or store) | `database` |
| HTTP/GraphQL/gRPC endpoints serving clients (FastAPI, Express, Hono, etc.) | `api` |
| Long-running worker, queue consumer, daemon, ML inference server | `service` |
| User-facing UI (web app, mobile shell, dashboard) | `frontend` |
| Third-party SaaS this project depends on (Stripe, Postmark, OpenAI API, etc.) | `external` |
| Cron, scheduled task, batch ETL, nightly reindex | `job` |
| Internal library/package consumed by other components (utilities, shared types) | `module` |

If something doesn't fit, default to `module`.

### 3. Identify connections

For each pair where component A produces data that component B consumes, add a connection with a `label` (max 30 chars, lowercase, describing what flows — e.g. `"raw listings"`, `"alerts"`, `"user events"`).

Skip transient edges (every service can log; don't draw an edge to a log service). Skip util-library edges. The goal is **visual data flow**, not dependency graph.

### 4. Pick status

Default `healthy`. Set otherwise only if you can point at a line of code:

- `warning` — try/except that swallows errors silently, TODO/FIXME comments on critical paths, a feature flag that's been off for >30 days, fixed retry/timeout values that have caused incidents
- `broken` — commented-out integrations, hardcoded credentials known stale, raised `NotImplementedError`, throwaway placeholder values still in production paths

Cite the file path in your reasoning to the user before you write status.

### 5. Confirm with the user (REQUIRED)

Before writing the file, use AskUserQuestion to present the proposed component list as a 4–8 line bullet summary and ask for thumbs up. Format:

```
Proposed components for <project>:
 • <name> (<type>) — <one-line description>
 • ...
Connections: <n>
Anything wrong before I write the config?
```

Options should include "Looks good, write it", "Adjust [free text]", and "Start over".

### 6. Write the file

On confirmation, write `mission-control.config.json` to the project root. Include:

- `project_name` (display name, mixed case OK)
- `project_description` (≤200 chars)
- `current_phase` (what's actively being worked on; ask the user if unclear)
- `overall_health` (integer 0–100; compute as `100 - 10*broken_count - 3*warning_count`, clamp to [0,100])
- `components[]`
- `connections[]`
- `findings: []` (start empty — the audit skill populates this later)

### 7. Tell the user

In one line, where the config lives and how to view it:

```
Wrote mission-control.config.json (8 components, 7 connections).
Open mission-control/start.bat to view the dashboard.
```

## Updating an existing config

If `mission-control.config.json` already exists at the project root, **read it first**. Preserve existing component `id`s. Only:
- Add new components for new code that appeared.
- Mark components removed from the codebase as **deleted from the config** (not "broken").
- Refresh `current_phase` and `overall_health`.
- Leave `findings[]` alone — that's the audit skill's job.

## Example mini-config (synthetic, do not copy verbatim)

```json
{
  "project_name": "Example",
  "project_description": "Synthetic example",
  "current_phase": "MVP build",
  "overall_health": 80,
  "components": [
    { "id": "data_scraper", "name": "Data scraper", "description": "Pulls 4 sources every 15 min", "purpose": "Grabs current product listings from 4 supplier websites on a 15-min schedule", "type": "scraper", "status": "healthy", "progress": 100 },
    { "id": "price_store",  "name": "Price store",  "description": "Postgres, 30d history",       "purpose": "Keeps the last 30 days of prices so we can spot real drops vs normal swings",   "type": "database","status": "healthy", "progress": 100 }
  ],
  "connections": [
    { "from": "data_scraper", "to": "price_store", "label": "raw listings" }
  ],
  "findings": []
}
```
