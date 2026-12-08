import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export const DEFAULT_DATABASE_URL =
  'postgres://invoice_app:invoice_app_password@localhost:5435/invoice_recon';

export const DEFAULT_MIGRATION_URL =
  'postgres://postgres:postgres_dev_password@localhost:5435/invoice_recon';

export function createPgPool(connectionString?: string): Pool {
  return new Pool({
    connectionString: connectionString ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL
  });
}

export const pool = createPgPool();
export const db = drizzle(pool, { schema });
export type AppDb = NodePgDatabase<typeof schema>;
