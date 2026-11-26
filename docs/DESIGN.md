# Draft Companion v2 — Build Spec

> Hand-off document for Claude Code. Read this whole file before writing code.
> Status: approved for build, 2026-11-23. Owner decisions are in section 2; defaults Claude chose are marked **[DEFAULT]** and listed again in section 15.

---

## 1. Product

A public, offline-first **fantasy football draft companion** that runs entirely in the browser (desktop and phone).

Two primary spaces, equal weight in navigation:
1. **Draft Assistant** — prep board tuned to your league, mock drafts, and the live draft room: follow a draft (Sleeper sync or fast manual entry), see the best pick for your roster, and the odds each target is still there at your next pick.
2. **Analytics** — a library of pre-defined fantasy football analyses (best draft slot, roster-build strategies, positional scarcity, source disagreement, pick planner, and more) over the user's own data, plus a read-only query console for power users. Section 10A.

Who it's for: serious redraft players who pay for rankings (FantasyPros, 4for4, etc.) and want them in a tool built for their league instead of a spreadsheet.

---

## 2. Hard constraints (owner decisions — do not change without asking)

1. **Public product.** Built for strangers, not one person. No hard-coded personal leagues outside test fixtures.
2. **The app never fetches content data.** No scraping, no API calls for rankings, projections, ADP, news or stats. Content arrives only from: (a) user file uploads, (b) manual entry, (c) the starter dataset bundled with the release.
3. **One exception: live draft sync.** The app may read the user's *own* league and draft state (league settings, draft order, picks, rosters) from the draft platform, only after the user connects it. Sleeper first. ESPN only after the spike in section 9.4. Yahoo is out of scope for v2.0.
4. **Manual pick entry always works**, on every platform, including when sync fails mid-draft.
5. **Purpose-built fantasy football UI.** smaltworks is the data engine only. Do not ship smaltui, smaltbi or smaltnb as product UI.
6. **Bring your own data.** Users upload their own exports. Never ship paid third-party data (no FantasyPros/4for4/ESPN content in samples, fixtures, demos or the starter dataset). No feature that shares uploaded source data between users.
7. **Starter dataset bundled with every release** (section 5). Labelled "Baseline" in the UI; any user upload overrides it.
8. **User data stays on the device.** No accounts, no backend, no analytics that send user data anywhere. **[DEFAULT]** v2.0 is free and fully static.
9. **Everything runs in the browser.** At runtime the only network traffic allowed is: (a) loading the app's own static files and bundled starter dataset from the static host (then cached by the service worker), and (b) direct browser calls to the Sleeper API during live sync. No server code, no serverless functions, no proxy, no database server, no WASM-only dependency that needs a server. If any feature appears to need a server, stop and ask the owner. `pipeline/` and the test tooling run on the developer's machine or CI; they are build tools and are never shipped or called by the app.

---

## 3. Scope

### In v2.0
- Redraft snake drafts, 8–14 teams.
- Scoring: standard, half PPR, full PPR, TE premium (bonus per TE reception), custom point values.
- Lineups: any combination of QB, RB, WR, TE, FLEX (RB/WR/TE), SUPERFLEX (QB/RB/WR/TE), K, DEF, bench count.
- Imports: CSV and XLSX rankings/projections/ADP with column mapping.
- Valuation: league-specific projected points, value over replacement (VOR), tiers, consensus across sources, disagreement score, value vs ADP.
- Draft-slot simulator.
- **Analytics space** with 12 starter analyses and a read-only query console (section 10A).
- Live draft: Sleeper sync + manual entry, best available, roster needs, availability odds at next pick, position-run alerts.
- Mock draft mode (user vs simulated opponents).
- Post-draft grades for every team.
- Backup/export and restore.
- Installable PWA, works offline.

### Not in v2.0 (but the data model must not block them)
- **Dynasty** (rookie/startup drafts, age curves, pick values) → v2.1. **[DEFAULT]**
- Keeper leagues, auction drafts → later.
- Yahoo sync; ESPN sync unless the spike passes.
- In-season tools (start/sit, waivers, trades).
- User-authored analyses saved as reusable functions with parameters, full notebooks (smaltnb-style), AI coach (smaltai), smaltml models → v3. The analysis registry (10A.2) must make user-authored analyses an additive change.

---

## 4. Tech stack & architecture

