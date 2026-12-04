// Run a PostgreSQL client with the project's connection settings without exposing its password in argv.
import { spawnSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
const [database, tool, ...args] = process.argv.slice(2);
if (!['pedagoclick','pedagoclick_test'].includes(database) ||
    !['psql','pg_dump'].includes(tool)) throw Error('Invalid database or client');
const url = new URL(process.env.DATABASE_URL);
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432',
  PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
  PGDATABASE: database, PGCONNECT_TIMEOUT: '5' };
const result = spawnSync(tool, [...(tool === 'psql' ? ['-X','-v','ON_ERROR_STOP=1'] : []), ...args], {env, stdio:'inherit'});
process.exit(result.status ?? 1);
