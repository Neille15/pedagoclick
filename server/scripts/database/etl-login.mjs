import pg from 'pg';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {loadEnvFile} from 'node:process';
import {fileURLToPath} from 'node:url';
loadEnvFile(fileURLToPath(new URL('../../.env',import.meta.url)));
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/pedagoclick_test')throw Error('Unexpected cluster');
const passfile=fileURLToPath(new URL('../../../.database-local/live/etl.pass',import.meta.url));
const c=new pg.Client({connectionString:url.href});
await c.connect();
try{
 if(!fs.existsSync(passfile)){
   const pass=randomBytes(32).toString('hex');
   await c.query('BEGIN');
   try{
     await c.query(`CREATE ROLE pc_etl_worker LOGIN PASSWORD '${pass}' IN ROLE pc_etl`);
     fs.writeFileSync(passfile,`127.0.0.1:${url.port||5432}:*:pc_etl_worker:${pass}\n`,{flag:'wx',mode:0o600});
     await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e;}
 }
}finally{await c.end();}
