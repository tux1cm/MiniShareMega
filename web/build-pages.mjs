import {cp,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const directory=path.dirname(fileURLToPath(import.meta.url));
export const publicFiles=[
  'index.html','style.css','app.js','storage.js','cache.js','config.js','protocol.js',
  'mega-tree.js','recovery.js','relink.html','relink.js','probe.css',
  'manifest.webmanifest','sw.js','updates.js','version.json','biometrics.js','theme.js','time.js','limits.js','sharing.js','quick-unlock.js'
];
export function publicBackend(value){
  const url=new URL(value);
  const host=url.hostname.toLowerCase();
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
    host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||
    host==='[::1]'||/^127\./.test(host)||host==='0.0.0.0')
    throw new Error('Use a public HTTPS backend URL without credentials, query or fragment.');
  return url.href.replace(/\/$/,'');
}
export async function buildPages(backend,destination=path.resolve(directory,'../release/web')){
  const base=publicBackend(backend);
  const source=path.join(directory,'public');
  await mkdir(destination,{recursive:true});
  // Never silently publish unrelated/leftover files from a populated directory.
  const allowed=new Set([...publicFiles,'assets','vendor','.nojekyll']);
  for(const entry of await readdir(destination)){
    if(!allowed.has(entry))throw new Error('Unexpected file in Web output. Use an empty build directory.');
  }
  for(const file of publicFiles)await cp(path.join(source,file),path.join(destination,file));
  for(const folder of ['vendor','assets'])await cp(path.join(source,folder),path.join(destination,folder),{recursive:true,force:true});
  await writeFile(path.join(destination,'config.js'),`// Public routing only. No secrets.\nexport const API_BASE = ${JSON.stringify(base)};\n`);
  await writeFile(path.join(destination,'.nojekyll'),'');
  // Pages cannot set response headers. Apply the static site's policy as meta;
  // API CORS and backend response headers remain independent protections.
  const policy="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https:; img-src 'self' blob: data:; media-src blob:; frame-src blob:; object-src 'none'; base-uri 'none'; form-action 'self'";
  for(const file of ['index.html','relink.html']){
    const html=await readFile(path.join(destination,file),'utf8');
    await writeFile(path.join(destination,file),html.replace(/<head>/i,`<head><meta http-equiv="Content-Security-Policy" content="${policy}">`));
  }
  // Verify the deployed module graph, so newly added imports cannot be forgotten.
  for(const file of publicFiles.filter(file=>file.endsWith('.js'))){
    const script=await readFile(path.join(destination,file),'utf8');
    const imports=script.matchAll(/\b(?:import|export)\s+(?:[^;'"]*?\s+from\s*)?['"](\.[^'"]+)['"]/g);
    for(const match of imports)await readFile(path.resolve(destination,path.dirname(file),match[1]));
  }
  return destination;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    const output=await buildPages(process.argv[2]||process.env.MINISHARE_BACKEND_URL);
    console.log(`Static Web bundle: ${output}. Nothing published or pushed.`);
  }catch{
    console.error('Web packaging failed. Check the public HTTPS backend URL, vendor build and output directory.');
    process.exitCode=1;
  }
}
