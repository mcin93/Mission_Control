# Contributing to Mission_Control

Thanks for thinking about contributing! Mission_Control is a small project and contributions are welcome, but please **open an issue before sending a PR** — a 2-minute back-and-forth saves a lot of rework.

## Quick start (local dev)

```
git clone https://github.com/mcin93/Mission_Control.git
cd Mission_Control/mission-control
# Then either:
./start.sh        # macOS / Linux
start.bat         # Windows
# …or just open mission-control/index.html in a browser.
```

The dashboard reads `projects.json` at the repo root and renders whichever config the dropdown is on. Drop a new config into `configs/`, add an entry to `projects.json`, reload the page.

## What good PRs look like

- **Bug fixes**: include the broken config (or repro steps) and what the dashboard does wrong.
- **New visual look**: add a folder under `mission-control/looks/<your-look>/`, register it in `_shared.js`. Keep the data flow identical — only chrome changes.
- **New component type**: add to the schema in `CLAUDE.md`, add rendering in each look, add to `example.config.json` so the demo covers it.
- **Doc fixes**: just send the PR.

## What's out of scope

- A backend, login, multi-user features. Mission_Control is a local-first dashboard — the config file is the database.
- Editing components from the dashboard UI. Edits happen through Claude Code (via `/mc`) so the source of truth stays the config file.
- Bundling Claude Code itself. The `/mc` skill assumes Claude Code is already installed.

## Code style

- Vanilla JS, no build step. Keep it that way unless the PR justifies the cost.
- Sentence case in UI labels (severity badges and project tabs can stay uppercase).
- Fonts currently load from Google Fonts. Keep external deps to that single CDN unless you have a strong reason.

## Reporting bugs

Open an issue with:
1. A short config that reproduces it (anonymized fine).
2. Which look you're on (Motherboard / Terminal / Linear / Blueprint / Crisp).
3. Browser + OS.
4. Screenshot if visual.

That's it. Welcome aboard.
