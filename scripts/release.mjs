// Local release publisher. Signing key stays DPAPI-protected outside the repository.
import {generateKeyPairSync,createPrivateKey,sign,verify,createPublicKey,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,readdir,rm,copyFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const repo='tux1cm/MiniShareMega',names=['MiniShareMega.exe','MiniShareMega.apk'];
const keyPath=path.join(process.env.APPDATA||'', 'MiniShareMega-release','update-key.dpapi');
function protect(text,decrypt=false){
  const command=decrypt
    ? '$v=[Console]::In.ReadToEnd();$s=ConvertTo-SecureString $v;$p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s);try{[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p)}'
    : '$v=[Console]::In.ReadToEnd();[Console]::Write((ConvertFrom-SecureString (ConvertTo-SecureString $v -AsPlainText -Force)))';
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{input:text,encoding:'utf8'});
  if(result.status!==0)throw new Error('Local signing-key protection failed');
  return result.stdout.trim();
}
export function retention(releases){
  return releases.filter(r=>!r.draft&&!r.prerelease&&/^v\d+\.\d+\.\d+$/.test(r.tag_name))
    .sort((a,b)=>compare(b.tag_name.slice(1),a.tag_name.slice(1))).slice(3);
}
function compare(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;}
async function key(){
  return createPrivateKey(protect(await readFile(keyPath,'utf8'),true));
}
export async function init(){
  try{await readFile(keyPath);console.log('Existing local release key preserved.');return;}catch(e){if(e.code!=='ENOENT')throw e;}
  const pair=generateKeyPairSync('ed25519');
  const pem=pair.privateKey.export({type:'pkcs8',format:'pem'}).toString();
  await mkdir(path.dirname(keyPath),{recursive:true});
  await writeFile(keyPath,protect(pem),{flag:'wx'});
  const pub=pair.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex');
  await writeFile(path.join(root,'desktop','update-public-key.txt'),pub+'\n',{flag:'wx'});
  console.log('Created DPAPI-protected local release key and public verification key.');
}
export async function manifest(version,date,folder){
  if(!/^\d+\.\d+\.\d+$/.test(version)||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('Invalid release version/date');
  const assets={};
  for(const [index,name] of names.entries()){
    const bytes=await readFile(path.join(folder,name));
    assets[index===0?'windows-x86_64':'android-aarch64']={
      url:`https://github.com/${repo}/releases/download/v${version}/${name}`,
      size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')
    };
  }
  const payload=Buffer.from(JSON.stringify({version,released_at:date,assets}));
  const privateKey=await key();
  const signature=sign(null,payload,privateKey);
  const pinned=Buffer.from((await readFile(path.join(root,'desktop','update-public-key.txt'),'utf8')).trim(),'hex');
  const publicKey=createPublicKey(privateKey).export({type:'spki',format:'der'}).subarray(-32);
  if(!pinned.equals(publicKey))throw new Error('Release signing key does not match bundled public key');
  if(!verify(null,payload,createPublicKey(privateKey),signature))throw new Error('Signature self-check failed');
  const output=path.join(folder,'update.json');
  await writeFile(output,JSON.stringify({payload:payload.toString('base64'),signature:signature.toString('base64')})+'\n');
  return output;
}
function credential(){
  const result=spawnSync('git',['credential','fill'],{input:'protocol=https\nhost=github.com\n\n',encoding:'utf8',env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
  const token=result.stdout?.match(/^password=(.+)$/m)?.[1]?.trim();
  if(result.status!==0||!token)throw new Error('GitHub credential not available');
  return token;
}
export async function publish(version,date,folder){
  await manifest(version,date,folder);
  const token=credential();
  const request=async(route,{method='GET',body,upload=false}={})=>{
    const response=await fetch(upload?route:`https://api.github.com/repos/${repo}${route}`,{
      method,headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json',
        'X-GitHub-Api-Version':'2022-11-28','Content-Type':upload?'application/octet-stream':'application/json'},
      body:upload?body:body===undefined?undefined:JSON.stringify(body)});
    if(!response.ok)throw new Error(`GitHub request failed (${response.status}); no credentials logged`);
    return response.status===204?null:response.json();
  };
  const releases=await request('/releases?per_page=100');
  if(releases.some(r=>r.tag_name===`v${version}`))throw new Error('Release already exists; never overwrite published versions');
  const release=await request('/releases',{method:'POST',body:{tag_name:`v${version}`,target_commitish:'main',
    name:`MyShare ${version} · ${date}`,body:`Version: ${version}\nRelease date: ${date}\nWindows x64 portable + Android 10+ ARM64.\nSigned update manifest. Android requires system installation confirmation.\nFormerly MiniShare. Legacy package/asset identifiers are preserved for in-place upgrades.`,draft:true}});
  for(const name of [...names,'update.json']){
    const bytes=await readFile(path.join(folder,name));
    const asset=await request(release.upload_url.replace(/\{.*$/,'')+`?name=${name}`,{method:'POST',upload:true,body:bytes});
    if(asset.size!==bytes.length||asset.state!=='uploaded')throw new Error('Release asset verification failed; draft retained');
    // Verify uploaded contents through the authenticated asset API before publishing.
    const response=await fetch(asset.url,{headers:{Authorization:`Bearer ${token}`,Accept:'application/octet-stream'}});
    if(!response.ok)throw new Error('Uploaded asset could not be verified; draft retained');
    const remote=Buffer.from(await response.arrayBuffer());
    if(createHash('sha256').update(remote).digest('hex')!==createHash('sha256').update(bytes).digest('hex'))
      throw new Error('Uploaded asset hash mismatch; draft retained');
  }
  await request(`/releases/${release.id}`,{method:'PATCH',body:{draft:false,make_latest:'true'}});
  // Only prune this application's recognized releases after a complete, verified publication.
  const current=await request('/releases?per_page=100');
  for(const old of retention(current)){
    if(!names.every(name=>old.assets?.some(a=>a.name===name))||!old.assets?.some(a=>a.name==='update.json'))continue;
    await request(`/releases/${old.id}`,{method:'DELETE'});
    // Delete only the corresponding version tag, not branches or unrelated tags.
    await request(`/git/refs/tags/${old.tag_name}`,{method:'DELETE'});
  }
  console.log(`Published v${version}; latest three recognized releases retained.`);
}
async function archive(version,folder=path.join(root,'release')){
  if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Invalid archive version');
  const dest=path.join(root,'release','versions',version);
  await mkdir(dest,{recursive:true});
  if(path.resolve(folder)!==path.resolve(dest))
    for(const name of names)await copyFile(path.join(folder,name),path.join(dest,name),0);
  // Archive is explicit; cleanup follows publication, not archiving an in-progress build.
  return dest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    const [command,version,date,folder]=process.argv.slice(2);
    if(command==='init')await init();
    else if(command==='archive')console.log(await archive(version));
    else if(command==='publish'){
      await publish(version,date,folder?path.resolve(folder):path.join(root,'release'));
      const base=path.join(root,'release','versions');
      await archive(version,folder?path.resolve(folder):path.join(root,'release'));
      const dirs=(await readdir(base,{withFileTypes:true})).filter(x=>x.isDirectory()&&/^\d+\.\d+\.\d+$/.test(x.name)).sort((a,b)=>compare(b.name,a.name));
      for(const dir of dirs.slice(3))await rm(path.join(base,dir.name),{recursive:true});
    }else throw new Error('Use init, archive VERSION, or publish VERSION YYYY-MM-DD [folder]');
  }catch(e){console.error(e.message);process.exitCode=1;}
}