| Layer | Choice |
|---|---|
| Language | TypeScript, `strict: true` |
| Build | Vite, static output. **[DEFAULT]** React 18 for UI |
| Hosting | **Build/test: GitHub Pages. Production: Cloudflare Pages.** Static only on both; no server code, no Pages Functions/Workers. See section 4.1. |
| Data engine | smaltworks: `smaltdb` (engine), `@smaltworks/smaltql` (SQL), `@smaltdb/df` (dataframes), `@smaltdb/io` (import/export), `smaltkit/engine` (loader + OPFS catalog) |
| Storage | OPFS via smaltdb, in a Web Worker |
| Heavy compute | Dedicated Web Workers for valuation, simulation, imports |
| Offline | Service worker caches the app shell and the bundled starter dataset only |
| Tests | Vitest (unit, using smaltdb's in-memory engine `Database.openMemory()` in Node); Playwright (browser, OPFS, mobile viewport) |

### 4.1 Hosting and deployment

| | Build & test | Production (public launch) |
|---|---|---|
| Host | GitHub Pages | Cloudflare Pages |
| Deploy | GitHub Actions workflow on push to `main` | Cloudflare Pages connected to the same repo, production branch `release` |
| URL | `https://<user>.github.io/<repo>/` | custom domain (TBD) |
| Vite `base` | `/<repo>/` | `/` |
| COOP/COEP headers | Not available (GitHub Pages can't set headers) | `public/_headers`: `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless` |
| smaltdb mode | Basic (one engine worker) | Parallel readers (`crossOriginIsolated === true`) |

Rules:
1. **One codebase, two targets.** Build-time env var `DEPLOY_TARGET=github|cloudflare` sets the Vite `base` path and nothing else. No feature may behave differently by target except what the browser's capabilities dictate.
2. **The app must work in both smaltdb modes.** Detect `crossOriginIsolated` at runtime; never assume it. Show the active mode in Settings → Diagnostics.
3. **All paths relative to `base`**: service worker scope, starter dataset URLs, worker script URLs, PWA manifest `start_url`/`scope`. Test this on GitHub Pages first; a subpath is where these break.
4. **Testing the production mode before launch:**
   - Local: `vite preview` configured to send the same COOP/COEP headers; Playwright runs the full suite in both modes (headers on and off) in CI.
   - Before launch: deploy to a Cloudflare Pages preview and run the Playwright smoke suite against it, including `crossOriginIsolated === true` and a live Sleeper API call succeeding under the headers.
   - Do not use header-injecting service worker hacks (e.g. coi-serviceworker) on GitHub Pages; they collide with our own service worker.
5. **Cut-over checklist (M11):** Cloudflare project created and linked to repo; `_headers` live; custom domain + HTTPS; smoke suite green on Cloudflare; GitHub Pages site replaced with a redirect page or unpublished so users don't end up on the test build. Note that users' saved data is per-origin: anything saved on the GitHub Pages URL does not carry over, so testers must export a backup and restore it on the new domain.
6. GitHub Pages on a free GitHub plan requires a **public repository**. If the code should stay private during development, a paid GitHub plan is needed. **[DEFAULT]** public repo.

### smaltworks dependency rules
- Not on npm yet: pin every smaltworks package to a **full commit hash** (`"smaltdb": "github:stenhoor/smaltdb#<sha>"`). Never a branch.
- The on-disk format may change before smaltdb 1.0. Therefore:
- **All data access goes through our own `Store` interface** (`src/store/`). No component, worker or feature imports smaltworks directly except `src/store/smalt/*`. A second implementation (`src/store/memory/*`, plain arrays) must exist for tests and as an emergency fallback, so smaltdb could later be swapped for SQLite-WASM or DuckDB-WASM. Analytics (10A) runs its SQL and dataframe queries through `Store` methods too (e.g. `store.query(sql, params)`, `store.frame(view)`), never by importing smaltql/smaltdf.

### 4.2 smaltworks discovery (milestone D0 — do this before writing any app code)

smaltworks is young, moves daily, and has no published packages, so nothing in this spec about its abilities may be taken on trust. Claude Code must read the code and docs, prove the capabilities we depend on with small tests, and write down what it found.

**1. Clone and pin.** Clone into `vendor-src/` (git-ignored, read-only reference): `stenhoor/smaltdb`, `smaltql`, `smaltdf`, `smaltkit`, `smaltdb-io`, `smaltdb-external`, `smalt-brand` (for `WORK.md`, `DECISIONS.md` and ADRs only), and skim `smaltui` and `smaltbi` as reference apps that already load the engine in a browser. Record the commit hash of each in `docs/smaltworks-capabilities.md`; those hashes become the pins in `package.json`.

**2. Read, in this order.**
- Each repo's `README.md` and `CLAUDE.md` (the maintainer's own working rules).
- smaltdb: `docs/ARCHITECTURE.md`, `docs/WORKER_MODEL.md`, `docs/STORAGE_FORMAT.md` (skim), `docs/ROADMAP.md`, `docs/OPEN_QUESTIONS.md`, `docs/reference/api/engine.md`, `docs/reference/api/plugins.md`, `docs/reference/api/errors.md`, `docs/research/benchmark-methodology.md`, and the ADR index.
- smaltql: README, its docs folder (SQL reference, functions reference, client API).
- smaltdf: README and API docs.
- smaltkit: README (`smaltkit/engine` loader, OPFS catalog).
- smaltdb-io / smaltdb-external: README (what file formats and sources they read; whether they accept a browser `File`/`Blob`).
- smalt-brand `WORK.md`: what is in progress or proposed, so we don't build on something about to change.
- smaltui/smaltbi: how they bundle and start the engine worker, vendor the engine, and handle the base path on GitHub Pages.
- Open issues labelled as bugs in smaltdb and smaltql.

**3. Prove each capability with a test** in `test/discovery/` (Vitest with the in-memory engine where possible; Playwright for browser-only behaviour). Fill this table in `docs/smaltworks-capabilities.md` with: status (works / works with caveat / missing), the test file that proves it, and notes.

| # | Capability we depend on | Used by |
|---|---|---|
| C1 | Engine starts in a Web Worker from a Vite build, including under a GitHub Pages subpath | everything |
| C2 | Data persists in OPFS across reloads in Chromium, Firefox, WebKit | everything |
| C3 | Runs without cross-origin isolation (basic mode) and detects/uses parallel readers when isolated | 4.1 |
| C4 | Transactions: multi-statement atomic writes; single-pick write latency < 50 ms | draft room |
| C5 | Bulk insert of ~2M rows (simulation output) and GROUP BY over it within the 10.2 budget | simulator, analytics |
| C6 | SQL features: CTEs, window functions (`ROW_NUMBER`, `RANK`, `LAG`, `LEAD`, running sums), `PERCENTILE`/quantiles or a workaround, JSON columns or a workaround | valuation, analytics |
| C7 | Views (and whether materialized views help for `league_values`) | 6, 10A.4 |
| C8 | smaltdf: filter, withColumns, groupBy/agg, joins, window/rank, `collect()` to typed arrays | analytics |
| C9 | Importing CSV (and XLSX if any) from a browser `File` via smaltdb-io; otherwise we parse ourselves and bulk insert | imports |
| C10 | Loading the bundled starter dataset (Parquet or JSON) from our own static files | 5 |
| C11 | Enforcing read-only queries for the console (read-only connection, or parse-and-reject via smaltql's parser) | 10A.5 |
| C12 | Query cancellation and timeouts | analytics, availability odds |
| C13 | Multi-tab: two tabs open, one writes, the other sees the change | 11 |
| C14 | Schema introspection (`information_schema`) for the view-snapshot test | 10A.4 |
| C15 | Export/import of a whole database or tables, for backups | 11 |
| C16 | Error codes and how a corrupted or old-format database is reported | migrations, durability |
| C17 | Bundle size of engine + smaltql + smaltdf in our production build | performance |

**4. Write the report** `docs/smaltworks-capabilities.md`: the pinned commits, the table above, a short "how to use it in this app" section (start-up code, worker setup, query patterns we will use), known bugs and workarounds, anything proposed in `WORK.md` that could affect us, and a list of **gaps**. For each gap, propose: workaround in our code, plain-TypeScript fallback in `src/store/memory`, or an issue to raise with the maintainer (draft the issue text; do not file it).

**5. Stop for the owner.** D0 ends with the report. Do not start M0 until the owner has read it, because a missing capability may change the plan (for example, falling back to plain TypeScript for the simulator's storage).

**Updating pins later:** any change to a smaltworks commit pin re-runs `test/discovery/` and updates the report's table. A pin is never moved during a milestone, only between milestones.

### Module layout
```
src/
  app/            routes, layout, PWA registration
  ui/             components (board, player row, pick entry, charts)
  store/          Store interface + smalt/ and memory/ implementations, migrations
  domain/         pure TS: types, scoring, VOR, tiers, consensus (no I/O)
  import/         file parsing, format detection, column mapping, player matching
  sim/            draft simulator + opponent model (worker entry)
  analytics/      analysis registry, the 12 starter analyses, public views, query console
  sync/           platform adapters: sleeper/, manual/, (espn/ behind a flag)
  backup/         export/restore
pipeline/         starter-dataset build (Node), NOT shipped in the app
public/data/      starter dataset output, versioned
test/fixtures/    leagues, synthetic rankings (no paid data)
```
`domain/` must be pure and fully unit-tested: it is the product.

---

## 5. Starter dataset

Built by `pipeline/` (Node script run by us before each release; it may fetch open sources at build time). The shipped app only reads the files it produces.

Output: `public/data/baseline/<season>-<yyyymmdd>/` with `manifest.json` (version, season, build date, sources with licenses and attribution text) plus data files (Parquet or JSON; pick whatever `@smaltdb/io` loads best).

Contents:
1. **players** — id, name, position, NFL team, bye week, birth date, rookie flag, active flag.
2. **player_ids** — crosswalk: our id ↔ Sleeper id ↔ ESPN id ↔ Yahoo id ↔ normalized name keys used by FantasyPros/4for4 exports.
3. **baseline_projections** — season stat-line projections we compute from open historical stats (simple model: weighted last 3 seasons per game × expected games, regressed toward positional mean; team changes ignored in v2.0). Stat lines, not points, so any scoring applies.
4. **baseline_adp** — only if a source licensed for redistribution with credit is confirmed. Otherwise this file is absent and the UI says "Upload ADP for draft simulation."
5. **history** — past seasons' ADP-at-draft vs end-of-season finish by position, for hit-rate charts (if licensing allows; else skip).

Rules:
- `pipeline/sources.md` lists every source, its license, and the exact attribution string. A source without a confirmed license must not be used. **Candidates to verify:** nflverse data releases (stats, rosters), the DynastyProcess player-ID database (crosswalk). Do not assume their licenses; check and record.
- Attribution strings appear on the app's About screen.
- Starter data is updated by an app release, never by a runtime download.

---

## 6. Data model

All tables live in the user's local database. Types are logical; map to smaltdb types.

```
meta(key TEXT PK, value TEXT)                          -- schema_version, baseline_version, created_at

players(id TEXT PK, name, pos, team, bye INT, birth_date, rookie BOOL, active BOOL, source TEXT)
  -- source = 'baseline' | 'user'
player_ids(player_id, platform TEXT, external_id TEXT, PK(platform, external_id))
name_keys(key TEXT PK, player_id)                      -- normalized names → id
match_overrides(source_id, raw_name, raw_team, raw_pos, player_id)  -- user fixes, remembered

sources(id TEXT PK, name, kind, imported_at, file_name, weight REAL, enabled BOOL, is_baseline BOOL)
  -- kind = 'rankings' | 'projections' | 'adp'
rankings(source_id, player_id, overall_rank REAL, pos_rank REAL, tier INT NULL)
projections(source_id, player_id, stat TEXT, value REAL)   -- long format: pass_yds, pass_td, int,
  -- rush_att, rush_yds, rush_td, rec, rec_yds, rec_td, fum_lost, two_pt, fg_*, xp, def_* ...
  -- OR a direct points column: stat = 'points_<scoringPresetId>'
adp(source_id, player_id, adp REAL, adp_std REAL NULL)

leagues(id TEXT PK, name, teams INT, draft_type TEXT /*snake*/, user_slot INT NULL,
        scoring JSON, lineup JSON, bench INT, platform TEXT NULL, platform_league_id TEXT NULL,
        format TEXT /*redraft|dynasty*/ DEFAULT 'redraft')
drafts(id TEXT PK, league_id, status /*setup|live|done*/, platform_draft_id NULL,
       slot_to_team JSON, started_at, mode /*real|mock*/)
picks(draft_id, pick_no INT, round INT, slot INT, team INT, player_id, source /*sync|manual*/,
      created_at, PK(draft_id, pick_no))

-- derived (rebuilt, never edited by hand)
league_values(league_id, player_id, pts REAL, vor REAL, pos_rank INT, overall_rank INT,
              tier INT, consensus_rank REAL, disagreement REAL, adp REAL NULL, value_vs_adp REAL NULL)
sim_runs(id PK, league_id, created_at, params JSON, seed INT)
sim_results(run_id, slot INT, mean_pts REAL, p10 REAL, p50 REAL, p90 REAL, build JSON)
```

`format` exists now so dynasty (v2.1) is an additive change, not a migration of everything.

### Migrations
- `meta.schema_version` integer. `src/store/migrations/NNN-name.ts`, run in order on open, each in a transaction.
- A migration must never drop user tables (`sources`, `rankings`, `projections`, `adp`, `leagues`, `drafts`, `picks`, `match_overrides`). Derived tables may be dropped and rebuilt.
- Loading a new starter dataset replaces only `is_baseline = true` rows.

---

## 7. Imports

Flow: **choose file → detect format → map columns → match players → review → save.**

1. **Formats:** CSV, TSV, XLSX. Max 10 MB. Parse in a worker.
2. **Detection:** `src/import/profiles/*.ts`, each a known export layout (header signatures → field map). Write profiles only from header names, never by bundling real files. Unknown layout → manual mapping.
3. **Mapping screen:** for each target field (name, team, position, overall rank, positional rank, tier, ADP, each stat or points) pick a column or "none". Save the mapping as a reusable profile on the device.
4. **Player matching** (`src/import/match.ts`), in order:
   1. external id column if present (Sleeper/ESPN/Yahoo id via `player_ids`)
   2. normalized name + position + team
   3. normalized name + position
   4. user override from `match_overrides`
   5. fuzzy candidates (edit distance ≤ 2) shown to the user, never auto-accepted
   Normalization: lowercase, strip punctuation, strip suffixes (jr, sr, ii, iii, iv, v), collapse spaces, known nickname map (e.g. "dj"/"d.j.", "mitch"/"mitchell"), team code aliases (JAC/JAX, LA/LAR, WSH/WAS, LV/OAK). DEF rows match by team.
5. **Review screen:** matched count, unmatched list with fix controls. Target ≥ 98% auto-match on a typical top-300 export.
6. Each import becomes one row in `sources` with a weight (default 1.0) that the user can change or disable.

---

## 8. Valuation engine (`src/domain/`)

All functions pure, deterministic and unit-tested. Rebuild `league_values` when sources, weights or league settings change (debounced, in a worker; target < 300 ms for 600 players).

### 8.1 Projected points
`points = Σ stat × scoring[stat]`, plus `te_premium × rec` for TEs. If a source supplies points only, use them directly for leagues whose scoring matches that preset; otherwise mark the source "rank-only" for that league.

### 8.2 Consensus
- Per source, convert to **positional rank**.
- Consensus positional rank = weighted mean across enabled sources with a value for that player (minimum one source).
- Consensus points = weighted mean of projection sources. If no projection source covers a player, map consensus positional rank onto the points curve of the baseline projections at that position (rank → points interpolation).
- **Disagreement** = weighted standard deviation of overall rank across ranking sources; null if fewer than 2 sources. Show as a badge when in the top 20% for its position.

### 8.3 Replacement level & VOR
1. Starters per position from lineup: `QB, RB, WR, TE, K, DEF` × teams.
2. Allocate FLEX and SUPERFLEX slots greedily: for each flex slot × teams, assign the best remaining eligible player by points; count where they land.
3. Replacement player at position P = the next-best P after starters + flex allocation. Replacement points = mean of the 3 players at and after that index (smooths noise).
4. `VOR = points − replacement_points(P)`.
5. Overall board rank = sort by VOR desc. K and DEF: clamp so they never rank before round `rounds − 2` in the recommendation (they can still be shown with their true VOR).

### 8.4 Tiers
Within each position sorted by points: start a new tier when the gap to the previous player > `max(1.5 × median gap of the top 2×starters, 4 points)`. Minimum tier size 2, maximum tier count 12 per position. Thresholds are constants in one file so they can be tuned.

### 8.5 Value vs ADP
`value_vs_adp = adp − consensus_overall_rank` (positive = falls later than he should = value). Null without ADP.

---

## 9. Live draft

### 9.1 Draft state
Single source of truth: `picks` for the draft. Everything else (best available, rosters, needs, odds) is derived. Every pick write is one transaction.

### 9.2 Manual entry (build first)
- Always-visible search box: type ≥ 2 characters → top 6 available players (prefix on first or last name, then fuzzy), tap/Enter to draft to the team on the clock.
- **Target: under 2 seconds and 2 interactions per pick.**
- Undo last pick; edit any pick (change player or team); "jump to pick" for catch-up.
- Works with sync on: a manual pick that sync later contradicts shows a conflict banner, and sync wins after the user confirms.

### 9.3 Sleeper sync (v2.0)
Read-only public API, no auth. Base `https://api.sleeper.app/v1`.
- Connect by: draft ID, league ID, or username → season leagues → drafts.
- `GET /league/{league_id}` → teams, roster positions, scoring settings → prefill `leagues` (user confirms).
- `GET /draft/{draft_id}` → status, type, settings, `draft_order`, `slot_to_roster_id`.
- `GET /draft/{draft_id}/picks` → picks with `pick_no`, `round`, `draft_slot`, `player_id`, `picked_by`, `metadata` (name, position, team).
- Poll picks every 3 s while the tab is visible and status is `drafting`; every 30 s while hidden; stop when `complete`. Back off exponentially on errors (max 30 s) and show "Sync paused — manual entry active."
- Map `player_id` via `player_ids` (platform `sleeper`); fall back to name/position/team from `metadata`; unknown players are created as `source='user'` rows.
- Never call `/players/nfl` (player data comes from the starter dataset).
- First task: confirm the endpoints answer browser requests (CORS) from a static origin. If not, stop and report; do not add a proxy.

### 9.4 ESPN spike (time-boxed, 1 day, behind feature flag `espn`)
Answer and write up in `docs/espn-spike.md`: can a static browser app read draft picks for (a) public and (b) private leagues without a server? What does the user have to paste? How stable has the API been? Do not ship ESPN unless the owner approves the write-up.

### 9.5 Draft-room screen
- **Board:** best available sorted by VOR for this league; filters by position; tier dividers; badges for value vs ADP, disagreement, rookie, bye conflict with my starters.
- **My roster** with open starting slots and bye weeks.
- **Recommendation:** top 3 picks for me, each with one reason (e.g. "Last tier-2 RB", "82% gone before your next pick").
- **Availability odds** for my top 10 targets at my next pick (section 10.3).
- **Run alert:** banner when ≥ 3 of the last 5 picks are one position.
- **Team grid:** all rosters by position.
- Phone layout first: board + search on one screen, roster and grid as tabs.

---

## 10. Simulator (`src/sim/`, runs in workers)

### 10.1 Opponent model (v2.0)
For each opponent pick, score every available player:
```
w = exp(-(adp - pick_no) / σ) × need(pos) × cap(pos)
σ = max(2.5, 0.12 × pick_no)
need = 1.5 if a starting slot for pos is empty and ≤ 2 rounds of slack remain, else 1.0
cap = 0 if roster already at max for pos (QB 3, TE 3, K 1, DEF 1 before last 2 rounds; RB/WR 8), else 1
```
Sample a player proportional to `w`. Players without ADP get `adp = consensus_overall_rank + 10`. Seeded RNG (e.g. mulberry32) so a run with the same seed is reproducible. Keep the model behind an interface (`OpponentModel`) so a trained model can replace it later.

### 10.2 Draft-slot finder
- For each slot 1..teams: run N full drafts (default 2,000; user can pick 500–10,000). "My" team picks by highest VOR with the same `need`/`cap` rules.
- Score each of my rosters: **best possible starting lineup points** (optimal assignment incl. flex) + `0.15 ×` points of the best bench player at each of RB/WR (injury cover). Constants in one file.
- Store mean, p10, p50, p90 per slot and the most common roster build (positions by round) in `sim_results`.
- Output screen: chart of mean with p10–p90 range per slot, best slot highlighted, plus "how to draft from slot X" (typical picks by round).
- Split work across `navigator.hardwareConcurrency − 1` workers (min 1). Show progress; cancelable.
- Performance budget: 2,000 sims × 12 slots × 12 teams × 16 rounds finishes in < 20 s on a 2022 mid-range phone. If not, cut the default N and say so.

### 10.3 Availability odds (live)
After every pick: from the current board, simulate 500 continuations to my next pick; odds = share of runs where the player is still available. Target < 1 s; cancel the previous run when a new pick arrives.

### 10.4 Mock draft
User drafts against the opponent model from a chosen slot. Same draft-room screen, `drafts.mode = 'mock'`.

### 10.5 Post-draft grades
For each team: optimal starting lineup points, rank in league, positional strengths/weaknesses vs league average. Shareable as an image or text **with no source rankings in it** (only the user's league, team names, rosters and our letter grades).

---

## 10A. Analytics space (`src/analytics/`)

The second primary space of the app. It is where smaltworks earns its place: every analysis is a smaltql/smaltdf query (plus simulator runs where noted) over the user's local data, run in a worker.

### 10A.1 Layout
- **Library** screen: cards grouped by phase (Prep, Draft strategy, Sources, Post-draft). Each card: title, one-line question it answers, required data (e.g. "needs ADP"), last run time.
- **Analysis** screen: inputs panel (league, sources, positions, other parameters) → result as a chart and a sortable table → a "What this means" text block generated from the numbers by fixed rules (no AI). Actions: re-run, export table as CSV, pin to Home, open the underlying query in the console.
- If required data is missing, the card says what to upload and links to the import wizard instead of running.
- Phone: one column, chart above table, inputs in a collapsible sheet. Desktop: inputs left, results right.

### 10A.2 Analysis registry
Every analysis implements one interface, so adding one (by us now, by users in v3) never touches the UI:
```ts
interface Analysis<P> {
  id: string; title: string; question: string;
  group: 'prep' | 'strategy' | 'sources' | 'postdraft';
  requires: Array<'adp' | 'projections' | 'rankings>=2' | 'draft' | 'history'>;
  params: ParamSpec<P>;            // drives the inputs panel
  run(ctx: AnalysisContext, p: P, signal: AbortSignal): Promise<AnalysisResult>;
}
interface AnalysisResult {
  table: { columns: ColumnSpec[]; rows: unknown[][] };
  chart?: ChartSpec;               // bar | line | scatter | heatmap | range (p10–p90)
  insights: string[];              // rule-generated sentences
}
```
`AnalysisContext` gives access to the public views (10A.4), the simulator, and the active league. Results are cached by (analysis id, params, data version) and invalidated when sources, league settings or the starter dataset change.

### 10A.3 Starter analyses (v2.0 ships all 12)

| # | Analysis | Question it answers | Output | Requires |
|---|---|---|---|---|
| 1 | **Best draft slot** | Which slot gives my league's best expected team? | Range chart per slot (mean, p10–p90) + typical build | ADP |
| 2 | **Roster-build strategies** | How do Zero RB, Hero RB, Robust RB, Elite TE, Late QB and Best Available compare from my slot? | Range chart per strategy + positional points breakdown | ADP |
| 3 | **Pick planner** | Who is realistically available at each of my picks? | Per my pick: top 10 likely available with odds | ADP |
| 4 | **Positional scarcity** | Where does each position fall off a cliff in my league? | VOR-by-rank line chart per position, replacement levels marked | — |
| 5 | **Tier map** | How many players are in each tier and when do tiers run out vs ADP? | Tier blocks per position against ADP round | — (ADP optional) |
| 6 | **Steals & traps** | Who goes later/earlier than my consensus says they should? | Ranked table by round with value vs ADP | ADP |
| 7 | **Source disagreement** | Which players do my sources disagree on most? | Scatter: consensus rank vs disagreement; table | rankings ≥ 2 |
| 8 | **Source vs source** | How does source A differ from source B? | Rank-vs-rank scatter, biggest differences by position | rankings ≥ 2 |
| 9 | **League settings impact** | How does a player's value change across my leagues? | Table: player × league VOR/rank; chart for selected players | ≥ 2 leagues |
| 10 | **Bye-week check** | Where do my targets or my roster stack byes? | Week × position grid | — |
| 11 | **Draft recap & power rankings** | How did every team in my draft come out? | Ranked teams, positional strength heatmap | completed draft |
| 12 | **Historical hit rates** | How often does a player drafted in round N at position P finish as a starter? | Heatmap round × position | history (only if the starter dataset includes it; otherwise the card is hidden) |

Analyses 1–3 reuse the simulator (section 10) with strategy-specific "my team" policies; strategies are defined as data (position caps by round), not code, so new ones are cheap to add.

### 10A.4 Public views (the analytics contract)
Analyses and the query console read only from stable, documented, read-only views, never the raw tables:
`v_players`, `v_sources`, `v_rankings`, `v_projections_points` (points per player per league), `v_adp`, `v_values` (= league_values), `v_tiers`, `v_drafts`, `v_picks`, `v_rosters`, `v_sim_results`, `v_history`.
- Columns documented in `docs/analytics-views.md`, generated from code.
- Migrations may change tables freely but must keep these views' columns stable (add-only). A test asserts each view's column list against a snapshot.

### 10A.5 Query console (power users)
- SQL editor (smaltql dialect) over the public views only; read-only (any statement other than SELECT/WITH is rejected before it reaches the engine).
- Result grid, quick chart (pick x/y/series), export CSV, save named queries locally.
- Each starter analysis has "Open query" to show its SQL as a starting point.
- Desktop-first; on phones it is available but not optimized.
- Query timeout 10 s, cancelable.

### 10A.6 Rules
- Same data rules as the rest of the app: everything local, nothing uploaded. CSV exports are the user's own files on their own device.
- Charts and shares that contain source rankings are for the user only: the app offers image sharing only for analyses 1–4, 9–12 when they are computed from Baseline data or league results, never for analyses that display third-party rankings (6–8).
- Performance: non-simulation analyses < 1 s for 600 players; simulation analyses show progress and are cancelable.

---

## 11. Storage, backup, durability

- On first meaningful save, call `navigator.storage.persist()`; show the result in Settings.
- Prompt to install the PWA (Add to Home Screen) on iOS — Safari may clear storage for sites that go unused for a while.
- **Export backup:** one file with every user table (not derived tables, not baseline rows) + `schema_version`. **Restore** runs migrations if the backup is older.
- Auto-reminder to back up after any import and 24 h before a scheduled draft.
- Multi-tab: the draft room may be open in two tabs; writes go through the engine's single-writer model; other tabs refresh on change.

---

## 12. Screens

Top-level navigation: **Draft Assistant | Analytics | Data | Settings** (bottom tab bar on phones).

1. **Home** — leagues list, next draft, pinned analyses, "Find my best draft slot" call to action.
2. **Draft Assistant**
   - **League setup** — presets (Standard, Half PPR, PPR, Superflex, TE Premium) + full editor; or "Import from Sleeper".
   - **Board (prep)** — league-specific values, tiers, filters, notes/tags per player (stored locally: target, avoid, sleeper).
   - **Draft room** — section 9.5 (real or mock).
   - **Post-draft** — grades.
3. **Analytics** — library, analysis screens, query console (section 10A). The slot finder (10.2) lives here as analysis #1.
4. **Data** — sources (imported files, weights, enable/disable, re-import, baseline version) and the import wizard (section 7).
5. **Settings** — backup/restore, storage status, diagnostics (smaltdb mode), data attributions, about.

Design: dark and light themes; readable at arm's length on a phone; every tap target ≥ 44 px.

---

## 13. Milestones & acceptance criteria

Each milestone ends with green tests and a short note in `docs/progress.md`.

| # | Milestone | Done when |
|---|---|---|
| D0 | smaltworks discovery | Section 4.2: repos read, capabilities C1–C17 tested, `docs/smaltworks-capabilities.md` written with pins and gaps; owner has reviewed it. |
| M0 | Scaffold | Vite + TS strict + React builds static; Vitest + Playwright run in CI; smaltworks packages pinned to commits; `Store` interface with memory implementation; GitHub Actions deploys `main` to GitHub Pages and the page loads at the repo subpath. |
| M1 | Store on smaltdb | smaltdb implementation passes the same Store test suite as memory; migrations run; data survives reload in Chromium, Firefox, WebKit (Playwright). |
| M2 | Starter dataset pipeline | `pipeline/` produces a versioned dataset + manifest; `sources.md` lists licenses; app loads baseline on first open with no network. |
| M3 | Leagues + valuation | League editor and presets; `domain/` scoring, replacement, VOR, tiers, consensus with unit tests including the four test leagues (section 14). |
| M4 | Imports | Wizard, profiles, column mapping, matching with overrides; ≥ 98% auto-match on a synthetic 300-row fixture with messy names. |
| M5 | Prep board | Board screen with tiers, badges, notes; values rebuild < 300 ms. |
| M6 | Manual draft room | Live draft fully manual: entry < 2 s, undo/edit, rosters, needs, recommendations, run alerts. |
| M7 | Simulator | Slot finder + availability odds + mock draft; seeded runs reproducible; performance budget met or documented. |
| M7A | Analytics space | Registry + public views with column-snapshot test; all 12 starter analyses (or #12 hidden if no history data) with charts, tables, insights and CSV export; query console read-only and limited to views; results cache invalidates correctly. |
| M8 | Sleeper sync | Connect by draft/league/username; live polling; conflict handling; tested against recorded API responses (fixtures), never live in CI. |
| M9 | Durability | Backup/restore with migration; persist(); PWA install + offline shell. |
| M10 | Post-draft + polish | Grades, sharing (no source data), accessibility pass, About/attributions. |
| M11 | Production cut-over | Section 4.1 checklist complete; app live on Cloudflare Pages with `crossOriginIsolated === true`; GitHub Pages test site retired. |
| — | ESPN spike | `docs/espn-spike.md` delivered; owner decides. |

Build in order. Manual draft (M6) must be complete before sync (M8): sync only adds an input to a working draft room.

---

## 14. Testing

- `domain/` and `import/match.ts`: ≥ 90% line coverage, table-driven tests.
- Test leagues (fixtures in `test/fixtures/leagues.ts`):

| Fixture | Teams | Lineup | Bench | Scoring |
|---|---|---|---|---|
| `paul` | 10 | QB, 2RB, 2WR, TE, FLEX, K, DEF | 4 | PPR |
| `hybridAgile` | 12 | QB, 2RB, 2WR, TE, FLEX, K, DEF | 6 | Half PPR |
| `graw` | 12 | QB, 2RB, 2WR, TE, 2FLEX, K, DEF | 5 | PPR |
| `infinity` (dynasty, v2.1 — use as redraft now) | 12 | QB, 2RB, 2WR, TE, 2FLEX, K, DEF | 15 | Half PPR |
| `superflexTEP` | 12 | QB, 2RB, 3WR, TE, FLEX, SUPERFLEX, K, DEF | 6 | PPR + 0.5 TE premium |

- Sanity tests: replacement RB in `graw` (2 flex) is deeper than in `hybridAgile` (1 flex); QB VOR rises sharply in `superflexTEP`; the TE premium raises TE VOR.
- Simulator: same seed ⇒ identical results; with ADP = consensus and σ → 0, opponents draft in ADP order.
- Sync: recorded Sleeper JSON fixtures for setup, mid-draft, complete, error.
- **No paid third-party data anywhere in the repository.** Fixtures are synthetic (realistic names allowed, invented numbers).

---

## 15. Defaults chosen by Claude (owner may override)

1. v2.0 is **free and fully static**; no accounts.
2. **Redraft only in v2.0**; dynasty in v2.1, with `leagues.format` in place now.
3. **React** for UI.
4. ESPN only if the spike passes; Yahoo out of v2.0.
5. Opponent model is the formula in 10.1; a trained model is a later drop-in.
6. Product name: placeholder `draft-companion` until the owner picks one.

## 16. Open questions for the owner
- Product name and domain.
- Is the v1 codebase reused anywhere? (Not reviewed.)
- Target date for public beta. Recommendation: before best-ball season (May 2027); redraft peak is August.
