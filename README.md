# draft-companion

> Placeholder name. This repo was `fantasy-war-room` v1 (a local Python app); v2 is a full rebuild.

A free, offline-first fantasy football draft companion that runs entirely in the browser,
on desktop and phone. Bring your own rankings and projections; your data never leaves your
device. Live draft sync with Sleeper, a draft-room board tuned to your league, mock drafts,
a draft-slot simulator, and an analytics space.

The build spec is [docs/DESIGN.md](docs/DESIGN.md). Progress is in
[docs/progress.md](docs/progress.md).

## Status
Milestone D0: proving the smaltworks data engine's capabilities before writing app code.
Nothing usable yet.

## Setup
Requires Node 22 LTS.

- **Mac and Windows:** install Node 22 LTS from https://nodejs.org. (On macOS 13, Homebrew
  builds Node from source, which takes hours; the nodejs.org build doesn't.)

Then, from the repo root (same on both):

```
npm ci
npx playwright install
npx vitest run
```
