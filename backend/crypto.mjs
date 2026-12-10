import {createCipheriv,createDecipheriv,createHash,randomBytes,pbkdf2,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(pbkdf2);
export const now=()=>Math.floor(Date.now()/1000);
export const randomToken=()=>randomBytes(32).toString('hex');
export const tokenHash=value=>createHash('sha256').update(value).digest('hex');
export class SafeError extends Error{
  constructor(code,status=400){super(code);this.code=code;this.status=status;}
}
export function fail(code,status=400){throw new SafeError(code,status);}
export class Crypto{
  #key;
  constructor(encoded){
    const key=Buffer.isBuffer(encoded)?Buffer.from(encoded):Buffer.from(encoded||'','base64');
    if(key.length!==32)fail('master_key_required',503);
    this.#key=key;
  }
  seal(context,value){
    const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.#key,nonce);
    cipher.setAAD(Buffer.from(context));
    const plain=Buffer.from(JSON.stringify(value));
    try{
      const encrypted=Buffer.concat([cipher.update(plain),cipher.final(),cipher.getAuthTag()]);
      return `v1.${nonce.toString('base64')}.${encrypted.toString('base64')}`;
    }finally{plain.fill(0);}
  }
  open(context,value){
    let plain;
    try{
      const [version,iv,ciphertext,...extra]=value.split('.');
      const nonce=Buffer.from(iv,'base64'),data=Buffer.from(ciphertext,'base64');
      if(version!=='v1'||extra.length||nonce.length!==12||data.length<16)throw new Error();
      const decipher=createDecipheriv('aes-256-gcm',this.#key,nonce);
      decipher.setAAD(Buffer.from(context));decipher.setAuthTag(data.subarray(-16));
      plain=Buffer.concat([decipher.update(data.subarray(0,-16)),decipher.final()]);
      return JSON.parse(plain.toString('utf8'));
    }catch{fail('protected_record_unavailable',503);}
    finally{plain?.fill(0);}
  }
}
export async function hashPassword(password){
  if(typeof password!=='string'||[...password].length<6)fail('password_min_6');
  const salt=randomBytes(16),digest=await derive(password,salt,600000,32,'sha256');
  try{return {salt:salt.toString('base64'),digest:digest.toString('base64')};}
  finally{digest.fill(0);}
}
export async function verifyPassword(password,expected){
  if(typeof password!=='string')return false;
  let digest;
  try{
    const salt=Buffer.from(expected.salt,'base64'),stored=Buffer.from(expected.digest,'base64');
    if(salt.length!==16||stored.length!==32)return false;
    digest=await derive(password,salt,600000,32,'sha256');
    return timingSafeEqual(digest,stored);
  }catch{return false;}finally{digest?.fill(0);}
}
