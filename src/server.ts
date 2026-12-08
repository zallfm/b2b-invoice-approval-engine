import { buildApp } from './app.js';
import { pool } from './infrastructure/persistence/pg-pool.js';

const port = Number(process.env.PORT ?? 3000);
const host = '0.0.0.0';

const app = await buildApp();

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port, host });
console.log(`Invoice reconciliation server listening on http://${host}:${port}`);
