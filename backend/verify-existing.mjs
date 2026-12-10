// Read-only compatibility gate. No grants, names, message bodies or connection
// parameters leave this process. The existing database is never initialized.
import {openDb} from './db.mjs';
let db;
try{
  db=await openDb();
  const vault=await db.vault();
  const files=await db.files();
  const messages=await db.messages(Number.MAX_SAFE_INTEGER,1);
  console.log(JSON.stringify({connected:true,configured:Boolean(vault),decrypted_files:files.length,
    recent_message_read:messages.messages.length,format:'Rust-v1-compatible',schema_changed:false}));
}catch{
  console.error('Existing Neon compatibility check failed. No data changed; secrets withheld.');
  process.exitCode=1;
}finally{await db?.pool.end();}
