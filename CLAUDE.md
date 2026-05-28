# CLAUDE.md — Mission_Control

## What this is

Mission_Control is a **visual project dashboard** that replaces walls of Claude Code text with a glanceable interface. When opened, it shows ONE project's internal engine — its components, data flow, dependencies, health, and audit findings.

The user is typically not a coder, or is a coder who is tired of reading long technical messages and losing the big picture. Mission_Control fixes that.

## Core principle: visual over textual

Before asking the user any question, before summarizing progress, before proposing next steps:
- Update the dashboard config
- Then ask in one line, or present 2–4 short clickable options
- Never explain in 200 words what a status light or a connection line can show

If a reply needs more than 3 short sentences, it probably belongs in the dashboard instead.

## Mission_Control is a SHELL, not a template

Nothing about a project's structure is hardcoded. Every project Mission_Control is dropped into has a different shape — different components, different dependencies, different data flow. Mission_Control adapts to each one through a four-step adoption process.

### Step 1 — Analyze the project

When Mission_Control is first added to a project, Claude Code:
- Reads the project root: `package.json`, `requirements.txt`, `pyproject.toml`, `README.md`, existing `CLAUDE.md`, folder structure
- Identifies the project's components (services, scrapers, APIs, modules, jobs, frontends, data stores, external integrations)
- Identifies how data flows between them (what calls what, what produces what, what consumes what)
- Identifies the entry points and end users
- Proposes an initial set of statuses (HEALTHY by default; mark WARNING or BROKEN only if there's visible evidence in the code)

This step ends with Claude Code showing the user a one-line summary plus the proposed component list and asking for thumbs up before writing the config.

### Step 2 — Generate the config

Once the user confirms, Claude Code writes `mission-control.config.json` to the project root. This file is the single source of truth for the dashboard. It defines every component, every connection, every status, every audit finding.

The dashboard renders whatever is in this file. Change the file, the dashboard changes.

### Step 3 — Render the dashboard

The dashboard reads `mission-control.config.json` and draws the project's engine in the chosen visual style (see "Visual direction" below). Layout flexes based on:
- Number of components (4 components vs 20 components → different spacing)
- Connection density (linear pipeline vs interconnected mesh)
- Number of active findings

Nothing about the layout is hand-placed. The dashboard auto-arranges based on the config.

### Step 4 — Update across sessions

As Claude Code works in the project, it keeps `mission-control.config.json` fresh:
- New component added → new entry in config
- Component finished → status flips to HEALTHY, progress to 100
- Bug discovered → status flips to WARNING or BROKEN, finding appended
- Connection rewired → connection updated
- Component removed → entry removed

The dashboard is always a real-time picture of the project, not a snapshot from when it was set up.

## Config schema

`mission-control.config.json` follows this shape:

```json
{
  "project_name": "string",
  "project_description": "one-line description, ≤200 chars",
  "current_phase": "what's actively being worked on right now",
  "overall_health": 0,
  "last_synced_at": "ISO 8601 UTC timestamp; stamped on every /mc write",
  "project_root": "absolute filesystem path (drives the ROOT action button)",
  "readiness": {
    "has_readme": true,
    "env_safe": true,
    "tests": false
  },
  "components": [
    {
      "id": "snake_case_id",
      "name": "Display Name",
      "description": "one-line technical description, ≤100 chars",
      "purpose": "plain-language: what this does for the user, ≤180 chars",
      "status": "healthy | warning | broken",
      "progress": 0,
      "type": "scraper | database | api | service | frontend | external | job | module",
      "tags": ["uses-LLM", "has-scraper"],
      "children": [],
      "child_connections": []
    }
  ],
  "connections": [
    { "from": "component_id", "to": "component_id", "label": "what flows here" }
  ],
  "findings": [
    {
      "id": "snake_case_slug",
      "severity": "CRITICAL | WARNING | SUGGESTION",
      "component_id": "must match a component.id",
      "issue": "≤100 chars, technical one-liner",
      "impact": "≤140 chars, plain-language user-facing consequence",
      "proposed_fix": "≤120 chars, concrete action",
      "file": "repo-relative path:line",
      "created_at": "ISO 8601 timestamp",
      "status": "open | applied | skipped"
    }
  ]
}
```

**Session-added fields** (kept here so future-you doesn't have to grep history):
- `last_synced_at` (top-level) — drives the BIOS "SYNC Xm ago" indicator and the "Fresh sync" readiness pill.
- `project_root` (top-level) — absolute path. Used by the ROOT action button.
- `readiness` (top-level) — manual flags. Auto flags (fresh_sync, open_criticals) are computed from `last_synced_at` and `findings`.
- `tags` (per component) — array of kebab-case strings. Drives the tag overlay filter.
- `children` + `child_connections` (per component) — drill-down nested engine (same shape as top-level, scoped to one chip).
- `impact` (per finding) — plain-language consequence; displayed above the technical `issue` in the audit panel and the click bubble.

The `type` field lets the dashboard pick the right visual icon/shape for each component (a database draws differently from a frontend in any chosen visual style).

## Visual direction

Mission_Control ships with five visual looks (Motherboard, Terminal, Linear, Blueprint, Crisp). All five render the same config — only the chrome differs. The user picks one via the LOOK dropdown in the dashboard header; the choice persists per browser.

What stays constant across every look:
- Project tabs in the top-left for switching between dashboards
- Layout flexes from the config — never hardcoded
- WORKFLOW, DEPENDENCIES, and DATA FLOW are always visible at a glance
- An audit findings zone shows current open findings with APPLY / SKIP buttons
- Status states (healthy / warning / broken) are visually obvious without reading labels

## Adoption workflow (how Mission_Control gets added to a new project)

When the user says "add Mission_Control to this project":

1. Run the analyzer skill → propose a config
2. Show the user the proposed components and connections in one short list, ask for thumbs up
3. On confirmation, write `mission-control.config.json` to the project root
4. Copy the dashboard shell into `/mission-control/` inside the project
5. Append a "Session protocol" section to the project's `CLAUDE.md`
6. Tell the user: "Mission_Control adopted. Open the dashboard at `$MC_ROOT/mission-control/start.bat` (Windows) or `start.sh` (POSIX)."

This entire flow should take one short exchange. No long explanations.

## Hard rules

- **Nothing is hardcoded per project.** No project name, no component list, no layout coordinates. Everything comes from `mission-control.config.json`.
- **The dashboard is read-only of the config in the UI for now.** APPLY and SKIP buttons can change finding status, but component edits happen through Claude Code, not by clicking in the dashboard.
- **The visual direction is locked once chosen.** Don't second-guess it in later sessions.
- **No backend, no database, no auth.** The config file is the database.
- **Sentence case in UI labels.** Severity badges (CRITICAL / WARNING / SUGGESTION) and project tabs can stay uppercase if the chosen visual style calls for it.
- **Do not generate walls of text while building or operating.** Confirm in one line, build, show progress visually.
- **Default to assuming the user is not a coder.** Tell them what's done, not how it works. Never explain the code unless asked.

## Goal

Mission_Control becomes a one-command install for every project you own. The visual is consistent across the portfolio, the data is unique to each project, and Claude Code keeps everything fresh without being asked.
