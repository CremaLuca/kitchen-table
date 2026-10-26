// Dev/smoke helper for machines without Docker: serves an in-process PGlite over the Postgres protocol.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const port = Number(process.env.PGLITE_PORT ?? 5433);
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 20 });
await server.start();
console.log(`PGlite listening on postgres://postgres@127.0.0.1:${port}/postgres`);

process.on('SIGINT', async () => {
  await server.stop();
  await db.close();
  process.exit(0);
});
