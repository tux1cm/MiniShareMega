import {Crypto,fail,now,randomToken,tokenHash} from './crypto.mjs';
import {fileRecord,newMessage,sameUpload,validName,uuid} from './model.mjs';
const number=value=>{
  const n=Number(value);if(!Number.isSafeInteger(n))fail('invalid_revision',503);return n;
};
export class Db{
  constructor(pool,crypto){this.pool=pool;this.crypto=crypto;}
  async tx(work){
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query('UPDATE ms_mega_clock SET revision=revision WHERE id=1');
      const result=await work(client);
      await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally{client.release();}
  }
  async vault(){
    const {rows}=await this.pool.query('SELECT payload FROM ms_mega_vault WHERE id=1');
    return rows.length?this.crypto.open('vault',rows[0].payload):null;
  }
  async setup(value){
    try{await this.pool.query('INSERT INTO ms_mega_vault(id,payload) VALUES(1,$1)',[this.crypto.seal('vault',value)]);}
    catch(error){if(error.code==='23505')fail('already_configured',409);throw error;}
  }
  async issue(role,label){
    const token=randomToken();
    await this.pool.query('INSERT INTO ms_mega_auth(hash,role,expires,label) VALUES($1,$2,$3,$4)',
      [tokenHash(token),role,role==='device'?0:now()+43200,label]);
    return token;
  }
  async identity(token){
    if(typeof token!=='string'||!/^[0-9a-f]{64}$/i.test(token))return null;
    const hash=tokenHash(token);
    const {rows}=await this.pool.query('SELECT role,expires FROM ms_mega_auth WHERE hash=$1',[hash]);
    const row=rows[0];
    return row&&['web','device'].includes(row.role)&&(number(row.expires)===0||number(row.expires)>now())?{hash,role:row.role}:null;
  }
  async revoke(hash){await this.pool.query('DELETE FROM ms_mega_auth WHERE hash=$1',[hash]);}
  async devices(){
    return (await this.pool.query("SELECT hash AS id,label FROM ms_mega_auth WHERE role='device'")).rows;
  }
  async loginAttempt(){
    // Shared Postgres lock, not a process-local limiter that replicas can bypass.
    return this.tx(async client=>{
      await client.query("DELETE FROM ms_mega_auth WHERE role='login_attempt' AND expires<=$1",[now()]);
      const {rows}=await client.query("SELECT count(*) AS total FROM ms_mega_auth WHERE role='login_attempt'");
      if(number(rows[0].total)>=7)fail('wait_15_minutes',429);
      await client.query('INSERT INTO ms_mega_auth(hash,role,expires,label) VALUES($1,$2,$3,$4)',
        [tokenHash(randomToken()),'login_attempt',now()+900,'Login attempt']);
    });
  }
  async clearAttempts(){await this.pool.query("DELETE FROM ms_mega_auth WHERE role='login_attempt'");}
  async relink(mega){
    return this.tx(async client=>{
      const {rows}=await client.query('SELECT payload FROM ms_mega_vault WHERE id=1');
      if(!rows.length)fail('setup_required',503);
      const vault=this.crypto.open('vault',rows[0].payload);
      if(mega.user!==vault.mega.user||mega.root_handle!==vault.mega.root_handle)fail('binding_mismatch',409);
      vault.mega=mega;
      await client.query('UPDATE ms_mega_vault SET payload=$1 WHERE id=1',[this.crypto.seal('vault',vault)]);
    });
  }
  async event(client,kind,id,data){
    const {rows}=await client.query('UPDATE ms_mega_clock SET revision=revision+1 WHERE id=1 RETURNING revision');
    const revision=number(rows[0].revision);
    await client.query('INSERT INTO ms_mega_changes(revision,kind,id,payload) VALUES($1,$2,$3,$4)',
      [revision,kind,id,this.crypto.seal(`change:${revision}`,data)]);
    return revision;
  }
  decodeFile(row){return row?this.crypto.open(`file:${row.id}`,row.payload):null;}
  async files(client=this.pool){
    const {rows}=await client.query('SELECT id,payload FROM ms_mega_files ORDER BY revision');
    return rows.map(row=>this.decodeFile(row));
  }
  async snapshot(){
    return this.tx(async client=>{
      const {rows}=await client.query('SELECT revision FROM ms_mega_clock WHERE id=1');
      return {cursor:number(rows[0].revision),files:await this.files(client)};
    });
  }
  async changes(after,limit){
    const {rows}=await this.pool.query('SELECT revision,kind,id,payload FROM ms_mega_changes WHERE revision>$1 ORDER BY revision LIMIT $2',[after,limit+1]);
    const changes=rows.slice(0,limit).map(row=>{
      const revision=number(row.revision);
      return {revision,kind:row.kind,id:row.id,data:this.crypto.open(`change:${revision}`,row.payload)};
    });
    return {changes,cursor:changes.at(-1)?.revision??after,has_more:rows.length>limit};
  }
  async messages(before,limit){
    const {rows}=await this.pool.query('SELECT id,payload,revision FROM ms_mega_messages WHERE revision<$1 ORDER BY revision DESC LIMIT $2',[before,limit+1]);
    const list=rows.slice(0,limit);
    return {messages:list.map(row=>this.crypto.open(`message:${row.id}`,row.payload)),
      next_cursor:list.length?number(list.at(-1).revision):before,has_more:rows.length>limit};
  }
  async readyParent(client,id){
    const {rows}=await client.query("SELECT id,payload FROM ms_mega_files WHERE id=$1 AND status='ready'",[id]);
    const parent=this.decodeFile(rows[0]);
    if(!parent?.is_folder)fail('invalid_parent',409);
    return parent;
  }
  async commit(value){
    const file=fileRecord(value),vault=await this.vault();
    if(!vault)fail('setup_required',503);
    if(file.account_id!==vault.mega.user||file.root_handle!==vault.mega.root_handle)fail('binding_mismatch',409);
    return this.tx(async client=>{
      const {rows}=await client.query('SELECT id,payload FROM ms_mega_files WHERE id=$1',[file.id]);
      const old=this.decodeFile(rows[0]);
      if(old){if(!sameUpload(old,file))fail('id_conflict',409);return old;}
      const dead=await client.query('SELECT id FROM ms_mega_tombstones WHERE id=$1 OR node=$2',[file.id,file.node_handle]);
      if(dead.rows.length)fail('deleted_id',409);
      if(file.parent_id)await this.readyParent(client,file.parent_id);
      file.created_at=file.updated_at=now();
      const revision=await this.event(client,'file.upsert',file.id,file);
      try{
        await client.query("INSERT INTO ms_mega_files(id,node,status,parent,payload,revision) VALUES($1,$2,'ready',$3,$4,$5)",
          [file.id,file.node_handle,file.parent_id,this.crypto.seal(`file:${file.id}`,file),revision]);
      }catch(error){if(error.code==='23505')fail('id_conflict',409);throw error;}
      return file;
    });
  }
  async message(value){
    const input=newMessage(value);
    return this.tx(async client=>{
      const {rows}=await client.query('SELECT id,payload FROM ms_mega_messages WHERE id=$1',[input.id]);
      if(rows.length){
        const old=this.crypto.open(`message:${input.id}`,rows[0].payload);
        if(old.text!==input.text||old.file_id!==input.file_id)fail('id_conflict',409);
        return old;
      }
      if((await client.query('SELECT id FROM ms_mega_tombstones WHERE id=$1',[input.id])).rows.length)fail('deleted_id',409);
      if(input.file_id){
        const file=await client.query("SELECT id,payload FROM ms_mega_files WHERE id=$1 AND status='ready'",[input.file_id]);
        if(!file.rows.length)fail('file_not_ready',409);
        if(this.decodeFile(file.rows[0]).is_folder)fail('cannot_attach_folder');
      }
      const message={...input,created_at:now()};
      const revision=await this.event(client,'message.upsert',input.id,message);
      await client.query('INSERT INTO ms_mega_messages(id,file_id,payload,revision) VALUES($1,$2,$3,$4)',
        [input.id,input.file_id,this.crypto.seal(`message:${input.id}`,message),revision]);
      return message;
    });
  }
  async removeMessageTx(client,id){
    const result=await client.query('DELETE FROM ms_mega_messages WHERE id=$1 RETURNING id',[id]);
    if(!result.rows.length)return;
    await client.query("INSERT INTO ms_mega_tombstones(id,node,kind) VALUES($1,NULL,'message') ON CONFLICT(id) DO NOTHING",[id]);
    const {rows}=await client.query("SELECT revision FROM ms_mega_changes WHERE id=$1 AND kind='message.upsert'",[id]);
    for(const row of rows){
      const revision=number(row.revision);
      await client.query("UPDATE ms_mega_changes SET kind='message.delete',payload=$2 WHERE revision=$1",
        [revision,this.crypto.seal(`change:${revision}`,{id})]);
    }
    await this.event(client,'message.delete',id,{id});
  }
  async removeMessage(id){return this.tx(client=>this.removeMessageTx(client,id));}
  async changeFile(id,{name,parent,move=false,remove=false,receipt}={}){
    return this.tx(async client=>{
      const {rows}=await client.query('SELECT id,payload FROM ms_mega_files WHERE id=$1',[id]);
      const file=this.decodeFile(rows[0]);
      if(!file){if(receipt!==undefined)return null;fail('not_found',404);}
      if(receipt!==undefined){
        if(file.status!=='deleting'||file.node_handle!==receipt)fail('state_conflict',409);
        const attached=await client.query('SELECT id FROM ms_mega_messages WHERE file_id=$1',[id]);
        for(const row of attached.rows)await this.removeMessageTx(client,row.id);
        await client.query('DELETE FROM ms_mega_files WHERE id=$1',[id]);
        await client.query("INSERT INTO ms_mega_tombstones(id,node,kind) VALUES($1,$2,'file')",[id,file.node_handle]);
        await this.event(client,'file.delete',id,{id});return null;
      }
      if(remove){
        if((await client.query('SELECT id FROM ms_mega_files WHERE parent=$1 LIMIT 1',[id])).rows.length)fail('folder_not_empty',409);
        file.status='deleting';
      }else{
        if(file.status!=='ready')fail('state_conflict',409);
        if(name!==undefined){if(!validName(name))fail('invalid_name');file.name=name;}
        if(move){
          if(parent!==null&&!uuid(parent))fail('invalid_parent',409);
          let cursor=parent;const seen=new Set();
          while(cursor){
            if(cursor===id||seen.has(cursor))fail('folder_cycle',409);
            seen.add(cursor);cursor=(await this.readyParent(client,cursor)).parent_id;
          }
          file.parent_id=parent;
        }
      }
      file.updated_at=now();
      const revision=await this.event(client,'file.upsert',id,file);
      await client.query('UPDATE ms_mega_files SET status=$2,parent=$3,payload=$4,revision=$5 WHERE id=$1',
        [id,file.status,file.parent_id,this.crypto.seal(`file:${id}`,file),revision]);
      return file;
    });
  }
}
export async function openDb(environment=process.env){
  const raw=environment.MINISHARE_DATABASE_URL||environment.DATABASE_URL;
  let url;
  try{
    url=new URL(raw);
    if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error();
    url.searchParams.set('sslmode','verify-full');
  }catch{fail('database_configuration_required',503);}
  const {Pool}=await import('pg');
  const pool=new Pool({connectionString:url.href,max:3,min:0,idleTimeoutMillis:10000,connectionTimeoutMillis:15000});
  pool.on('error',()=>{}); // Never log pg errors containing connection parameters.
  const db=new Db(pool,new Crypto(environment.MINISHARE_MASTER_KEY));
  await pool.query('SELECT revision FROM ms_mega_clock WHERE id=1');
  await db.vault(); // Wrong key fails closed; never replace/reinitialize the vault.
  return db;
}
