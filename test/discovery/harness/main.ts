// The D0 harness page: a small API over the smaltworks client that the Playwright tests (*.browser.ts) call with
// page.evaluate, so each capability is proven in a real browser, under the GitHub Pages subpath, with and without
// cross-origin isolation.
// open() from smaltdb's client, not smaltql's: smaltql's open() references its own default worker, which Vite then
// builds and ships (about 0.9 MB) even though the app always passes its own worker (docs/smaltworks-capabilities.md, C17).
import { open, type Database } from 'smaltdb';
import { importCSV, exportJSON } from '@smaltdb/io/client';
import { col, table } from '@smaltworks/smaltdf';

const startWorker = (): Worker => new Worker(new URL('./db-worker.ts', import.meta.url), { type: 'module', name: 'smaltdb' });

let db: Database | null = null;
const need = (): Database => {
  if (!db) throw new Error('harness: open() first');
  return db;
};
const errCode = (e: unknown): string => (e as { code?: string })?.code ?? String(e);
const pct = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? NaN;
};

const harness = {
  caps: async () => ({
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    hardwareConcurrency: navigator.hardwareConcurrency,
    opfs: typeof navigator.storage?.getDirectory === 'function',
    persisted: (await navigator.storage?.persisted?.()) ?? null,
    baseUrl: import.meta.env.BASE_URL,
    userAgent: navigator.userAgent,
  }),

  async open(name: string, options: { storage?: 'opfs' | 'memory'; multiTab?: boolean } = {}) {
    db = await open(name, { worker: startWorker, ...options });
    return { isLeader: db.isLeader };
  },
  async close() {
    await db?.close();
    db = null;
  },
  async deleteDb(name: string) {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('smaltdb', { create: true });
    for await (const key of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (key === `${name}.db` || key.startsWith(`${name}.db-`)) await dir.removeEntry(key).catch(() => undefined);
    }
  },
  isLeader: () => need().isLeader,
  stats: () => ({ ...need().stats }),

  async exec(sql: string, params?: unknown[]) {
    const r = await need().exec(sql, params as never);
    return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) };
  },
  async query(sql: string, params?: unknown[]) {
    const rows = await need().query(sql, params as never, { rowMode: 'array' });
    return { columns: rows.columns, rows: rows.map((r) => [...r].map((v) => (typeof v === 'bigint' ? Number(v) : v))) };
  },
  async tryExec(sql: string) {
    try {
      await need().exec(sql);
      return 'ok';
    } catch (e) {
      return errCode(e);
    }
  },

  /** C4: one pick per transaction, the draft room's write pattern. */
  async writeLatency(n: number) {
    const d = need();
    await d.exec('CREATE TABLE IF NOT EXISTS picks(draft_id TEXT NOT NULL, pick_no INTEGER NOT NULL, player_id TEXT NOT NULL, PRIMARY KEY(draft_id, pick_no))');
    await d.exec('DELETE FROM picks');
    const times: number[] = [];
    for (let i = 1; i <= n; i++) {
      const t0 = performance.now();
      await d.transaction(async (tx) => {
        await tx.exec('INSERT INTO picks(draft_id, pick_no, player_id) VALUES (?, ?, ?)', ['d1', i, `p${i}`]);
        await tx.exec('UPDATE picks SET player_id = player_id WHERE draft_id = ? AND pick_no = ?', ['d1', i]);
      });
      times.push(performance.now() - t0);
    }
    return { n, p50: pct(times, 50), p95: pct(times, 95), max: Math.max(...times) };
  },

  /** C5: bulk-load simulator-shaped rows, then aggregate them. */
  async bulk(rows: number, method: 'csv' | 'values') {
    const d = need();
    await d.exec('DROP TABLE IF EXISTS sim_rows');
    await d.exec('CREATE TABLE sim_rows(run INTEGER NOT NULL, sim INTEGER NOT NULL, slot INTEGER NOT NULL, pts REAL NOT NULL)');
    const t0 = performance.now();
    if (method === 'csv') {
      const parts: string[] = ['run,sim,slot,pts\n'];
      for (let i = 0; i < rows; i++) parts.push(`1,${(i / 12) | 0},${(i % 12) + 1},${(1200 + (i % 997) * 0.37).toFixed(2)}\n`);
      await importCSV(d, 'sim_rows', new Blob(parts));
    } else {
      const per = 250;
      const stmt = `INSERT INTO sim_rows(run, sim, slot, pts) VALUES ${Array(per).fill('(?, ?, ?, ?)').join(', ')}`;
      await d.transaction(async (tx) => {
        for (let i = 0; i < rows; i += per) {
          const params: number[] = [];
          for (let j = i; j < i + per; j++) params.push(1, (j / 12) | 0, (j % 12) + 1, 1200 + (j % 997) * 0.37);
          await tx.exec(stmt, params);
        }
      });
    }
    const loadMs = performance.now() - t0;
    const t1 = performance.now();
    const agg = await d.query(
      'SELECT slot, avg(pts) AS mean, percentile_cont(pts, 0.1) AS p10, percentile_cont(pts, 0.5) AS p50, percentile_cont(pts, 0.9) AS p90 FROM sim_rows GROUP BY slot ORDER BY slot',
      undefined,
      { rowMode: 'array' },
    );
    const aggMs = performance.now() - t1;
    const [count] = await d.query<{ n: number }>('SELECT count(*) AS n FROM sim_rows');
    return { rows: count?.n, loadMs, aggMs, groups: agg.length };
  },

  /** C9: import a user's file as a browser File. */
  async importFile(name: string, text: string) {
    const d = need();
    await d.exec('DROP TABLE IF EXISTS upload');
    const r = await importCSV(d, 'upload', new File([text], name, { type: 'text/csv' }), { create: true });
    const cols = await d.query('SELECT column_name, data_type FROM information_schema.columns WHERE table_name = ? ORDER BY ordinal_position', ['upload']);
    return { rows: r.rows, columns: cols };
  },

  /** C12: abort a long statement and see how fast it stops. */
  async cancel(afterMs: number) {
    const d = need();
    const ac = new AbortController();
    const t0 = performance.now();
    const run = d
      .query('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 30000000) SELECT sum(x) FROM c', undefined, { signal: ac.signal })
      .then(() => 'completed', (e) => errCode(e));
    setTimeout(() => ac.abort(), afterMs);
    const outcome = await run;
    const settledMs = performance.now() - t0;
    // A statement that was only abandoned (not interrupted) keeps the worker busy: time the next query.
    const t1 = performance.now();
    await d.query('SELECT 1');
    return { outcome, settledMs, nextQueryWaitMs: performance.now() - t1 };
  },

  /** C8 in the browser: smaltdf over the client. */
  async dfGroup() {
    const d = need();
    const frame = table('sim_rows').groupBy('slot').agg(col('pts').mean().alias('mean')).sort('slot');
    const r = await frame.collect(d as never);
    // Typed arrays: the same frame as a plan, through the client's columnar row mode.
    const plan = await frame.plan(d as never);
    const cols = await d.queryPlan(plan as never, undefined, { rowMode: 'columnar' });
    return {
      columns: r.columns,
      types: r.types,
      first: r.rows[0],
      columnarTypes: Object.fromEntries(Object.entries(cols.data).map(([k, v]) => [k, v.constructor.name])),
    };
  },

  /** C15: export one table as JSON (the backup format). */
  async exportTable(name: string) {
    return exportJSON(need(), `SELECT * FROM "${name.replaceAll('"', '""')}"`);
  },

  /** Extra: can a static origin call Sleeper's public API (CORS), with and without COEP? */
  async sleeper() {
    try {
      const r = await fetch('https://api.sleeper.app/v1/state/nfl');
      const body = (await r.json()) as Record<string, unknown>;
      return { ok: r.ok, status: r.status, keys: Object.keys(body).slice(0, 5) };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },
};

declare global {
  interface Window {
    harness: typeof harness;
    harnessReady: boolean;
  }
}
window.harness = harness;
window.harnessReady = true;

// Manual check on a deployed copy: write, reload the page, read.
const out = document.getElementById('out')!;
const show = (v: unknown) => (out.textContent = JSON.stringify(v, null, 2));
document.getElementById('persist-write')!.addEventListener('click', async () => {
  if (!db) await harness.open('manual');
  await harness.exec('CREATE TABLE IF NOT EXISTS visits(at TEXT NOT NULL)');
  await harness.exec('INSERT INTO visits(at) VALUES (?)', [new Date().toISOString()]);
  show(await harness.query('SELECT count(*) AS n, max(at) AS latest FROM visits'));
});
document.getElementById('persist-read')!.addEventListener('click', async () => {
  if (!db) await harness.open('manual');
  await harness.exec('CREATE TABLE IF NOT EXISTS visits(at TEXT NOT NULL)');
  show(await harness.query('SELECT count(*) AS n, max(at) AS latest FROM visits'));
});
harness.caps().then(show, (e) => show(String(e)));
