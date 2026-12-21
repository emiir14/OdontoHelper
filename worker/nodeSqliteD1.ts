import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import type { D1Database, D1ExecResult, D1PreparedStatement, D1Result } from './types.ts';

function toSqliteValues(values: unknown[]): SQLInputValue[] {
  return values.map((v) => {
    if (v === undefined) return null;
    if (v === true) return 1;
    if (v === false) return 0;
    return v as SQLInputValue;
  });
}

class NodeSqlitePreparedStatement implements D1PreparedStatement {
  private readonly db: DatabaseSync;
  public readonly sql: string;
  private readonly boundValues: SQLInputValue[];

  constructor(db: DatabaseSync, sql: string, values: SQLInputValue[] = []) {
    this.db = db;
    this.sql = sql;
    this.boundValues = values;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new NodeSqlitePreparedStatement(this.db, this.sql, toSqliteValues(values));
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = (stmt.get(...this.boundValues) as Record<string, unknown> | undefined) ?? null;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T | undefined) ?? null;
    }
    return row as T;
  }

  allSync<T = Record<string, unknown>>(): D1Result<T> {
    const stmt = this.db.prepare(this.sql);
    const results = (stmt.all(...this.boundValues) as T[]) || [];
    return {
      results,
      success: true,
      meta: { duration: 0, changes: 0, rows_read: results.length, rows_written: 0 },
    };
  }

  runSync<T = Record<string, unknown>>(): D1Result<T> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.boundValues);
    return {
      results: [],
      success: true,
      meta: {
        duration: 0,
        changes: Number(info.changes || 0),
        last_row_id: Number(info.lastInsertRowid || 0),
        rows_read: 0,
        rows_written: Number(info.changes || 0),
      },
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.allSync<T>();
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.runSync<T>();
  }
}

export function createNodeSqliteD1(dbPath?: string): D1Database {
  const resolved = dbPath || path.resolve(process.cwd(), '.data', 'odontohelper.sqlite');
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const sqlite = new DatabaseSync(resolved);
  if (resolved !== ':memory:') {
    sqlite.exec('PRAGMA journal_mode = WAL;');
  }
  sqlite.exec('PRAGMA busy_timeout = 5000;');

  return {
    prepare(query: string): D1PreparedStatement {
      return new NodeSqlitePreparedStatement(sqlite, query);
    },
    async batch<T = Record<string, unknown>>(
      statements: D1PreparedStatement[]
    ): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const stmt of statements) {
          // Se ejecutan de forma síncrona dentro de la transacción para que
          // dos requests concurrentes no puedan intercalar otro BEGIN.
          if (stmt instanceof NodeSqlitePreparedStatement) {
            const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(stmt.sql);
            results.push(isSelect ? stmt.allSync<T>() : stmt.runSync<T>());
          } else {
            results.push(await stmt.run<T>());
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // ignore rollback errors
        }
        throw err;
      }
    },
    async exec(query: string): Promise<D1ExecResult> {
      const start = Date.now();
      sqlite.exec(query);
      return { count: 1, duration: Date.now() - start };
    },
  };
}

let sharedLocalD1: D1Database | null = null;

export function getSharedNodeSqliteD1(): D1Database {
  if (!sharedLocalD1) {
    sharedLocalD1 = createNodeSqliteD1();
  }
  return sharedLocalD1;
}
