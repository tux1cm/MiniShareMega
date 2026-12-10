// Local acceptance adapter only. Production entrypoint is index.mjs on Neon.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Readable} from 'node:stream';
import {createHandler} from './index.mjs';
import {openDb} from './db.mjs';

const port=Number(process.env.MINISHARE_PORT||8790);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid local port');
const db=await openDb().catch(()=>{
  console.error('Neon backend startup failed. Existing data unchanged; secrets withheld.');
  process.exit(1);
});
const handler=createHandler({getDb:async()=>db,
  origins:[`http://localhost:${port}`,`http://127.0.0.1:${port}`,'http://localhost:8789','http://127.0.0.1:8789'],
  allowSetup:process.env.MINISHARE_ALLOW_SETUP==='true'});
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../web/public');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css',
  '.png':'image/png','.ico':'image/x-icon','.webmanifest':'application/manifest+json'};
const server=createServer({maxHeaderSize:16384},async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(!pathname.startsWith('/v1/')){
      const relative=decodeURIComponent(pathname==='/'?'/index.html':pathname);
      const file=path.resolve(root,'.'+relative);
      if(!file.startsWith(root+path.sep)||relative.split('/').some(part=>part.startsWith('.')))throw new Error();
      const bytes=await readFile(file);
      res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream',
        'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(bytes);return;
    }
    const request=new Request(`http://localhost:${port}${req.url}`,{method:req.method,headers:req.headers,
      ...(['GET','HEAD'].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:'half'})});
    const response=await handler(request);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    if(response.body)Readable.fromWeb(response.body).pipe(res);else res.end();
  }catch{
    if(!res.headersSent)res.writeHead(404,{'content-type':'application/json','cache-control':'no-store'});
    res.end('{"error":"not_found"}');
  }
});
server.on('error',()=>{console.error('Local backend port unavailable.');db.pool.end().finally(()=>process.exit(1));});
server.listen(port,'127.0.0.1',()=>console.log(`MiniShare Neon Functions adapter: http://localhost:${port}; no file proxy.`));
async function shutdown(){server.close();await db.pool.end();process.exit(0);}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
