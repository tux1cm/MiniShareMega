package com.minishare.transfer

import android.app.Activity
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.WebView
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONArray
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.Executors

@InvokeArg class ShareReadArgs { var id:String="";var offset:Long=0;var length:Int=0 }
@InvokeArg class ShareBeginArgs { var name:String="file";var mime:String="application/octet-stream";var size:Long=0 }

// URI grants belong to the receiving Activity. Never turn an arbitrary supplied
// URI into a WebView URL, filesystem path, or broad storage permission.
class FileSharing(private val activity:Activity) {
    private val maxBytes=5L*1024*1024*1024
    private val worker=Executors.newSingleThreadExecutor()
    private val pending=ArrayDeque<Uri>()
    private val warnings=ArrayDeque<String>()
    private val sources=HashMap<String,Source>()
    private val outgoing=HashMap<String,Outgoing>()
    @Volatile private var generation=0L
    private var webView:WebView?=null
    private val root get()=File(activity.cacheDir,"shares")
    private data class Source(val uri:Uri,val name:String,val size:Long,val mime:String,
        var stream:InputStream?=null,var position:Long=0)
    private data class Outgoing(val file:File,val stream:OutputStream,val mime:String,val size:Long,var written:Long=0)
    private fun safeName(value:String)=value.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"),"_")
        .trim().take(180).ifEmpty{"file"}.let {if(it=="."||it=="..")"file" else it}
    private fun notifyReady(){webView?.post{webView?.evaluateJavascript("window.dispatchEvent(new Event('minishare-share'))",null)}}
    fun load(view:WebView){webView=view;worker.execute{cleanup()};receive(activity.intent)}
    fun receive(intent:Intent) {
        if(intent.action!=Intent.ACTION_SEND&&intent.action!=Intent.ACTION_SEND_MULTIPLE)return
        // Consume only streams, never EXTRA_TEXT URLs. Clear the Activity intent
        // after capture so a WebView reload cannot enqueue the original twice.
        val offered=try {
            val uris=if(intent.action==Intent.ACTION_SEND_MULTIPLE)
                IntentCompat.getParcelableArrayListExtra(intent,Intent.EXTRA_STREAM,Uri::class.java).orEmpty()
            else listOfNotNull(IntentCompat.getParcelableExtra(intent,Intent.EXTRA_STREAM,Uri::class.java))
            (uris+List(minOf(intent.clipData?.itemCount?:0,97)){intent.clipData!!.getItemAt(it).uri})
                .filterNotNull().distinct().take(97)
        }catch(_:Exception){emptyList()}
        synchronized(pending){
            for(uri in offered){
                if(pending.size>=96){
                    if(warnings.size<8)warnings.addLast("Chỉ nhận tối đa 96 tệp trong hàng chờ chia sẻ.")
                    break
                }
                val authority=uri.authority?.substringAfterLast('@')?.lowercase()
                if(uri.scheme=="content"&&!authority.isNullOrEmpty()&&
                    authority!=activity.packageName&&!authority.startsWith(activity.packageName+".")&&
                    !pending.contains(uri))pending.addLast(uri)
            }
        }
        intent.action=Intent.ACTION_MAIN
        try{intent.removeExtra(Intent.EXTRA_STREAM);intent.clipData=null}catch(_:Exception){}
        notifyReady()
    }
    private fun work(invoke:Invoke,action:()->Unit){
        worker.execute {try{action()}catch(_:Exception){invoke.reject("Android share operation failed; source may be unavailable")}}
    }
    fun take(invoke:Invoke)=work(invoke){
        val files=JSONArray();val errors=JSONArray()
        val uris=synchronized(pending){
            warnings.forEach{errors.put(it)};warnings.clear()
            pending.toList().also{pending.clear()}
        }
        for(uri in uris){
            try{
                if(sources.size>=96)throw Exception()
                var name="shared-file";var size=-1L
                activity.contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE),null,null,null)?.use {c->
                    if(c.moveToFirst()){
                        val n=c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        val s=c.getColumnIndex(OpenableColumns.SIZE)
                        if(n>=0&&!c.isNull(n))name=safeName(c.getString(n))
                        if(s>=0&&!c.isNull(s))size=c.getLong(s)
                    }
                }
                if(size<0)activity.contentResolver.openAssetFileDescriptor(uri,"r")?.use{size=it.length}
                if(size<=0||size>maxBytes){
                    errors.put(if(size>maxBytes)"Tệp vượt giới hạn 5 GB: $name"
                        else "Không đọc được kích thước tệp: $name. Hãy lưu tệp vào máy rồi chia sẻ lại.")
                    continue
                }
                val mime=activity.contentResolver.getType(uri)?:"application/octet-stream"
                val id=UUID.randomUUID().toString()
                sources[id]=Source(uri,name,size,mime)
                files.put(JSObject().put("id",id).put("name",name).put("size",size).put("mime",mime))
            }catch(_:Exception){errors.put("Không đọc được tệp chia sẻ. Hãy lưu tệp vào máy rồi thử lại.")}
        }
        invoke.resolve(JSObject().put("files",files).put("errors",errors))
    }
    fun read(invoke:Invoke)=work(invoke){
        val args=invoke.parseArgs(ShareReadArgs::class.java)
        val source=sources[args.id]?:throw Exception()
        if(args.offset<0||args.length<0||args.length>1048576||args.offset>source.size-args.length)throw Exception()
        if(source.stream==null||args.offset<source.position){
            source.stream?.close();source.stream=activity.contentResolver.openInputStream(source.uri)?:throw Exception()
            source.position=0
        }
        val stream=source.stream!!
        // Keep one stream for sequential reads, reopening once between hashing
        // and uploading. This also supports content-provider pipes without seek.
        val buffer=ByteArray(65536)
        while(source.position<args.offset){
            val count=stream.read(buffer,0,minOf(buffer.size.toLong(),args.offset-source.position).toInt())
            if(count<=0)throw Exception()
            source.position+=count
        }
        val bytes=ByteArray(args.length);var read=0
        while(read<bytes.size){
            val count=stream.read(bytes,read,bytes.size-read)
            if(count<=0)throw Exception()
            read+=count;source.position+=count
        }
        invoke.resolve(JSObject().put("data",Base64.encodeToString(bytes,Base64.NO_WRAP)))
    }
    fun forget(invoke:Invoke)=work(invoke){
        val id=invoke.parseArgs(IdArgs::class.java).id
        sources.remove(id)?.stream?.close();invoke.resolve()
    }
    fun clear(invoke:Invoke)=work(invoke){
        generation++
        sources.values.forEach{try{it.stream?.close()}catch(_:Exception){}}
        sources.clear()
        outgoing.values.forEach{try{it.stream.close()}catch(_:Exception){};it.file.delete();it.file.parentFile?.delete()}
        outgoing.clear();invoke.resolve()
    }
    private fun cleanup(){
        val cutoff=System.currentTimeMillis()-24*60*60*1000L
        root.listFiles()?.filter{it.isDirectory&&it.lastModified()<cutoff&&outgoing.values.none{o->o.file.parentFile==it}}?.forEach{dir->
            // Only UUID directories created here; never traverse arbitrary paths.
            if(Regex("^[0-9a-f-]{36}$").matches(dir.name)){
                dir.listFiles()?.forEach{file->
                    try{activity.revokeUriPermission(FileProvider.getUriForFile(activity,activity.packageName+".shares",file),Intent.FLAG_GRANT_READ_URI_PERMISSION)}catch(_:Exception){}
                    if(file.isFile)file.delete()
                };dir.delete()
            }
        }
    }
    fun begin(invoke:Invoke)=work(invoke){
        val args=invoke.parseArgs(ShareBeginArgs::class.java)
        if(args.size<=0||args.size>maxBytes||outgoing.isNotEmpty())throw Exception()
        root.mkdirs();cleanup()
        if(root.usableSpace<args.size+16*1024*1024)throw Exception()
        val id=UUID.randomUUID().toString();val dir=File(root,id)
        if(!dir.mkdir())throw Exception()
        val file=File(dir,safeName(args.name))
        try{
            outgoing[id]=Outgoing(file,file.outputStream(),args.mime,args.size)
            invoke.resolve(JSObject().put("id",id))
        }catch(e:Exception){file.delete();dir.delete();throw e}
    }
    fun write(invoke:Invoke)=work(invoke){
        val args=invoke.parseArgs(ChunkArgs::class.java)
        val target=outgoing[args.id]?:throw Exception()
        if(args.data.length>350000)throw Exception()
        val bytes=Base64.decode(args.data,Base64.NO_WRAP)
        if(bytes.size>262144||target.written+bytes.size>target.size)throw Exception()
        target.stream.write(bytes);target.written+=bytes.size;invoke.resolve()
    }
    fun abort(invoke:Invoke)=work(invoke){
        val id=invoke.parseArgs(IdArgs::class.java).id
        outgoing.remove(id)?.let{try{it.stream.close()}finally{it.file.delete();it.file.parentFile?.delete()}}
        invoke.resolve()
    }
    // Called only by the client sink's close(), after whole-file SHA-256 passes.
    fun finish(invoke:Invoke)=work(invoke){
        val id=invoke.parseArgs(IdArgs::class.java).id
        val target=outgoing[id]?:throw Exception()
        if(target.written!=target.size)throw Exception()
        target.stream.flush();target.stream.close()
        val uri=FileProvider.getUriForFile(activity,activity.packageName+".shares",target.file)
        val original=generation
        activity.runOnUiThread {
            try{
                if(original!=generation)throw Exception()
                val send=Intent(Intent.ACTION_SEND).setType(target.mime)
                    .putExtra(Intent.EXTRA_STREAM,uri).apply{clipData=ClipData.newRawUri("file",uri)}
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                val chooser=Intent.createChooser(send,"Chia sẻ tệp")
                    .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS,arrayOf(ComponentName(activity,activity.javaClass)))
                activity.startActivity(chooser)
                worker.execute{outgoing.remove(id)}
                invoke.resolve()
            }catch(_:Exception){invoke.reject("Could not open Android share chooser")}
        }
    }
}
