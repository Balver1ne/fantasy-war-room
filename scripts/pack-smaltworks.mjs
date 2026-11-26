// Builds the smaltworks packages pinned in vendor/smaltworks/pins.json into tarballs next to it, then points
// package.json at them with file: dependencies. Run it only when moving a pin (between milestones, CLAUDE.md), then
// `npm install`, re-run test/discovery, and commit vendor/smaltworks/, package.json and package-lock.json.
//
// Why tarballs in the repo: the smaltworks packages are not on npm yet and their repositories don't commit dist/, so a
// github:owner/repo#sha dependency installs source without a build (docs/smaltworks-capabilities.md, C0). Building is
// slow and some packages' build scripts are Unix-only, so we build once and everyone (Mac, Windows, CI) installs the
// same tarballs. Adapted from smaltworks' scripts/fetch-packed.mjs (MIT). Delete this when 0.9.0 is on npm.
//
//   node scripts/pack-smaltworks.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const vendor = join(root, 'vendor/smaltworks');
const cache = join(root, '.cache/smaltworks');
const pins = JSON.parse(readFileSync(join(vendor, 'pins.json'), 'utf8'));
const isWindows = process.platform === 'win32';

mkdirSync(cache, { recursive: true });
const tarballs = new Map();
const order = Object.keys(pins).sort((a, b) => (a === 'smaltdb' ? -1 : b === 'smaltdb' ? 1 : 0));
for (const name of order) tarballs.set(name, pack(name, pins[name]));

// Replace the vendored tarballs and the package.json entries.
for (const f of readdirSync(vendor)) if (f.endsWith('.tgz')) rmSync(join(vendor, f));
const pkgPath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
pkg.dependencies = { ...(pkg.dependencies ?? {}) };
for (const [name, tgz] of tarballs) {
  const file = tgz.split(/[\\/]/).pop();
  copyFileSync(tgz, join(vendor, file));
  pkg.dependencies[name] = `file:vendor/smaltworks/${file}`;
}
pkg.dependencies = Object.fromEntries(Object.entries(pkg.dependencies).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
console.log(`pack-smaltworks: vendored ${[...tarballs.keys()].join(', ')}. Now run npm install.`);

function pack(name, pin) {
  if (!/^[0-9a-f]{40}$/.test(pin.ref ?? '')) fail(`${name}: a pin needs a full 40-character commit "ref"`);
  const slug = name.replace(/^@/, '').replace(/\//g, '-');
  const tgz = join(cache, `${slug}-${pin.ref}.tgz`);
  if (existsSync(tgz)) return tgz;
  const src = join(cache, 'src', `${pin.repo.replace('/', '-')}-${pin.ref}`);
  if (!existsSync(join(src, 'package.json'))) {
    rmSync(src, { recursive: true, force: true });
    mkdirSync(src, { recursive: true });
    run('git', ['init', '-q'], src);
    run('git', ['fetch', '-q', '--depth', '1', `https://github.com/${pin.repo}.git`, pin.ref], src);
    run('git', ['checkout', '-q', 'FETCH_HEAD'], src);
  }
  run('npm', ['ci', '--no-audit', '--no-fund'], src);
  if (name !== 'smaltdb') {
    // Build each package against the pinned engine, not the one its own repository pins.
    const core = tarballs.get('smaltdb');
    if (!core) fail(`${name}: smaltdb must be pinned too`);
    run('npm', ['install', '--no-save', '--no-audit', '--no-fund', core], src);
  }
  run('npm', ['run', 'build'], src);
  const out = execFileSync('npm', ['pack', '--json', '--pack-destination', cache], { cwd: src, encoding: 'utf8', shell: isWindows });
  renameSync(join(cache, JSON.parse(out)[0].filename), tgz);
  return tgz;
}

function run(cmd, args, cwd) {
  // npm is npm.cmd on Windows, which execFileSync only finds through a shell.
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: isWindows && cmd === 'npm' });
}

function fail(message) {
  console.error(`pack-smaltworks: ${message}`);
  process.exit(1);
}
