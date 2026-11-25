// Transactional local store on SQLite (node:sqlite, built into Electron's Node runtime).
import { DatabaseSync, type StatementSync } from 'node:sqlite';

const MIGRATIONS: string[] = [
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE projects (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     stack TEXT NOT NULL DEFAULT 'threejs', brief TEXT, art_brief TEXT, instructions TEXT NOT NULL DEFAULT '',
     playable_version_id TEXT, previous_version_id TEXT, thumbnail TEXT, archived INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE design_facts (
     project_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, source TEXT NOT NULL, updated_at INTEGER NOT NULL,
     PRIMARY KEY (project_id, key)
   );
   CREATE TABLE turns (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
     payload TEXT, created_at INTEGER NOT NULL
   );
   CREATE INDEX turns_project ON turns(project_id, seq);
   CREATE TABLE versions (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL, number INTEGER NOT NULL, job_id TEXT, created_at INTEGER NOT NULL,
     dir TEXT NOT NULL, manifest TEXT NOT NULL, smoke TEXT NOT NULL, checkpoint_schema INTEGER NOT NULL,
     levels TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', rationale TEXT NOT NULL DEFAULT '', provider TEXT, model TEXT,
     UNIQUE(project_id, number)
   );
   CREATE TABLE jobs (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE,
     base_version_id TEXT, request TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, instructions_hash TEXT NOT NULL,
     effective_instructions TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL, stage TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     started_at INTEGER, finished_at INTEGER, result_version_id TEXT, error TEXT, attempt INTEGER NOT NULL DEFAULT 1,
     retry_of TEXT, usage TEXT
   );
   CREATE INDEX jobs_project ON jobs(project_id, created_at);
   CREATE TABLE job_events (
     job_id TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, stage TEXT NOT NULL, phrase TEXT NOT NULL,
     preview_ref TEXT, preview_label TEXT, terminal INTEGER NOT NULL DEFAULT 0, speak INTEGER NOT NULL DEFAULT 0, detail TEXT,
     PRIMARY KEY (job_id, seq)
   );
   CREATE TABLE checkpoints (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL, version_id TEXT NOT NULL, level_id TEXT NOT NULL, schema INTEGER NOT NULL,
     data TEXT NOT NULL, created_at INTEGER NOT NULL
   );
   CREATE TABLE snapshots (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL, version_id TEXT NOT NULL, play_instance_id TEXT NOT NULL,
     data TEXT NOT NULL, checkpoint_id TEXT NOT NULL, created_at INTEGER NOT NULL, stale INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE usage (
     id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
     input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, est_usd REAL NOT NULL DEFAULT 0, project_id TEXT
   );
   CREATE TABLE skills (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, file_name TEXT NOT NULL, text TEXT NOT NULL, enabled INTEGER NOT NULL,
     scope TEXT NOT NULL, project_id TEXT, created_at INTEGER NOT NULL
   );
   CREATE TABLE diagnostics (
     id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, level TEXT NOT NULL, area TEXT NOT NULL, message TEXT NOT NULL, job_id TEXT
   );
   CREATE TABLE ui_session (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
];

export class Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL;');
    this.migrate();
  }

  private migrate(): void {
    this.raw.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)');
    const row = this.raw.prepare('SELECT v FROM schema_version').get() as { v: number } | undefined;
    let v = row ? row.v : 0;
    if (!row) this.raw.prepare('INSERT INTO schema_version (v) VALUES (0)').run();
    while (v < MIGRATIONS.length) {
      this.tx(() => {
        this.raw.exec(MIGRATIONS[v]);
        this.raw.prepare('UPDATE schema_version SET v = ?').run(v + 1);
      });
      v++;
    }
  }

  stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) { s = this.raw.prepare(sql); this.cache.set(sql, s); }
    return s;
  }

  get<T>(sql: string, ...args: unknown[]): T | undefined {
    return this.stmt(sql).get(...(args as never[])) as T | undefined;
  }

  all<T>(sql: string, ...args: unknown[]): T[] {
    return this.stmt(sql).all(...(args as never[])) as T[];
  }

  run(sql: string, ...args: unknown[]): { changes: number | bigint } {
    return this.stmt(sql).run(...(args as never[]));
  }

  private depth = 0;
  tx<T>(fn: () => T): T {
    if (this.depth > 0) { this.depth++; try { return fn(); } finally { this.depth--; } }
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth = 0;
    }
  }

  close(): void { this.raw.close(); }
}
