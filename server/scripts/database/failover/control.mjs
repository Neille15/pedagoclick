import { execFile, spawn } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = await fs.realpath(process.argv[2]);
const config = JSON.parse(await fs.readFile(path.join(root, 'settings.json'), 'utf8'));
const nodes = ['a', 'b'];
const stateFile = path.join(root, 'state.json');
const adminSocket = path.join(root, 'haproxy.sock');
const { postgresBin, haproxy, pgUser, database, gatewayPort, systemIdentifier } = config;
const environment = { ...process.env, PGCONNECT_TIMEOUT: '2', PGSSLMODE: 'disable' };
let state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
let routed;
let shuttingDown = false;
let background;
let archivedTerm;
let failures = 0;
let lastReplay;
let lastStandbyHealth;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(/^[a-zA-Z0-9_]+$/.test(pgUser) && /^[a-zA-Z0-9_]+$/.test(database), 'Invalid local PostgreSQL identity');
assert(/^[0-9]+$/.test(systemIdentifier), 'Invalid PostgreSQL system identifier');
assert(root.length < 90 && /^[a-zA-Z0-9_./-]+$/.test(root), 'Use a short runtime path without spaces');
assert(nodes.includes(state.active) && ['serving','fencing','promoting'].includes(state.phase), 'Invalid failover state');
const ports = [gatewayPort, ...nodes.map(id => config.ports[id])];
assert(ports.every(p => Number.isInteger(p) && p>=1024 && p<=65535) && new Set(ports).size===3, 'Invalid local ports');

const nodePath = (id, name) => path.join(root, id, name);
const peer = id => id === 'a' ? 'b' : 'a';
const pg = (name, args, timeout = 10_000) =>
  exec(path.join(postgresBin, name), args, { timeout, env: environment });

async function persist(next) {
  const file = await fs.open(stateFile + '.new', 'w', 0o600);
  try {
    await file.writeFile(JSON.stringify(next) + '\n');
    await file.sync();
  } finally {
    await file.close();
  }
  await fs.rename(stateFile + '.new', stateFile);
  const dir = await fs.open(root, 'r');
  try { await dir.sync(); } finally { await dir.close(); }
  state = next;
}

function admin(command) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(adminSocket);
    let output = '';
    socket.setEncoding('utf8');
    socket.setTimeout(2000, () => socket.destroy(new Error('HAProxy admin socket timeout')));
    socket.once('error', reject);
    socket.on('data', data => { output += data; });
    socket.once('end', () => {
      if (output.trim()) reject(new Error(`HAProxy rejected ${command}`));
      else resolve();
    });
    socket.once('connect', () => socket.write(command + '\n'));
  });
}

async function route(id) {
  if (routed === id) return;
  const children = nodes.filter(node => node !== id);
  for (const node of children) {
    await admin(`disable server postgres/${node}`);
    await admin(`shutdown sessions server postgres/${node}`);
  }
  if (id) await admin(`enable server postgres/${id}`);
  routed = id;
}

function psql(port, socket, sql) {
  return pg('psql', ['-XAtw', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', String(port),
    '-U', pgUser, '-d', database, '-c', sql], 2500);
}

async function probe(id) {
  try {
    const { stdout } = await psql(config.ports[id], nodePath(id, 'socket'),
      "SELECT system_identifier, pg_is_in_recovery(), coalesce(pg_last_wal_replay_lsn()::text,''), EXISTS (SELECT FROM pg_stat_wal_receiver WHERE status='streaming') FROM pg_control_system()");
    const [identifier, recovery, replay, streamed] = stdout.trim().split('|');
    assert(identifier === systemIdentifier && ['t','f'].includes(recovery), 'Unexpected PostgreSQL identity');
    return { readOnly: recovery === 't', replay, streaming: streamed === 't' };
  } catch {
    return null;
  }
}

async function ownedData(id) {
  const data = nodePath(id, 'data');
  const stat = await fs.stat(data);
  assert(await fs.realpath(data) === data && stat.uid === process.getuid(), `Unsafe data directory for ${id}`);
  return data;
}

async function stopped(id) {
  const data = await ownedData(id);
  try { await pg('pg_ctl', ['status', '-D', data]); }
  catch (error) {
    if (error.code === 3) return true;
    throw error;
  }
  return false;
}

