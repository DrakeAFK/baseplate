# Baseplate

A self-hosted workspace for engineering projects: tasks, working notes, references, decisions, meetings, and daily logs in one place. Light by default, with dark mode and a layout designed for phones as well as desktops.

## Daily use

- **Today** opens directly to a daily note beside focused tasks, work needing attention, scheduled work, and reminders. Choose Focus from existing work, make a linked task from selected note text, link checkboxes to Work, or bring loose unfinished checkboxes forward from the previous daily note.
- **Work** holds tasks across projects, with subtasks, status, priority, planned dates, deadlines, reminders, and an archive.
- **Projects** shows the overview, recent decisions, and notes beside the task list, with full documents and activity one click away. Quick Work is the permanent home for one-off tasks.
- **Notes** collects working notes, references, decisions, meetings, and daily notes. Markdown supports code blocks, tables, wiki-links, backlinks, and attachments.
- **Inbox** captures individual thoughts and turns them into tasks, documents, or entries in today's note. The original inbox scratchpad remains available.
- **Capture** can send text straight to Today from anywhere in the app, without a stop in Inbox.
- **Search** finds projects, tasks, and document text, with filters and searches saved on this device. Use Cmd/Ctrl+K for search and creation, or Cmd/Ctrl+Shift+C for capture.

From a terminal, install the bundled `bp` command with `npm link` and use `bp show`, `bp today "text"`, `bp inbox "text"`, or `bp task "text" --project project-slug`. It also reads piped text, such as `git status --short | bp today`. Set `BP_URL` when the app is not on `http://127.0.0.1:5173`.

The Markdown editor highlights syntax, continues lists and checkboxes on Enter, and offers block suggestions when you type `/` at the start of a line or press Ctrl+Space. It supports formatting buttons, Ctrl/Cmd+B and Ctrl/Cmd+I, search, and undo. It autosaves without changing whether your text ends in a newline, retains local drafts, detects conflicting saves, and keeps up to 50 document versions. Select text and use **Task from selection** to create a task linked to the source note. Use **Link checkboxes** to extract Markdown checkboxes from a document. Stable markers prevent repeated extraction from duplicating tasks; completing a linked checkbox task updates its source checkbox.

Import Markdown with a preview, export individual documents or a project's context as Markdown, or download a full workspace backup. Baseplate has no embedded AI or repository integration.

## Run locally

Use **Node 24** (`.nvmrc` is included). Native SQLite dependencies must be installed with that Node version.

```sh
nvm use
npm ci
npm run dev
```

The default data directory is `./workspace`. Set `WORKSPACE_DIR` to an absolute path to use another directory. For a production Node server:

```sh
npm run build
WORKSPACE_DIR=/absolute/path/to/workspace HOST=127.0.0.1 PORT=5173 ORIGIN=http://localhost:5173 BODY_SIZE_LIMIT=110M node build
```

`ORIGIN` must match the browser's address, including its scheme and port. Set `TZ` to your preferred server timezone for daily notes and date grouping.

## Docker and private access

```sh
docker compose up -d --build
```

Compose stores data in `./workspace`, restarts the server automatically, and binds port 5173 to **loopback** by default. Set `ORIGIN` to your actual browser-facing address. `HOST_PORT`, `BIND_ADDRESS`, and `TZ` are configurable.

For Tailscale, put Tailscale Serve or another private HTTPS reverse proxy in front of `http://127.0.0.1:5173`, and use its HTTPS address as `ORIGIN`. HTTPS enables installation and browser notification support where the browser supports them.

Baseplate is currently a **single trusted workspace**, without accounts or access controls. Keep it behind your private network or authenticated proxy. Public SaaS and multi-user permissions are not implemented. Do not run multiple Baseplate processes against the same workspace.

## Storage and recovery

**Both Markdown and SQLite are authoritative. The database is not disposable.** Document bodies live in Markdown; tasks, project metadata, captures, archives, relationships, and history depend on SQLite. Search and backlinks can be rebuilt from those sources.

```text
workspace/
  .app/app.db                  SQLite workspace state
  .app/backups/                Latest seven daily checkpoints
  .recovery/<id>/              Workspace retained before a restore
  projects/<stable-slug>/      Project home, notes, docs, decisions, meetings
  daily/<year>/               Daily Markdown notes
  inbox/inbox.md              Original scratchpad
  assets/                     Uploaded attachments
```

Managed Markdown carries stable IDs in frontmatter. Keep those IDs and the checklist markers when editing externally. The watcher discovers new Markdown and refreshes externally edited files; Settings shows indexing issues and offers a rebuild. Renaming a project or document in the app keeps its file path stable. Missing files retain their database records and history for recovery. External file moves between projects are not a supported way to move work.

### Backups

Settings downloads a `.baseplate.gz` bundle containing database records, Markdown, attachments, and document history. Restore first validates a staged database and previews counts, then asks you to confirm replacement. A copy of the previous workspace remains under `.recovery` on the same volume. Recovery copies are not automatically pruned.

A daily checkpoint is created on the first request each UTC day, retaining the latest seven. These are local recovery copies, so also keep downloaded backups on another device. Bundles do not recursively include backups, recovery folders, hidden files, or symlinks. Theme, saved searches, and unsent drafts live in browser storage and are not included.

**Before upgrading an existing installation:** stop the old server and copy the entire workspace, including `.app` and any SQLite WAL files. Then build and start the new version. Schema additions run automatically. Reindexing can recover documents after database loss, but cannot reconstruct task metadata or other database-only state. Never delete `.app` as a troubleshooting step.

To recover a retained pre-restore workspace manually, stop Baseplate, preserve the current workspace separately, and copy all contents of the chosen `.recovery/<id>` directory—including hidden files—back into the workspace root before restarting.

## Mobile and offline behavior

The responsive web app can be installed through compatible browsers. If the server is unreachable, an offline capture page stores a draft on that device. Open editors retain unsaved drafts and retry when connectivity returns. A capture kept offline must be sent once the server is reachable. This is not full offline workspace synchronization.

In-app reminders persist until dismissed or snoozed. Optional browser alerts require permission and an open Baseplate page; there is no background push delivery when the app is closed. Recurring tasks, native apps, repository synchronization, and collaborative editing are future work.

## Development

Svelte 5 / SvelteKit, SQLite (`better-sqlite3`), Markdown, and a filesystem watcher. No external account is required.

```sh
npm run check       # Svelte and TypeScript validation
npm test            # Focused unit and critical workflow checks
npm run build       # Production build
npm run format      # Format source and documentation
```

Integration tests use a disposable temporary workspace, including the backup restore check. Do not point tests or development experiments at your live workspace.
