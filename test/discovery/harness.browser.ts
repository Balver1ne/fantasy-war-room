// D0 capability tests in real browsers (DESIGN.md §4.2), against the harness page built with DEPLOY_TARGET=github, so
// everything runs under the /fantasy-war-room/ subpath. Projects: chromium, firefox and webkit, each "plain" (no
// COOP/COEP, like GitHub Pages) and "isolated" (headers on, like Cloudflare Pages). Measurements are attached as
// annotations and land in test-results/discovery.json.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

type Harness = Window['harness'];

const ready = async (page: Page): Promise<void> => {
  await page.goto('./');
  await page.waitForFunction(() => window.harnessReady === true);
};
const h = <K extends keyof Harness>(page: Page, fn: K, ...args: Parameters<Harness[K]>) =>
  page.evaluate(([f, a]) => (window.harness[f as K] as (...x: unknown[]) => unknown)(...(a as unknown[])), [fn, args] as const) as Promise<
    Awaited<ReturnType<Harness[K]>>
  >;
const note = (type: string, value: unknown): void => {
  test.info().annotations.push({ type, description: JSON.stringify(value) });
};
const isolatedProject = (): boolean => test.info().project.name.endsWith('-isolated');

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('C1 engine starts in a worker from the Vite build, under the subpath', async ({ page }) => {
  const caps = await h(page, 'caps');
  note('caps', caps);
  expect(caps.baseUrl).toBe('/fantasy-war-room/');
  await h(page, 'open', 'c1', { storage: 'memory' });
  expect((await h(page, 'query', 'SELECT 1 + 1 AS two')).rows).toEqual([[2]]);
  await h(page, 'close');
});

test('C3 basic and isolated modes are detected', async ({ page }) => {
  const caps = await h(page, 'caps');
  expect(caps.crossOriginIsolated).toBe(isolatedProject());
  await h(page, 'deleteDb', 'c3');
  await h(page, 'open', 'c3');
  await h(page, 'bulk', 200_000, 'csv');
  // Several read-only queries at once: parallel readers take some when the page is isolated.
  await page.evaluate(() =>
    Promise.all(Array.from({ length: 8 }, (_, i) => window.harness.query('SELECT slot, avg(pts) FROM sim_rows WHERE sim % 8 = ? GROUP BY slot', [i]))),
  );
  note('C3 stats', { crossOriginIsolated: caps.crossOriginIsolated, ...(await h(page, 'stats')) });
  await h(page, 'close');
  await h(page, 'deleteDb', 'c3');
});

test('C2 data persists in OPFS across a reload', async ({ page }) => {
  await h(page, 'deleteDb', 'c2');
  await h(page, 'open', 'c2');
  await h(page, 'exec', 'CREATE TABLE kept(v TEXT NOT NULL)');
  await h(page, 'exec', 'INSERT INTO kept(v) VALUES (?)', ['survives']);
  await h(page, 'close');
  await page.reload();
  await page.waitForFunction(() => window.harnessReady === true);
  await h(page, 'open', 'c2');
  expect((await h(page, 'query', 'SELECT v FROM kept')).rows).toEqual([['survives']]);
  await h(page, 'close');
  await h(page, 'deleteDb', 'c2');
});

test('C4 one pick per transaction is fast', async ({ page }) => {
  await h(page, 'deleteDb', 'c4');
  await h(page, 'open', 'c4');
  const r = await h(page, 'writeLatency', 50);
  note('C4 write latency ms', r);
  expect(r.p50).toBeLessThan(50);
  await h(page, 'close');
  await h(page, 'deleteDb', 'c4');
});

test('C5 + C8 bulk load, aggregate, smaltdf and typed arrays', async ({ page }) => {
  test.setTimeout(300_000);
  await h(page, 'deleteDb', 'c5');
  await h(page, 'open', 'c5');
  const csv = await h(page, 'bulk', 2_000_000, 'csv');
  note('C5 csv import, 2M rows', csv);
  expect(csv.rows).toBe(2_000_000);
  const values = await h(page, 'bulk', 200_000, 'values');
  note('C5 multi-row INSERT, 200k rows', values);
  expect(values.rows).toBe(200_000);
  const df = await h(page, 'dfGroup');
  note('C8 smaltdf', df);
  expect(df.columns).toEqual(['slot', 'mean']);
  expect(df.columnarTypes.mean).toBe('Float64Array');
  await h(page, 'close');
  await h(page, 'deleteDb', 'c5');
});

test('C9 imports a user CSV given as a browser File', async ({ page }) => {
  await h(page, 'open', 'c9', { storage: 'memory' });
  const text = 'Player,Team,Pos,Rank\n"Smith, Jr.",KC,RB,1\nDoe,BUF,WR,2\n"O\'Neil ""OJ""",DAL,TE,3\n';
  const r = await h(page, 'importFile', 'rankings.csv', text);
  note('C9 import', r);
  expect(r.rows).toBe(3);
  expect((await h(page, 'query', 'SELECT Player FROM upload ORDER BY Rank')).rows).toEqual([['Smith, Jr.'], ['Doe'], ['O\'Neil "OJ"']]);
  await h(page, 'close');
});

test('C12 cancelling a running query', async ({ page }) => {
  await h(page, 'open', 'c12', { storage: 'memory' });
  const r = await h(page, 'cancel', 100);
  note('C12 cancel', { isolated: isolatedProject(), ...r });
  expect(r.outcome).toBe('SMALT_INTERRUPT');
  if (isolatedProject()) expect(r.nextQueryWaitMs).toBeLessThan(1000);
  await h(page, 'close');
});

test('C13 two tabs share one database', async ({ page, context }) => {
  await h(page, 'deleteDb', 'c13');
  const a = await h(page, 'open', 'c13');
  await h(page, 'exec', 'CREATE TABLE picks(n INTEGER)');
  const tab2 = await context.newPage();
  await ready(tab2);
  const b = await h(tab2, 'open', 'c13');
  expect(a.isLeader).toBe(true);
  expect(b.isLeader).toBe(false);
  await h(tab2, 'exec', 'INSERT INTO picks VALUES (1)');
  expect((await h(page, 'query', 'SELECT count(*) FROM picks')).rows).toEqual([[1]]);
  // The owner closes: the other tab takes over and still has the data.
  await page.close();
  await expect.poll(() => h(tab2, 'query', 'SELECT count(*) FROM picks').then((r) => r.rows), { timeout: 30_000 }).toEqual([[1]]);
  expect(await h(tab2, 'isLeader')).toBe(true);
  await h(tab2, 'close');
  await h(tab2, 'deleteDb', 'c13');
});

test('Sleeper API is callable from the static origin (CORS)', async ({ page }) => {
  const r = await h(page, 'sleeper');
  note('sleeper', { isolated: isolatedProject(), ...r });
  expect(r.ok).toBe(true);
});

test('C17 production bundle size', async () => {
  test.skip(test.info().project.name !== 'chromium-plain', 'measured once');
  const dir = 'dist/harness/assets';
  const files = readdirSync(dir).map((f) => {
    const p = join(dir, f);
    return { file: f, bytes: statSync(p).size, gzip: gzipSync(readFileSync(p)).length };
  });
  const total = files.reduce((s, f) => ({ bytes: s.bytes + f.bytes, gzip: s.gzip + f.gzip }), { bytes: 0, gzip: 0 });
  note('C17 bundle', { total, files });
  expect(total.bytes).toBeGreaterThan(0);
});
