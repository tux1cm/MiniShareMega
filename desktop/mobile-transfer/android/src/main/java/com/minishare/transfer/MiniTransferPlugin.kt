package com.minishare.transfer

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.WebView
import androidx.core.content.ContextCompat
import app.tauri.JSObject
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.Executors

@InvokeArg class BeginArgs {lateinit var name:String;var mime:String="application/octet-stream"}
@InvokeArg class ChunkArgs {lateinit var id:String;lateinit var data:String}
@InvokeArg class IdArgs {lateinit var id:String}

@TauriPlugin
class MiniTransferPlugin(private val activity:Activity):Plugin(activity) {
    private data class Target(val uri:Uri,val output:OutputStream,val name:String)
    private val executor=Executors.newSingleThreadExecutor()
    private val targets=HashMap<String,Target>()
    private val prefs=activity.getSharedPreferences("minishare_pending_downloads",Context.MODE_PRIVATE)
    private fun service(start:Boolean) {
        val intent=Intent(activity,TransferService::class.java)
        if(start) ContextCompat.startForegroundService(activity,intent) else activity.stopService(intent)
    }
    override fun load(webView:WebView) {
        // Only remove unpublished rows explicitly created/tracked by this app.
        // Never scan or delete global Downloads, other applications, or published files.
        executor.execute {
            for(key in prefs.all.keys) {
                val raw=prefs.getString(key,null)?:continue
                try {
                    val uri=Uri.parse(raw)
                    activity.contentResolver.query(uri,arrayOf(MediaStore.Downloads.IS_PENDING),null,null,null)?.use {
                        if(it.moveToFirst()&&it.getInt(0)==1)activity.contentResolver.delete(uri,null,null)
                    }
                }catch(_:Exception){}
                prefs.edit().remove(key).commit()
            }
        }
    }
    @Command fun start(invoke:Invoke) {
        try{service(true);invoke.resolve()}catch(_:Exception){invoke.reject("Foreground service unavailable")}
    }
    @Command fun stop(invoke:Invoke) {
        try{service(false);invoke.resolve()}catch(_:Exception){invoke.reject("Could not stop transfer notification")}
    }
    @Command fun begin(invoke:Invoke) {
        val args=invoke.parseArgs(BeginArgs::class.java)
        executor.execute {
            try {
                val name=args.name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"),"_").trim().ifEmpty{"download"}
                val values=ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME,name)
                    put(MediaStore.Downloads.MIME_TYPE,args.mime)
                    put(MediaStore.Downloads.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS+"/MiniShare")
                    put(MediaStore.Downloads.IS_PENDING,1)
                }
                val uri=activity.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values)?:throw Exception()
                val id=UUID.randomUUID().toString()
                if(!prefs.edit().putString(id,uri.toString()).commit()) {
                    activity.contentResolver.delete(uri,null,null);throw Exception()
                }
                val output=activity.contentResolver.openOutputStream(uri,"w")?:throw Exception()
                targets[id]=Target(uri,output,name)
                invoke.resolve(JSObject().put("id",id))
            }catch(_:Exception){invoke.reject("Could not create private pending download")}
        }
    }
    @Command fun write(invoke:Invoke) {
        val args=invoke.parseArgs(ChunkArgs::class.java)
        executor.execute {
            try {
                if(args.data.length>350000)throw Exception()
                val bytes=Base64.decode(args.data,Base64.NO_WRAP)
                if(bytes.size>262144)throw Exception()
                val target=targets[args.id]?:throw Exception()
                target.output.write(bytes)
                invoke.resolve()
            }catch(_:Exception){invoke.reject("Could not write download chunk")}
        }
    }
    @Command fun finish(invoke:Invoke) {
        val args=invoke.parseArgs(IdArgs::class.java)
        executor.execute {
            try{
                val target=targets[args.id]?:throw Exception()
                target.output.flush();target.output.close()
                val count=activity.contentResolver.update(target.uri,ContentValues().apply{put(MediaStore.Downloads.IS_PENDING,0)},null,null)
                if(count!=1)throw Exception()
                targets.remove(args.id);prefs.edit().remove(args.id).commit()
                invoke.resolve(JSObject().put("name",target.name))
            }catch(_:Exception){invoke.reject("Could not publish verified download")}
        }
    }
    @Command fun abort(invoke:Invoke) {
        val args=invoke.parseArgs(IdArgs::class.java)
        executor.execute {
            try{
                targets.remove(args.id)?.let {target->try{target.output.close()}finally{activity.contentResolver.delete(target.uri,null,null)}}
                prefs.edit().remove(args.id).commit();invoke.resolve()
            }catch(_:Exception){invoke.reject("Could not remove pending download")}
        }
    }
}
