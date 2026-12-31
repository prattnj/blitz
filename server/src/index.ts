import { createApp } from './app.ts';
import { HOUR } from './cache.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { realHttp } from './http.ts';
import { createMockHttp } from './mock.ts';

const config = loadConfig();
// Mock data gets its own file so it can never leak into production.
const db = openDb(config.dataDir, config.mock ? 'blitz-mock.db' : 'blitz.db');
if (config.mock) db.exec('DELETE FROM cache; DELETE FROM quota;');

const { app, cache } = createApp({ config, db, http: config.mock ? createMockHttp(Date.now) : realHttp });

cache.prune();
setInterval(() => cache.prune(), 6 * HOUR).unref();

await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`Blitz is listening on port ${config.port} with ${config.mock ? 'mock' : 'live'} data.`);
if (!config.mock && !config.apiSportsKey) console.warn('API_SPORTS_KEY is not set, so ESPN will supply all data.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}
