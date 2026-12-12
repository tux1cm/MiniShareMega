// Android URI capabilities stay native. JS only sees opaque IDs and bounded chunks.
export function initSharing({call,ready,epoch,confirm,enqueue,notify,onError}){
  let working=false,again=false;
  function source(file){
    return {name:file.name,size:file.size,type:file.mime||'application/octet-stream',shared_id:file.id,
      slice:(start,end)=>({arrayBuffer:async()=>{
        const bytes=new Uint8Array(Math.max(0,Math.min(end,file.size)-start));
        for(let offset=0;offset<bytes.length;offset+=1048576){
          const result=await call('incomingRead',{id:file.id,offset:start+offset,length:Math.min(1048576,bytes.length-offset)});
          const raw=atob(result.data);
          bytes.set(Uint8Array.from(raw,c=>c.charCodeAt(0)),offset);
        }
        return bytes.buffer;
      }})};
  }
  async function forget(id){await call('incomingForget',{id}).catch(()=>{});}
  async function receive(){
    if(working){again=true;return;}
    if(!ready())return;
    working=true;const original=epoch();let files=[];
    try{
      const batch=await call('incomingTake');files=batch.files||[];
      for(const message of batch.errors||[])notify(message,true);
      if(!files.length)return;
      if(original!==epoch()||!ready())return;
      const names=files.slice(0,4).map(f=>f.name).join('\n');
      if(!await confirm(`Nhận ${files.length} tệp từ ứng dụng khác và tải lên MyShare?\n${names}${files.length>4?'\n…':''}`))return;
      if(original!==epoch()||!ready())return;
      const offered=files.map(source);
      // enqueue returns IDs it actually accepted, so rejected/oversized sources
      // can be released without invalidating an active upload.
      const accepted=await enqueue(offered);
      const kept=new Set(accepted||[]);
      const discarded=files.filter(f=>!kept.has(f.id));files=[];
      for(const file of discarded)await forget(file.id);
    }catch(error){onError(error);}
    finally{
      for(const file of files)await forget(file.id);working=false;
      if(again){again=false;receive();}
    }
  }
  async function sink(file){
    const {id}=await call('shareBegin',{name:file.name,mime:file.mime||'application/octet-stream',size:file.size});
    return {
      write:async bytes=>{
        for(let offset=0;offset<bytes.length;offset+=262144){
          let raw='';const chunk=bytes.subarray(offset,offset+262144);
          for(let n=0;n<chunk.length;n+=32768)raw+=String.fromCharCode(...chunk.subarray(n,n+32768));
          await call('shareWrite',{id,data:btoa(raw)});
        }
      },
      close:()=>call('shareFinish',{id}),
      abort:()=>call('shareAbort',{id})
    };
  }
  return {receive,sink,forget,clear:()=>call('shareClear').catch(()=>{})};
}
