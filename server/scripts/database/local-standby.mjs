// One local physical standby. Protect the runtime directory like the primary cluster.
import pg from 'pg';
import {loadEnvFile} from 'node:process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
loadEnvFile(fileURLToPath(new URL('../../.env',import.meta.url)));
process.umask(0o077);
const root=fileURLToPath(new URL('../../../.database-local/live',import.meta.url));
const bin=execFileSync('pg_config',['--bindir'],{encoding:'utf8'}).trim();
const data=path.join(root,'standby'),socket=path.join(root,'socket'), passfile=path.join(root,'replication.pass');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/pedagoclick_test') throw Error('Unexpected primary');
const c=new pg.Client({connectionString:url.href});
await c.connect();
try {
  const dir=name=>fs.mkdirSync(name,{recursive:true,mode:0o700});
  dir(root);dir(socket); dir(path.join(root,'backups'));dir(path.join(root,'wal'));
  const role='pc_local_replica';
  if(!fs.existsSync(passfile)){
    const {rows}=await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role]);
    if(rows.length) throw Error('Existing replication login requires a matching passfile');
    const password=randomBytes(32).toString('hex');
    await c.query('BEGIN');
    try{
      await c.query(`CREATE ROLE pc_local_replica LOGIN REPLICATION PASSWORD '${password}'`);
      fs.writeFileSync(passfile,`127.0.0.1:${url.port||5432}:*:${role}:${password}\n`,{flag:'wx',mode:0o600});
      await c.query('COMMIT');
    }catch(e){await c.query('ROLLBACK');throw e;}
  }
  const env={...process.env,PGHOST:'127.0.0.1',PGPORT:url.port||'5432',PGUSER:role,PGPASSFILE:passfile,PGSSLMODE:'require'};
  const run=(name,args)=>execFileSync(path.join(bin,name),args,{env,stdio:'inherit'});
  if(!fs.existsSync(path.join(data,'PG_VERSION'))){
    const base=path.join(root,'backups','initial');
    if(!fs.existsSync(path.join(base,'backup_manifest'))) run('pg_basebackup',['-w','-D',base,'-X','stream','-c','fast']);
    run('pg_verifybackup',[base]);
    fs.cpSync(base,data,{recursive:true,errorOnExist:true,force:false});
    fs.writeFileSync(path.join(data,'standby.signal'),'');
    // Debian stores the primary's configuration outside PGDATA. Give the standby its own private socket and auth.
    fs.writeFileSync(path.join(data,'pg_hba.conf'),'local all all scram-sha-256\n');
    const setting=v=>"'"+v.replaceAll("'","''")+"'";
    const config={listen_addresses:'',port:55485,unix_socket_directories:socket,hot_standby:'on',archive_mode:'off',
      primary_conninfo:`host=127.0.0.1 port=${env.PGPORT} user=${role} passfile=${passfile} sslmode=require application_name=pc_local_standby`};
    for(const name of ['max_connections','max_worker_processes','max_wal_senders','max_prepared_transactions','max_locks_per_transaction']){
      config[name]=(await c.query('SELECT current_setting($1) value',[name])).rows[0].value;
    }
    fs.writeFileSync(path.join(data,'postgresql.conf'),Object.entries(config).map(([k,v])=>k+'='+setting(String(v))).join('\n')+'\n');
  }
  if(spawnSync(path.join(bin,'pg_ctl'),['-D',data,'status'],{stdio:'ignore'}).status!==0) run('pg_ctl',['-D',data,'-l',path.join(root,'standby.log'),'start']);
  const standby=new pg.Client({host:socket,port:55485,database:'pedagoclick_test',user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)});
  await standby.connect();
  try{
    const result=(await standby.query('SELECT pg_is_in_recovery() AS standby,(SELECT count(*) FROM student_scores) AS test_scores')).rows[0];
    if(!result.standby) throw Error('Local replica is writable');
    console.log(result);
  }finally{await standby.end();}
}finally{await c.end();}