async function fence(id) {
  if (await stopped(id)) return;
  const data = await ownedData(id);
  try { await pg('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '4'], 5500); }
  catch {
    if (!(await stopped(id))) await pg('pg_ctl', ['stop', '-D', data, '-m', 'immediate', '-w', '-t', '4'], 5500);
  }
  assert(await stopped(id), 'Unable to fence old primary');
}

async function start(id, standby) {
  assert(await stopped(id), 'PostgreSQL already running');
  const data = await ownedData(id);
  let signal = false;
  try { await fs.access(path.join(data, 'standby.signal'), constants.F_OK); signal = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  assert(signal === standby, `Refusing to start ${id} in an unexpected role`);
  await pg('pg_ctl', ['start', '-D', data, '-l', nodePath(id, 'postgres.log'),
    '-o', `-c config_file=${nodePath(id, 'postgresql.conf')}`, '-w', '-t', '12'], 14_000);
}

async function transition() {
  await route(null);
  if (state.phase === 'fencing') {
    await fence(state.active);
    await persist({ ...state, phase: 'promoting' });
  }
  const old = state.active;
  const target = peer(old);
  assert(await stopped(old), 'The old primary is running');
  // A controller restart may happen after Postgres promoted but before state was saved.
  let actual = await probe(target);
  assert(actual, 'Standby is unavailable for promotion');
  if (actual.readOnly) {
    await pg('pg_ctl', ['promote', '-D', await ownedData(target), '-w', '-t', '8'], 10_000);
    actual = await probe(target);
  }
  assert(actual && !actual.readOnly, 'New primary did not leave recovery');
  await psql(config.ports[target], nodePath(target, 'socket'),
    'BEGIN; CREATE TEMP TABLE pc_write_check(marker integer); INSERT INTO pc_write_check VALUES (1); ROLLBACK;');
  await persist({ active: target, phase: 'serving', needsRejoin: true, needsBackup: true, term: (state.term ?? 0) + 1 });
  await route(target);
  failures = 0;
  console.log(`Promoted ${target}. Previous standby replay position: ${lastReplay || 'unknown'}`);
}

async function baseBackup(source, destination) {
  const host = nodePath(source, 'socket');
  await pg('pg_basebackup', ['-w', '-h', host, '-p', String(config.ports[source]), '-U', pgUser,
    '-D', destination, '-X', 'stream', '-c', 'fast'], 180_000);
  await pg('pg_verifybackup', [destination], 180_000);
}

async function rejoin(source, target) {
  // A restart between the two renames leaves a protected retired directory.
  try { await fs.access(nodePath(target, 'data')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const retired = (await fs.readdir(nodePath(target, ''))).filter(n => /^retired-[0-9]+$/.test(n)).sort().at(-1);
    assert(retired, 'The fenced node has no recoverable data directory');
    await fs.rename(nodePath(target, retired), nodePath(target, 'data'));
  }
  await fence(target);
  const staging = await fs.mkdtemp(nodePath(target, 'rejoin-'));
  let candidate = path.join(staging, 'rewind');
  const old = await ownedData(target);
  try {
    await exec('cp', ['-a', old, candidate], { timeout: 180_000 });
    await pg('pg_rewind', ['--target-pgdata', candidate, '--config-file', nodePath(target, 'postgresql.conf'), '--source-server',
      `host=${nodePath(source,'socket')} port=${config.ports[source]} user=${pgUser} dbname=${database} connect_timeout=2`], 180_000);
  } catch {
    candidate = path.join(staging, 'base');
    await baseBackup(source, candidate);
  }
  assert(state.phase === 'serving' && state.active === source && (await probe(source))?.readOnly === false,
    'Active server changed during rebuild');
  const conn = `host=${nodePath(source,'socket')} port=${config.ports[source]} user=${pgUser} application_name=pedagoclick_${target} connect_timeout=2`;
  await fs.writeFile(path.join(candidate, 'postgresql.auto.conf'), `primary_conninfo = '${conn}'\n`, { mode: 0o600 });
  await fs.writeFile(path.join(candidate, 'standby.signal'), '', { mode: 0o600 });
  // Preserve the fenced directory for incident review. The renamed directory is never started.
  const retired = nodePath(target, `retired-${Date.now()}`);
  await fs.rename(old, retired);
  try { await fs.rename(candidate, old); }
  catch (error) { await fs.rename(retired, old); throw error; }
  await start(target, true);
  assert((await probe(target))?.readOnly, 'Rejoined database did not start read-only');
  const until = Date.now()+20_000;
  while (Date.now()<until) {
    const { stdout } = await psql(config.ports[target],nodePath(target,'socket'),
      "SELECT count(*) FROM pg_stat_wal_receiver WHERE status='streaming'");
    if (stdout.trim()==='1') return;
    await delay(500);
  }
  throw new Error('Rejoined database did not start streaming');
}

async function maintain(source) {
  const term = state.term;
  if (state.needsRejoin) {
    await rejoin(source, peer(source));
    await persist({ ...state, needsRejoin: false });
    console.log(`Original server rejoined as standby: ${peer(source)}`);
  }
  if (state.needsBackup) {
    const base = path.join(root,'backups',new Date().toISOString().replace(/[:.]/g,'')+'-failover');
    await baseBackup(source, base+'.incoming');
    await fs.rename(base+'.incoming',base);
    archivedTerm = term;
    console.log(`Verified post-promotion backup: ${path.basename(base)}`);
  }
}

await fs.mkdir(path.join(root,'backups'),{ recursive:true,mode:0o700 });
await fs.mkdir(path.join(root,'gateway'),{ recursive:true,mode:0o700 });
const conf = path.join(root,'haproxy.cfg');
await fs.writeFile(conf,`global
  nbthread 1
  maxconn 256
  log stdout format raw local0
  stats socket ${adminSocket} mode 600 level admin
defaults
  mode tcp
  log global
  option tcplog
  timeout connect 2s
  timeout client 1h
  timeout server 1h
frontend database
  bind 127.0.0.1:${gatewayPort}
  bind ${root}/gateway/.s.PGSQL.${gatewayPort} mode 600
  default_backend postgres
backend postgres
  server a 127.0.0.1:${config.ports.a} disabled
  server b 127.0.0.1:${config.ports.b} disabled
`,{mode:0o600});
await exec(haproxy,['-c','-f',conf]);
const gateway = spawn(haproxy,['-db','-f',conf],{stdio:['ignore','inherit','inherit']});
gateway.on('error',error=>{ console.error(error.message); shuttingDown=true; });
gateway.once('exit',()=>{ shuttingDown=true; });
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{shuttingDown=true;});
try {
  for (let i=0;i<30;i++) {
    try { await route(null); break; }
    catch (error) { if (i===29) throw error; await delay(100); }
  }
  // On reboot recover the recorded primary. A stale node is started only by rejoin.
  if (state.phase==='serving' && await stopped(state.active)) {
    try { await start(state.active,false); }
    catch (error) { console.error('Recorded primary could not start:',error.message); }
  }
  while (!shuttingDown) {
    try {
      if (state.phase!=='serving') await transition();
      else {
        const active = state.active;
        if (archivedTerm !== undefined) {
          if (archivedTerm===state.term && state.needsBackup) await persist({ ...state, needsBackup:false });
          archivedTerm=undefined;
        }
        const current = await probe(active);
        const target = peer(active);
        let standby = await probe(target);
        if (current && !current.readOnly) {
          failures = 0;
          // Fence an unexpected writable peer before routing, even after service restart.
          if (standby && !standby.readOnly) {
            await route(null);
            await fence(target);
            await persist({ ...state, needsRejoin:true });
            standby=null;
          }
          await route(active);
          if (standby?.readOnly) lastReplay=standby.replay;
          const standbyHealthy = Boolean(standby?.readOnly && standby.streaming);
          if (lastStandbyHealth !== standbyHealthy) {
            console.log(standbyHealthy ? `Standby ${target} streaming at ${lastReplay}` : `Replication degraded: standby ${target} is not streaming`);
            lastStandbyHealth = standbyHealthy;
          }
          if (state.needsRejoin || state.needsBackup) {
            background ??= maintain(active).catch(error=>console.error('Recovery maintenance:',error.message)).finally(()=>{ background=null; });
          } else if (!standby && !background) {
            background = (async () => {
              if (await stopped(target) && state.phase === 'serving' && state.active === active) await start(target,true);
            })().catch(error=>console.error('Standby restart:',error.message)).finally(()=>{ background=null; });
          }
        } else if (++failures>=3) {
          await route(null);
          if (standby?.readOnly && !state.needsRejoin) {
            await persist({ ...state, phase:'fencing' });
            await transition();
          }
        }
      }
    } catch (error) {
      console.error('Failover:',error.message);
      await route(null).catch(()=>{});
    }
    await delay(2000);
  }
} finally {
  await route(null).catch(()=>{});
  gateway.kill('SIGTERM');
  if (background) await background;
}
