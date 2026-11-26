# draft-companion (v2) — rules for Claude Code sessions

## Prime directive
`docs/DESIGN.md` is the build spec. Read it before writing code. Build milestones in the
order of §13, one at a time; a milestone is done when its acceptance criteria pass and
`docs/progress.md` has a note. D0 (smaltworks discovery) ends with an owner review — do not
start M0 before the owner has read `docs/smaltworks-capabilities.md`.

The v1 Python/FastAPI app was removed on purpose. It lives only in git history (tags
`2026.1`–`2026.4`); do not restore or port it unless the owner asks.

## Hard rules (DESIGN.md §2 — do not change without asking the owner)
- The app never fetches content data (rankings, projections, ADP, news, stats). Content
  comes only from user uploads, manual entry, or the bundled starter dataset.
- The only runtime network calls: the app's own static files, and direct browser calls to
  the Sleeper API during live sync. No server code, serverless/Pages Functions,
  Cloudflare Workers, or proxies. If a feature seems to need a server, stop and ask.
- No paid third-party data anywhere in the repo (fixtures, samples, demos, starter data).
  Fixtures are synthetic.
- Only `src/store/smalt/*` imports smaltworks packages. Everything else goes through the
  `Store` interface (`src/store/`).
- smaltworks packages are pinned to full commit hashes, never branches. Pins move only
  between milestones, and moving one re-runs `test/discovery/` and updates the report.
- Product name is the placeholder `draft-companion` until the owner picks one.

## Environment
- Development happens on a Mac and on a Windows machine. Every npm script must run on
  both: no bash-only syntax (`rm -rf`, `&&` chains with env vars, etc.) — use Node scripts
  or cross-platform packages.
- Node 22 LTS (`.nvmrc`).
- GitHub Pages is the real test environment (subpath `/fantasy-war-room/`, no COOP/COEP
  headers). Cloudflare Pages is production (headers on). See DESIGN.md §4.1.

## Git workflow
- One branch per milestone: `v2/<milestone>` (e.g. `v2/d0-discovery`, `v2/m0-scaffold`).
- Merge `--no-ff` to `main` when the milestone's acceptance criteria pass and the owner
  agrees, then add the note to `docs/progress.md`.

## Current state
- Repo reset for v2 on branch `v2/d0-discovery`. D0 (smaltworks discovery) in progress.
