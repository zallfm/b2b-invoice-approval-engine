import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { DEFAULT_MIGRATION_URL } from './pg-pool.js';

export async function runMigrations(connectionString?: string): Promise<void> {
  const url =
    connectionString ??
    process.env.MIGRATION_DATABASE_URL ??
    process.env.DATABASE_URL ??
    DEFAULT_MIGRATION_URL;

  const migrationPool = new Pool({ connectionString: url });
  const client = await migrationPool.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    const drizzleDir = path.resolve(process.cwd(), 'drizzle');
    const entries = await readdir(drizzleDir);
    const sqlFiles = entries.filter((f) => f.endsWith('.sql')).sort();

    for (const file of sqlFiles) {
      const version = file.replace(/\.sql$/, '');
      const applied = await client.query<{ version: string }>(
        'SELECT version FROM _schema_migrations WHERE version = $1',
        [version]
      );
      if (applied.rowCount && applied.rowCount > 0) {
        continue;
      }

      const sql = await readFile(path.join(drizzleDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO _schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
          [version]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    client.release();
    await migrationPool.end();
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  runMigrations()
    .then(() => {
      console.log('Migrations applied successfully.');
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
