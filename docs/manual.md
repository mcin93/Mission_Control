# Mission_Control · Manual

A long-form companion to the README. Read this when you want the whole
picture — how the model works, every `/mc` command, every dashboard
feature, the config schema in full, and the things that have tripped
people up before.

> The README has the 2-minute version. This file has the 20-minute version.

---

## 1. The model

Mission_Control is built around four ideas. Once you internalise them, every screen, every command, and every config field clicks into place. They are: **Component** (a chip — one piece of your project), **Connection** (a trace between chips — what flows where), **Finding** (a real issue an audit turned up — pinned to a chip), and **Drill-down** (some chips are themselves engines — open them to see what's inside). Everything else in the system is plumbing around these four concepts. If you read nothing else in this manual, read this section.

### Component

A component is one meaningful piece of your project — a service, a database, a scraper, a frontend, an external integration, a background job. Mission_Control draws each component as a chip on the engine canvas. The chip's shape and icon are chosen automatically from its `type`, which is one of eight: `scraper`, `database`, `api`, `service`, `frontend`, `external`, `job`, `module`. Pick the one that matches the part's role in the world, not its language or framework — `scraper` for anything that pulls data from somewhere it doesn't own, `database` for any durable store, `service` for stateful workers, `module` when nothing more specific fits.

Day to day, six fields drive how a component reads on the dashboard. `name` is the display label. `purpose` is the one plain-language sentence about *what this does for you* — it's the big line at the top of the click-bubble and exists so a non-coder reading the dashboard understands the part without opening the code. `description` is the technical companion — model versions, row counts, the kind of detail you'd put in a code comment. `status` is one of `healthy`, `warning`, `broken`, and drives the colour of the chip's status dot. `progress` is `0–100` and drives the small progress bar inside the bubble. `tags` is an array of kebab-case strings (`uses-LLM`, `blocking-phase`, `has-scraper`) — they double as the tag-overlay filter described in §3.

As a worked example, here's the `summarizer` chip from Daily Digest (`configs/newsletter_pipeline.json`):

```json
{
  "id": "summarizer",
  "name": "Summarizer",
  "description": "LLM-backed; 3-sentence summary per article",
  "purpose": "Turns each article into a 3-sentence summary subscribers can scan in seconds",
  "status": "warning",
  "progress": 90,
  "type": "service",
  "tags": ["uses-LLM"]
}
```

The `purpose` line is what shows in the bubble in big readable type; the `description` sits underneath in muted mono. The `tags` array drives both the pills inside the bubble and the dimmer overlay you can apply from the info-band.

### Connection

A connection is a directed dataflow between two components: an arrow with a label that says, in plain words, what travels along it. The `from` and `to` fields are component ids; the `label` field is what shows on the trace (max ~30 chars so it doesn't overrun the line). Keep the label dataflow-shaped — `raw filings`, `extracted signals`, `user events` — not framework-shaped (`HTTPS POST`, `gRPC`).

When two chips talk both ways (a service that reads and writes the same store), declare two connections in opposite directions. For example, a worker service `worker → store` labelled `new rows` paired with `store → worker` labelled `prior runs` declares the bidirectional flow honestly. Drawing both used to be the canonical "labels were overlapping" bug — when two opposing edges shared a midpoint, their labels stacked on top of each other and became unreadable. The fix offsets each label perpendicularly to its edge so the inbound and outbound labels sit on opposite sides of the line. That's why a bidirectional pair looks fine today even when zoomed in tight.

### Finding

A finding is a real, named issue an audit turned up — scoped to one component, with enough context for you to act on it without opening the code. The required fields are `severity` (`CRITICAL`, `WARNING`, or `SUGGESTION`), `component_id` (must match a real `component.id`), `issue` (the technical one-liner, ≤100 chars), `impact` (the plain-language consequence in user terms, ≤140 chars), and `proposed_fix` (the concrete action that would close it, ≤120 chars). Recommended fields are `file` (repo-relative `path:line`), `created_at` (ISO 8601), and `status` (`open`, `applied`, or `skipped`).

The `impact` field is the one most people skip and shouldn't. The technical `issue` answers *what's wrong*; `impact` answers *why you should care today*. The dashboard surfaces `impact` above `issue` in both the audit panel and the click-bubble exactly so a non-coder can decide whether a finding is worth attending to right now.

Worked example, again from Daily Digest: an **open** finding — `summarizer_finance_drift`, severity WARNING, pinned to `summarizer`, issue *"Summarizer prompt drifts on finance jargon — output sometimes contradicts the source"*, fix *"Add a finance-specific system prompt addendum and a one-shot example"*. The badge appears on the `summarizer` chip until you mark it APPLY or SKIP in the dashboard; once you do, the badge disappears on next refresh but the finding stays in the config with `status: "applied"` or `"skipped"` for history.

### Drill-down

Some components are themselves engines. If a chip has `children` and `child_connections` populated, you can click **▼ Drill in** in its bubble to descend into a sub-engine that uses exactly the same model — components, connections, findings — scoped to the inside of that one chip. The URL becomes `?path=docs_frontend` (or whichever id you drilled into), so the view is shareable and bookmarkable. A breadcrumb at the top of the engine tells you where you are; Escape, the breadcrumb, or the EXIT button pops you back up a level. Position and zoom persist per drill-level, so when you come back down into a chip an hour later, the chips inside are where you left them. The Docs Portal demo (`configs/docs_portal.json`) is the bundled config that ships with a drilled-in `docs_frontend` chip — open that one if you want to play with drill-down without authoring children yourself.

---

## 2. The `/mc` command

`/mc` is the dispatcher you run from any project that has been adopted by Mission_Control. It lives in the host-project Claude Code session (not the central dashboard process) and routes to one of five subcommands, each of which loads a small skill from `mission-control/skills/` and executes it against the host project. You will use `adopt` once, `audit` and `reconcile` often, `status` for terminal-friendly snapshots, and `publish` almost never by hand (it's chained from the other three).

### `/mc adopt`

Use this once, the first time you add Mission_Control to a project. Open Claude Code in the project root, paste `/mc adopt`, and Claude reads `mission-control/skills/analyzer.md`, scans your code (`package.json`, `requirements.txt`, `pyproject.toml`, README, folder layout), proposes a starting list of 5–12 components, and asks you to confirm them via the AskUserQuestion tool. On thumbs-up, it writes `mission-control.config.json` to your project root, sets `last_synced_at` to the current ISO timestamp, then chains into `/mc publish` to mirror the file to the central dashboard at `configs/<id>.json (under the central Mission_Control directory)` and register the project in `projects.json`. The whole exchange is usually one short conversation — Claude won't sprint through eight steps and surprise you.

### `/mc audit`

Use this after any meaningful change in the project, and periodically when you want to check yourself. Paste `/mc audit`. Claude first checks for an `mc.pending.json` file at the project root (the artifact the dashboard's FLUSH ↓ button produces) and, if one exists, auto-runs `/mc reconcile` before continuing. Then it reads `mission-control/skills/audit.md`, scans the project for real issues — output quality, performance, error handling, security holes, dead code — and produces up to 8 findings ranked by severity. It presents them as a one-line confirmation list, writes the confirmed ones to the config, stamps `last_synced_at`, and chains into Publish. Eight per run is a cap, not a target — most audits land 2–4 findings.

### `/mc reconcile`

Use this after you've clicked APPLY or SKIP on findings inside the dashboard and hit FLUSH ↓ (which downloads `mc.pending.json` to your Downloads folder). Paste `/mc reconcile`. Claude looks first at the project root for `mc.pending.json`, then falls back to `%USERPROFILE%\Downloads\mc.pending.json` and moves it into the project root if found. It walks every action in the file, sets the matching finding's `status` to `applied` or `skipped` against the live config, and — where the `proposed_fix` is well-scoped enough to act on safely — actually implements the fix in code. It asks for confirmation before destructive edits, deletes the pending file when done, chains into Publish, and offers to run a fresh audit so you can see what's left.

### `/mc publish`

You'll rarely run this by hand — `adopt`, `audit`, and `reconcile` all chain into it automatically. What it does: copies the host's `mission-control.config.json` to the central mirror at `configs/<id>.json (under the central Mission_Control directory)`, stamps `last_synced_at`, and ensures the project is registered in `M:\Mission_Control\projects.json`. The dashboard reads from the central mirror, so Publish is the step that makes your changes show up in the UI. Run it manually if you hand-edited a config file and want it reflected without going through an audit.

### `/mc status`

Use this when you want a terminal-friendly snapshot without opening the dashboard. Paste `/mc status`. Claude prints a few lines: project name, current phase, overall health %, component counts by status, and the top 3 open findings. If there's an `mc.pending.json` sitting around with un-reconciled dashboard actions, `status` flags it so you don't forget. Useful inside scripts or `screen` sessions on a remote box.

---

## 3. The dashboard tour

![Overview](img/01-overview.png)

The same `mission-control.config.json` data flows into five different visual looks. Pick whichever vibe fits your taste — the data, the features, and the interactions are identical. The LOOK dropdown in the top-right of every look's header flips between them without losing your project, your drill-level, or your scroll position.

### The 5 looks

The original look is **motherboard** — green PCB traces, BIOS bezel, glowing status LEDs. It's the densest of the five and the only one with a permanent right-side audit panel. The four alt looks below share the same engine logic, the same bubbles, and the same TOOLS bar; only the chrome differs.

![Linear](img/03-look-linear.png)

**Linear** is a modern dark dev-tool aesthetic — rounded cards on near-black, generous whitespace, a single accent colour. It's the easiest on the eyes for long sessions.

![Terminal](img/04-look-terminal.png)

**Terminal** is Bloomberg-dense JetBrains Mono on hard black. Use it when you want to feel like you're reading a market terminal — lots of data, tiny chrome, no decoration.

![Blueprint](img/05-look-blueprint.png)

**Blueprint** flips to a cream-paper background with serif headings and brick-dashed connection traces. It reads like an engineering drawing. Useful when you want to share a screenshot with someone who isn't a developer.

![Crisp](img/06-look-crisp.png)

**Crisp** is the bright white-card look — white cards on white with an electric blue accent. Conservative, presentable, good for screen-recording into a tutorial.

Because the looks all read the same config, the only persistent state that differs between them is chip position and zoom — your motherboard layout doesn't follow you into Terminal, by design.

### Navigation

Mouse wheel zooms toward your cursor. Click-and-drag on empty stage space pans. The ⊡ FIT button (in the TOOLS bar on alt looks; in the BIOS strip on motherboard) snaps the canvas to fit the viewport with a small margin. Position, zoom, and pan persist in `localStorage` under a key shaped like `mc.positions.<look>.<projectId>.<drillPath>`, so each combination of look, project, and drill-level remembers itself independently.

### Click a chip

![Bubble](img/02-bubble.png)

Click any chip and a bubble anchors to it. The sticky head at the top carries the status dot, the component name, and a close ×. Below, in order: a row of small pills for type / status / progress / tags; the plain-language `purpose` in big readable type; the technical `description` in muted mono just under it; a progress bar driven by `progress`; a **▼ Drill in** button (only if `children` are defined); the **INPUTS** list (every incoming connection with its edge label); the **OUTPUTS** list (every outgoing connection with its edge label); and the open findings for this component, each with its severity badge, `impact` line above `issue`, and `proposed_fix` underneath. Esc, the × button, or clicking empty stage space closes the bubble.

### Drill-down

![Drill](img/08-drill.png)

If a chip has `children` and `child_connections`, **▼ Drill in** descends. The URL changes to `?path=<id>` (and `?path=<id>/<child_id>` if you drill again), so the view is bookmarkable. A breadcrumb at the top of the engine and the EXIT button in the TOOLS bar (or the BIOS strip) walk you back up. Position, zoom, and pan persist independently per drill-level — when you come back, the inside of `signal_analyzer` looks exactly as you left it.

### Tag overlays

Click any tag pill in the info-band's tags row to dim every chip that doesn't carry that tag, along with their connecting traces. Click multiple tags and the filter is **OR** across them — a chip stays bright if it matches *any* active tag. Click an active tag again to remove it, or click the × at the end of the row to clear all overlays. Useful for questions like *"which parts of this project use an LLM?"* or *"what's blocking the current phase?"*.

### Readiness scorecard

The right end of the info-band carries five small pills. Two are **auto** — Fresh sync (green if `last_synced_at` is within 24 hours, amber if older) and 0 critical (green if no open `CRITICAL` findings, red if any). Three are **manual**, declared inside the config's top-level `readiness` object: `has_readme`, `env_safe`, `tests`. You toggle them by hand in the config; the dashboard just renders. Tone interpretation: five greens means the project is presentable to someone else; an amber or two is normal mid-development; reds are the things to address before showing the project off.

### Plain-language headline

The left side of the info-band is a "What is this · Right now" panel — one plain-English sentence composed from `project_description`, `current_phase`, the number of open findings (broken down by severity), and the recency of `last_synced_at`. It exists so you can return to a project after a month, glance at the headline, and remember where you were within five seconds. The small `–` button at the panel's edge collapses it per-project, and the collapse state persists, so projects you know cold can stay tucked away.

### Flow badges

![Flow badges](img/07-flow-badges.png)

The engine auto-annotates the structure with three small badges. **▶ START** (green, top-left of a chip) means the chip has no incoming connections — it's a producer, the entry point of a flow. **OUTPUT ■** (blue, top-right) means the chip has no outgoing connections — it's the end of a flow, where data lands. **○ ORPHAN** (grey) means the chip has neither — it's disconnected from every other chip, which usually means you forgot a connection or the component is genuinely standalone. Each badge type can appear on multiple chips simultaneously; they're computed at render time from the connections array, never declared.

### Finding badges

Chips with one or more open findings carry a small red count badge in their top-right corner. CRITICAL findings make the badge pulse with an expanding ring so they catch your eye from across the engine. The badge disappears as soon as the finding's status moves to `applied` or `skipped` — which is what `/mc reconcile` does after you FLUSH ↓ from the dashboard.

### TOOLS bar (alt looks only)

The four alt looks share a floating TOOLS bar pinned to the bottom-left. Hit × on it or press `T` to collapse it to a small ⚙ TOOLS handle; press `T` again or click the handle to expand. The bar carries six buttons: **FIT** (auto-fit canvas to viewport), **SAVE VIEW** (snapshot the current positions and zoom as the baseline), **RESET LAYOUT** (restore the baseline if one exists, otherwise auto-grid), **AUDIT** (copy `/mc audit` to clipboard with a toast confirmation), **RECONCILE** (copy `/mc reconcile` to clipboard), **ROOT** (open `project_root` in your file explorer), and **PUBLISH** (copy `/mc publish` to clipboard). The clipboard-copy pattern exists so the dashboard never needs a backend or local agent — paste into Claude Code and the command runs there.

### Save view / Reset layout

SAVE VIEW writes the current chip positions, zoom level, and pan offset to `localStorage` as a baseline for this combination of look, project, and drill-level. RESET LAYOUT restores that baseline if it exists. If there's no saved baseline, RESET falls back to a deterministic auto-grid so the engine never ends up in an unrecoverable state. The two work together — drag chips into a layout you like, hit SAVE, and any future RESET (including the ones triggered by config changes) returns you to that arrangement.

### Audit panel (motherboard)

The motherboard look is the only one with a permanent right-column audit panel. By default it hides closed findings — instead it shows a "N closed · hidden" line that preserves the count for context. Each open finding card carries the `impact` line on top (plain-language), the `issue` underneath (technical), the `proposed_fix`, and **APPLY** / **SKIP** buttons. APPLY/SKIP queues an action to `localStorage`; the **FLUSH ↓** button at the panel's bottom downloads the queue as `mc.pending.json` to your Downloads folder, where `/mc reconcile` picks it up.

---

## 4. The config schema

`CLAUDE.md` carries the canonical schema reference, including the full annotated JSON example. This section restates each field in plain language and explains what the dashboard does with it, grouped by where the field lives.

### Top-level

- `project_name` — **required.** Shown in the project tab and in `/mc status` output.
- `project_description` — recommended; one short sentence. Feeds the plain-language headline panel (§3).
- `current_phase` — recommended; what you're actively working on right now. Also feeds the headline.
- `overall_health` — recommended; `0–100`. Surfaced in `/mc status`.
- `last_synced_at` — auto-stamped on every `/mc` write. Drives the BIOS "SYNC Xm ago" indicator and the Fresh sync readiness pill.
- `project_root` — absolute filesystem path. Drives the ROOT action button in the TOOLS bar.
- `readiness` — `{ has_readme, env_safe, tests }`. Drives the manual readiness pills in the scorecard. The auto pills (fresh sync, 0 critical) are computed and do not live in this object.

### Per component

- `id`, `name`, `type`, `status` — **required.** Drive identity, label, shape/icon, and the status dot colour.
- `description`, `purpose`, `progress` — recommended. Drive the bubble's technical line, plain-language line, and progress bar.
- `tags` — optional; kebab-case strings. Drive both the tag pills inside the bubble and the tag overlay filter (§3).
- `children` + `child_connections` — optional; same shape as the top-level `components` and `connections`. Their presence unlocks the **▼ Drill in** button for this chip.

### Per finding

- `id`, `severity`, `component_id`, `issue`, `proposed_fix` — **required.** Drive identity, badge colour, which chip the finding pins to, and the technical and remedial lines.
- `impact` — **required.** The plain-language consequence; surfaced *above* the technical `issue` in both the audit panel cards and the click-bubble's findings list.
- `file`, `created_at`, `status` — recommended. `file` should be `repo-relative-path:line` if you can pin it that precisely. `status` is `open` by default; APPLY/SKIP via the dashboard (or `/mc reconcile`) flips it.

---

## 5. Files & where things live

Mission_Control is a thin shell. Almost everything you'll interact with sits inside the Mission_Control repo root (whichever path you cloned it to — on Windows that's typically something like `C:\Mission_Control\` or wherever you keep tooling). Here's the shape, with one short paragraph per location.

- **`mission-control/`** — the dashboard kit. From a host project's perspective this directory is read-only; you don't edit it during normal use.
- **`mission-control/dashboard.js`, `mission-control/styles.css`, `mission-control/index.html`** — the motherboard look's source. Single-page, no build step; refreshing the page picks up changes immediately.
- **`mission-control/looks/_shared.js`** + **`mission-control/looks/<theme>/index.html`** (one folder per alt look: `linear`, `terminal`, `blueprint`, `carbon`) — the alt-look implementations. They share rendering logic via `_shared.js` and override only the styling.
- **`mission-control/skills/analyzer.md`** — the procedure `/mc adopt` follows when scanning a new project. Edit this if you want to change how Mission_Control proposes components.
- **`mission-control/skills/audit.md`** — the procedure `/mc audit` follows when looking for real issues. Edit this if you want to change what categories of finding to surface.
- **`mission-control/skills/session-protocol.md`** — boilerplate that `/mc adopt` appends to each adopted project's `CLAUDE.md`, instructing the host-project Claude Code to keep the config fresh.
- **`mission-control/start.bat`** — double-click this on Windows; it launches the local server at `http://localhost:5173/mission-control/`.
- **`configs/<id>.json`** — the central mirror of each adopted project's config. The dashboard reads from here, not from the host project. `/mc publish` keeps this in sync with the host root.
- **`projects.json`** — the fleet registry. Lists every adopted project by id so the project picker dropdown knows what to show.
- **`example.config.json`** — a bundled demo with one of every component type, useful when you want to see what a clean engine looks like.
- **In each host project's root, a `mission-control.config.json`** — the source of truth for that project. The central `configs/<id>.json` is a mirror of this file.
- **`backups/`** — gitignored convention for point-in-time snapshots taken by hand before risky refactors. Not bundled with a fresh clone — create it locally if you want this safety net, and drop a `ROLLBACK.md` next to each snapshot with one-line restore commands.
- **`decisions/`** — long-form decision artifacts (`decision-YYYY-MM-DD-<topic>.html`) for the bigger choices you want to remember the reasoning behind. Empty in a fresh clone.
- **`docs/`** — this manual and the screenshots used by README and manual.

---

## 6. Common confusions / troubleshooting

A handful of things have tripped people up. Each subsection here lists the symptom you'll observe, the underlying cause, and the fix.

### "Audit panel is empty but the chip's bubble lists findings"

**Symptom:** You open a chip's bubble — it shows one or more findings — but the right-side audit panel is empty.
**Cause:** Historical bug — the bubble used to show any finding whose status wasn't `skipped`; the audit panel only ever showed `open`. Applied findings therefore appeared inside the bubble but not in the panel.
**Fix:** Pull latest. Both filters now agree on `status === "open"`. If you're stuck on an older snapshot, hand-edit `dashboard.js` to align the bubble's filter with the panel's.

### "I collapsed the TOOLS panel and can't find it"

**Symptom:** The bottom-left TOOLS panel disappeared.
**Cause:** You hit `×` on the bar or pressed the `T` keyboard shortcut.
**Fix:** Press `T` again, or click the small ⚙ TOOLS handle at the bottom-left of the screen. It's deliberately small so it stays out of your way; if you genuinely can't see it, hit `T`.

### "I switched look and lost my chip positions"

**Symptom:** Chips jumped back to auto-grid after switching from Motherboard to Linear (or any other look pairing).
**Cause:** Position state is stored per look. This is intentional — a layout that reads well in Terminal usually reads badly in Motherboard, so they each get their own arrangement.
**Fix:** Switch back to the previous look. Your layout is still in `localStorage["mc.positions.<look>.<projectId>"]`. If you want the same arrangement in multiple looks, drag and SAVE VIEW in each.

### "The dashboard says SYNC 3d ago after I just ran /mc"

**Symptom:** The BIOS strip shows a stale `last_synced_at`.
**Cause:** The browser is using a cached copy of `configs/<id>.json`.
**Fix:** Hit the ↻ REFRESH button if your look has one, or do a hard reload (Ctrl+Shift+R). If the timestamp is still stale, run `/mc publish` to re-stamp `last_synced_at` and push a fresh mirror, then refresh once more.

### "I want to undo an applied finding"

**Symptom:** You clicked APPLY by mistake and want the finding back as open so you can act on it later.
**Cause:** The CLI doesn't carry an undo subcommand yet — see §8 roadmap.
**Fix:** Hand-edit the config. Set `status: "open"` on the finding inside the host project's `mission-control.config.json`, then run `/mc publish` so the central mirror picks up the change. The badge returns immediately on next refresh.

### "I dragged a chip off-screen"

**Symptom:** A chip is no longer visible no matter where you pan.
**Cause:** Drag clamps to stage bounds, but the stage is 2400×1500, so it's possible to wander far enough that the chip sits outside your zoomed-in viewport.
**Fix:** Click ⊡ FIT in the TOOLS bar (or the BIOS strip on motherboard). It re-fits the entire stage into the viewport so every chip is visible at once. If you'd rather restart from a clean layout, RESET LAYOUT does that.

---

## 7. Rollback / safety

Three escape hatches, in roughly increasing order of force.

1. **`git log --oneline`** — every meaningful change is committed, so `git reset --hard <sha>` returns the whole project to any prior state. If something feels broken since a particular session, `git log` since that session and pick a commit to reset to.
2. **Filesystem snapshots** — the gitignored `backups/` folder is the convention for point-in-time copies taken by hand before risky refactors. Stash a copy there with a date stamp and a `ROLLBACK.md` so you can `robocopy` back if a session goes sideways.
3. **Config-only mistakes** — both the host's `mission-control.config.json` and the central mirror in `configs/<id>.json` are git-tracked. To revert just one config without touching anything else, `git checkout <sha> -- configs/<id>.json` restores that single file. Then run `/mc publish` from the host project to bring the mirror back in sync if you reverted only one of the two.

---

## 8. Roadmap / what's not built yet

So future-you doesn't think you forgot to do these — you deferred them on purpose.

- **Fleet view** — a portfolio grid across every adopted project, side by side. Today you switch projects one at a time via the dropdown.
- **Decision journal** — append-only event log per project, so you can see *what changed, when, and why* without `git log`-spelunking.
- **90-day activity strip** — GitHub-style calendar heatmap above each project's headline showing momentum and dry spells.
- **Component scaffolds** — "create a new component like this one" UI inside the dashboard for fast-tracking a new chip with sensible defaults.
- **Search across projects** — single field, results split by project and by component. *"Which projects use an LLM?"* — answered in one query.
- **Real action execution** — the TOOLS buttons currently copy the relevant `/mc` invocation to clipboard. A small local action endpoint would let them trigger `/mc` directly without a paste step.
- **JSON schema validation** — `config.schema.json` exists in the repo but isn't enforced anywhere yet. The dashboard tolerates malformed configs more than it should.
- **`/mc remove`, `/mc list`, `/mc upgrade`, `/mc undo`** — known gaps in the CLI surface. `remove` would tear an adopted project out cleanly; `list` would print the fleet registry; `upgrade` would migrate older configs; `undo` would reverse the most recent reconcile.
- **Tests + CI** — there's no automated verification today. Visual regressions are caught by eye.

---

*If this manual disagrees with the dashboard, the dashboard wins — open an issue or send a PR.*
