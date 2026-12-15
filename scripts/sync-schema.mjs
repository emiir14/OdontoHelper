import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const migrationsDir = path.join(repoRoot, 'migrations');
const schemaPath = path.join(repoRoot, 'worker', 'schema.ts');

function normalizeCreateStatement(rawSql) {
  let sql = String(rawSql).replace(/\r\n/g, '\n').trim();
  if (/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)/i.test(sql)) {
    sql = sql.replace(/^CREATE\s+TABLE\s+/i, 'CREATE TABLE IF NOT EXISTS ');
  } else if (/^CREATE\s+UNIQUE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS\b)/i.test(sql)) {
    sql = sql.replace(/^CREATE\s+UNIQUE\s+INDEX\s+/i, 'CREATE UNIQUE INDEX IF NOT EXISTS ');
  } else if (/^CREATE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS\b)/i.test(sql)) {
    sql = sql.replace(/^CREATE\s+INDEX\s+/i, 'CREATE INDEX IF NOT EXISTS ');
  }
  return sql;
}

export function buildSchemaSource() {
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const db = new DatabaseSync(':memory:');
  try {
    for (const file of migrationFiles) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      db.exec(sql);
    }

    const rows = db
      .prepare(
        `SELECT type, name, sql FROM sqlite_master
         WHERE sql IS NOT NULL
           AND name NOT LIKE 'sqlite_%'
           AND type IN ('table', 'index')`
      )
      .all();

    const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const tables = rows.filter((row) => row.type === 'table').sort(byName);
    const indexes = rows.filter((row) => row.type === 'index').sort(byName);

    const statements = [...tables, ...indexes].map((row) =>
      normalizeCreateStatement(row.sql)
    );

    const entries = statements
      .map((sql) => {
        const escaped = sql
          .replace(/\\/g, '\\\\')
          .replace(/`/g, '\\`')
          .replace(/\$\{/g, '\\${');
        return `  \`${escaped}\`,`;
      })
      .join('\n');

    return [
      '// AUTO-GENERATED FILE. Do not edit by hand.',
      '// Source: migrations/*.sql — regenerate with `npm run schema:sync` and verify with `npm run schema:check`.',
      'export const INIT_SCHEMA_STATEMENTS: string[] = [',
      entries,
      '];',
      '',
    ].join('\n');
  } finally {
    db.close();
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const checkOnly = process.argv.includes('--check');
  const nextSource = buildSchemaSource();
  const currentSource = fs.existsSync(schemaPath)
    ? fs.readFileSync(schemaPath, 'utf8').replace(/\r\n/g, '\n')
    : '';

  if (checkOnly) {
    if (currentSource !== nextSource) {
      console.error(
        'worker/schema.ts está desactualizado respecto de migrations/*.sql. Ejecutá `npm run schema:sync`.'
      );
      process.exit(1);
    }
    console.log('worker/schema.ts está sincronizado con migrations/*.sql.');
  } else {
    fs.writeFileSync(schemaPath, nextSource, 'utf8');
    console.log('worker/schema.ts regenerado desde migrations/*.sql.');
  }
}
