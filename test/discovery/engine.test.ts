// D0 capability tests that run in Node with smaltdb's in-process engine (DESIGN.md §4.2). Browser-only behaviour is in
// harness.browser.ts. Timings print to the console; docs/smaltworks-capabilities.md records them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Database, MemoryVfs, SmaltError, registerLanguage } from 'smaltdb/engine';
import '@smaltworks/smaltql/register';
import { parse } from '@smaltworks/smaltql';
import { col, dfLanguage, frame, table } from '@smaltworks/smaltdf';
import io from '@smaltdb/io';
import { exportJSON, importCSV, importJSON } from '@smaltdb/io/client';

beforeAll(() => registerLanguage(dfLanguage));

// Measurements for the report, merged into test-results/discovery-node.json.
const record = (key: string, value: unknown): void => {
  const file = 'test-results/discovery-node.json';
  mkdirSync('test-results', { recursive: true });
  const all = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
  all[key] = value;
  writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
};

const fresh = () => Database.openMemory({ plugins: [io] });
const codeOf = (f: () => unknown): string => {
  try {
    f();
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe('C0 the pinned packages work together', () => {
  it('runs SQL, smaltdf and @smaltdb/io on one engine', async () => {
    const db = fresh();
    db.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b TEXT)');
    db.run('INSERT INTO t(b) VALUES (?)', ['x']);
    expect(db.query('SELECT a, b FROM t').rows).toEqual([[1, 'x']]);
    expect((await table('t').collect(db)).rows).toEqual([[1, 'x']]);
  });
});

describe('C4 transactions', () => {
  it('rolls back every statement of a failed transaction', () => {
    const db = fresh();
    db.exec('CREATE TABLE picks(draft_id TEXT NOT NULL, pick_no INTEGER NOT NULL, player_id TEXT NOT NULL, PRIMARY KEY(draft_id, pick_no))');
    db.exec('BEGIN');
    db.run('INSERT INTO picks VALUES (?, ?, ?)', ['d1', 1, 'p1']);
    expect(codeOf(() => db.run('INSERT INTO picks VALUES (?, ?, ?)', ['d1', 1, 'p2']))).toBe('SMALT_CONSTRAINT_PRIMARYKEY');
    db.exec('ROLLBACK');
    expect(db.query('SELECT count(*) FROM picks').rows).toEqual([[0]]);
  });

  it('keeps work before a savepoint when rolling back to it', () => {
    const db = fresh();
    db.exec('CREATE TABLE t(a INTEGER)');
    db.exec('BEGIN; INSERT INTO t VALUES (1); SAVEPOINT s; INSERT INTO t VALUES (2); ROLLBACK TO s; COMMIT');
    expect(db.query('SELECT a FROM t').rows).toEqual([[1]]);
  });
});

describe('C5 bulk insert and aggregation (Node baseline)', () => {
  it('loads 2M simulator rows and groups them', () => {
    const db = fresh();
    db.exec('CREATE TABLE sim_rows(run INTEGER NOT NULL, sim INTEGER NOT NULL, slot INTEGER NOT NULL, pts REAL NOT NULL)');
    const n = 2_000_000;
    const t0 = performance.now();
    const ins = db.prepare('INSERT INTO sim_rows VALUES (?, ?, ?, ?)');
    db.exec('BEGIN');
    for (let i = 0; i < n; i++) ins.run([1, (i / 12) | 0, (i % 12) + 1, 1200 + (i % 997) * 0.37]);
    db.exec('COMMIT');
    const loadMs = performance.now() - t0;
    const t1 = performance.now();
    const { rows } = db.query(
      'SELECT slot, avg(pts), percentile_cont(pts, 0.1), percentile_cont(pts, 0.5), percentile_cont(pts, 0.9) FROM sim_rows GROUP BY slot ORDER BY slot',
    );
    const aggMs = performance.now() - t1;
    record('C5', { rows: n, insertMs: Math.round(loadMs), groupByPercentilesMs: Math.round(aggMs) });
    expect(rows).toHaveLength(12);
  }, 300_000);
});

describe('C6 SQL features', () => {
  const db = fresh();
  db.exec('CREATE TABLE r(player TEXT, pos TEXT, pts REAL)');
  db.exec("INSERT INTO r VALUES ('a','RB',300), ('b','RB',250), ('c','RB',250), ('d','WR',280), ('e','WR',200)");

  it('CTEs, including recursive ones', () => {
    expect(db.query('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 5) SELECT sum(x) FROM c').rows).toEqual([[15]]);
  });

  it('window functions: ROW_NUMBER, RANK, LAG, LEAD, running sums', () => {
    const { rows } = db.query(`
      SELECT player,
        row_number() OVER w AS rn, rank() OVER w AS rk,
        lag(pts) OVER w AS prev, lead(pts) OVER w AS next,
        sum(pts) OVER (PARTITION BY pos ORDER BY pts DESC, player ROWS UNBOUNDED PRECEDING) AS running
      FROM r WHERE pos = 'RB' WINDOW w AS (PARTITION BY pos ORDER BY pts DESC) ORDER BY rn`);
    expect(rows).toEqual([
      ['a', 1, 1, null, 250, 300],
      ['b', 2, 2, 300, 250, 550],
      ['c', 3, 2, 250, null, 800],
    ]);
  });

  it('percentiles and median', () => {
    expect(db.query("SELECT median(pts), percentile_cont(pts, 0.9) FROM r WHERE pos = 'RB'").rows).toEqual([[250, 290]]);
  });

  it('no JSON functions: JSON is stored as TEXT and parsed in TypeScript', () => {
    expect(codeOf(() => db.query("SELECT json_extract('{\"a\":1}', '$.a')"))).toBe('SMALT_ERROR');
    db.exec('CREATE TABLE leagues(id TEXT PRIMARY KEY, scoring TEXT NOT NULL)');
    db.run('INSERT INTO leagues VALUES (?, ?)', ['l1', JSON.stringify({ rec: 1, pass_td: 4 })]);
    const [[text]] = db.query('SELECT scoring FROM leagues').rows as [[string]];
    expect(JSON.parse(text)).toEqual({ rec: 1, pass_td: 4 });
  });

  it('STRICT typing rejects lossy values', () => {
    db.exec('CREATE TABLE s(n INTEGER)');
    expect(codeOf(() => db.run('INSERT INTO s VALUES (?)', ['abc']))).toBe('SMALT_CONSTRAINT_DATATYPE');
  });
});

describe('C7 views and materialized views', () => {
  it('a view follows its table; a materialized view changes on REFRESH', () => {
    const db = fresh();
    db.exec('CREATE TABLE t(a INTEGER)');
    db.exec('CREATE VIEW v AS SELECT count(*) AS n FROM t');
    db.exec('CREATE MATERIALIZED VIEW mv AS SELECT count(*) AS n FROM t');
    db.exec('INSERT INTO t VALUES (1), (2)');
    expect(db.query('SELECT n FROM v').rows).toEqual([[2]]);
    expect(db.query('SELECT n FROM mv').rows).toEqual([[0]]);
    db.exec('REFRESH MATERIALIZED VIEW mv');
    expect(db.query('SELECT n FROM mv').rows).toEqual([[2]]);
  });
});

describe('C8 smaltdf', () => {
  it('filter, withColumns, groupBy/agg, join, window rank, collect', async () => {
    const db = fresh();
    const players = frame({ id: ['a', 'b', 'c', 'd'], pos: ['RB', 'RB', 'WR', 'WR'], pts: [300, 250, 280, 200] });
    const adp = frame({ id: ['a', 'b', 'c', 'd'], adp: [3, 20, 8, 40] });
    const r = await players
      .join(adp, { on: 'id' })
      .filter(col('pts').gt(210))
      .withColumns(col('pts').sub(col('adp')).alias('score'), col('pts').rank({ descending: true }).over('pos').alias('pos_rank'))
      .sort('id')
      .collect(db);
    expect(r.columns).toEqual(['id', 'pos', 'pts', 'adp', 'score', 'pos_rank']);
    expect(r.rows.map((x) => [x[0], x[5]])).toEqual([['a', 1], ['b', 2], ['c', 1]]);
    const g = await players.groupBy('pos').agg(col('pts').mean().alias('mean')).sort('pos').collect(db);
    expect(g.rows).toEqual([['RB', 275], ['WR', 240]]);
  });

  it('a frame becomes a plan that the client can run in columnar mode (typed arrays)', async () => {
    const db = fresh();
    db.exec('CREATE TABLE s(slot INTEGER, pts REAL); INSERT INTO s VALUES (1, 10.5), (1, 11.5), (2, 9.0)');
    const plan = await table('s').groupBy('slot').agg(col('pts').mean().alias('mean')).sort('slot').plan(db);
    expect((plan as { kind?: string }).kind).toBe('query');
    expect(db.queryPlan(plan).rows).toEqual([[1, 11], [2, 9]]);
  });
});

describe('C11 read-only queries for the console', () => {
  // The client has no read-only connection and doesn't report a statement's readonly flag (smaltdb#178), so the
  // console parses with smaltql and accepts exactly one SELECT (WITH … SELECT and VALUES parse as select).
  const isReadOnly = (sql: string): boolean => {
    try {
      const stmts = parse(sql);
      return stmts.length === 1 && (stmts[0]!.stmt as { kind: string }).kind === 'select';
    } catch {
      return false;
    }
  };
  it.each([
    ['SELECT 1', true],
    ['WITH a AS (SELECT 1) SELECT * FROM a', true],
    ['VALUES (1)', true],
    ['DELETE FROM t', false],
    ['WITH a AS (SELECT 1) DELETE FROM t', false],
    ['INSERT INTO t SELECT 1', false],
    ['SELECT 1; DROP TABLE t', false],
    ['PRAGMA integrity_check', false],
    ['CREATE TABLE x(a)', false],
  ])('%s → %s', (sql, ok) => expect(isReadOnly(sql)).toBe(ok));

  it('the in-process engine reports readonly itself', () => {
    const db = fresh();
    db.exec('CREATE TABLE t(a)');
    expect(db.prepare('SELECT * FROM t').readonly).toBe(true);
    expect(db.prepare('DELETE FROM t').readonly).toBe(false);
  });
});

describe('C12 interrupting a running statement (in-process)', () => {
  // The engine calls the check "every few hundred page reads": reads from storage, so a file-backed database with a
  // small cache is interruptible, and an in-memory one is not. The app cancels through the client in the browser
  // instead (harness.browser.ts); this records how the in-process engine behaves for tools and tests.
  const interruptAfter = (db: Database, ms: number): { calls: () => number } => {
    let calls = 0;
    let deadline = performance.now() + ms;
    db.setInterruptCheck(() => {
      calls++;
      if (performance.now() > deadline) {
        deadline = Infinity;
        throw new SmaltError('SMALT_INTERRUPT', 'interrupted');
      }
    });
    return { calls: () => calls };
  };

  it('stops a scan of a file-backed database', async () => {
    const vfs = new MemoryVfs();
    const load = await Database.open(vfs, 'big.db');
    load.exec('CREATE TABLE big(a INTEGER, pad TEXT)');
    const ins = load.prepare('INSERT INTO big VALUES (?, ?)');
    load.exec('BEGIN');
    for (let i = 0; i < 100_000; i++) ins.run([i, 'x'.repeat(40)]);
    load.exec('COMMIT');
    load.close();
    const db = await Database.open(vfs, 'big.db', { cacheSizeBytes: 64 * 1024 });
    const check = interruptAfter(db, 20);
    const t0 = performance.now();
    const code = codeOf(() => {
      for (let k = 0; k < 200; k++) db.query('SELECT count(*), avg(length(pad)) FROM big WHERE a % 3 = ?', [k % 3]);
    });
    record('C12-file', { code, ms: Math.round(performance.now() - t0), checks: check.calls() });
    expect(code).toBe('SMALT_INTERRUPT');
  }, 120_000);

  it.fails('stops a CPU-bound query of an in-memory database (the check is never called)', () => {
    const db = fresh();
    const check = interruptAfter(db, 50);
    const code = codeOf(() => db.query('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 5000000) SELECT sum(x) FROM c'));
    record('C12-memory', { code, checks: check.calls() });
    expect(code).toBe('SMALT_INTERRUPT');
  });
});

describe('C14 schema introspection', () => {
  it('information_schema lists a view’s columns (computed columns typed ANY)', () => {
    const db = fresh();
    db.exec('CREATE TABLE t(a INTEGER, b REAL); CREATE VIEW v_values AS SELECT a, b * 2 AS b2 FROM t');
    const { rows } = db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'v_values' ORDER BY ordinal_position");
    expect(rows).toEqual([['a', 'INTEGER'], ['b2', 'ANY']]);
  });
});

describe('C15 backup: export and restore tables', () => {
  it('round-trips a table through JSON', async () => {
    const a = fresh();
    a.exec("CREATE TABLE picks(pick_no INTEGER PRIMARY KEY, player_id TEXT, note TEXT); INSERT INTO picks VALUES (1, 'p1', NULL), (2, 'p2', 'it''s \"quoted\"')");
    const json = await exportJSON(a, 'SELECT * FROM picks ORDER BY pick_no');
    const b = fresh();
    b.exec('CREATE TABLE picks(pick_no INTEGER PRIMARY KEY, player_id TEXT, note TEXT)');
    await importJSON(b, 'picks', json);
    expect(b.query('SELECT * FROM picks ORDER BY pick_no').rows).toEqual(a.query('SELECT * FROM picks ORDER BY pick_no').rows);
  });

  it('imports CSV text with header mapping', async () => {
    const db = fresh();
    db.exec('CREATE TABLE r(name TEXT, rank REAL)');
    await importCSV(db, 'r', 'name,rank\n"Smith, Jr.",1\nDoe,2.5\n');
    expect(db.query('SELECT name, rank FROM r').rows).toEqual([['Smith, Jr.', 1], ['Doe', 2.5]]);
  });
});

describe('C16 errors and damaged databases', () => {
  it('constraint and syntax errors carry codes', () => {
    const db = fresh();
    db.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b TEXT NOT NULL)');
    expect(codeOf(() => db.run('INSERT INTO t(a) VALUES (1)'))).toBe('SMALT_CONSTRAINT_NOTNULL');
    expect(codeOf(() => db.exec('SELEC 1'))).toBe('SMALT_SYNTAX');
  });

  it('a damaged page fails with SMALT_CORRUPT; a foreign file with SMALT_NOTADB', async () => {
    const vfs = new MemoryVfs();
    const d = await Database.open(vfs, 'x.db');
    d.exec('CREATE TABLE z(a); INSERT INTO z VALUES (1)');
    d.close();
    const f = await vfs.open('x.db');
    const buf = new Uint8Array(f.size());
    f.read(buf, 0);
    buf.fill(0xab, 8192 + 100, 8192 + 200);
    f.write(buf, 0);
    f.close();
    await expect(Database.open(vfs, 'x.db')).rejects.toMatchObject({ code: 'SMALT_CORRUPT' });

    const g = await vfs.open('y.db');
    g.write(new TextEncoder().encode('not a database '.repeat(1000)), 0);
    g.close();
    await expect(Database.open(vfs, 'y.db')).rejects.toMatchObject({ code: 'SMALT_NOTADB' });
  });
});
