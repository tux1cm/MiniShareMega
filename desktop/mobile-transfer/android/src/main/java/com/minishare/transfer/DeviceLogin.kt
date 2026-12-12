package com.minishare.transfer

import android.app.Activity
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

// Explicit opt-in convenience mode. No password is stored; this revocable token
// is encrypted by a non-exportable Android Keystore key without biometric gating.
class DeviceLogin(private val activity:Activity) {
    private val alias="minishare.auto.device.v1"
    private val prefs=activity.getSharedPreferences("minishare_auto_device",Context.MODE_PRIVATE)
    private fun store()=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
    private fun enabled()=prefs.contains("cipher")&&prefs.contains("iv")&&store().containsAlias(alias)
    fun status(invoke:Invoke){
        try{invoke.resolve(JSObject().put("enabled",enabled()))}
        catch(_:Exception){invoke.reject("Could not read automatic login status")}
    }
    fun save(invoke:Invoke){
        try{
            val args=invoke.parseArgs(BiometricArgs::class.java)
            if(!Regex("^[0-9a-fA-F]{64}$").matches(args.token))throw Exception()
            val uri=java.net.URI(args.backend)
            if(uri.scheme!="https"||uri.host.isNullOrEmpty()||uri.userInfo!=null||uri.query!=null||uri.fragment!=null)throw Exception()
            val keys=store()
            val key=if(keys.containsAlias(alias))keys.getKey(alias,null) as SecretKey else {
                val generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore")
                generator.init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).setUserAuthenticationRequired(false).build())
                generator.generateKey()
            }
            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE,key)
            val plain=JSONObject().put("backend",args.backend).put("token",args.token).toString().toByteArray(Charsets.UTF_8)
            val encrypted=try{cipher.doFinal(plain)}finally{plain.fill(0);args.token=""}
            if(!prefs.edit().putString("cipher",Base64.encodeToString(encrypted,Base64.NO_WRAP))
                .putString("iv",Base64.encodeToString(cipher.iv,Base64.NO_WRAP)).commit())throw Exception()
            invoke.resolve()
        }catch(_:Exception){invoke.reject("Could not store automatic login")}
    }
    fun load(invoke:Invoke){
        try{
            if(!enabled()){invoke.resolve(JSObject().put("enabled",false));return}
            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE,store().getKey(alias,null) as SecretKey,
                GCMParameterSpec(128,Base64.decode(prefs.getString("iv",""),Base64.NO_WRAP)))
            val plain=cipher.doFinal(Base64.decode(prefs.getString("cipher",""),Base64.NO_WRAP))
            try{
                val value=JSONObject(String(plain,Charsets.UTF_8))
                invoke.resolve(JSObject().put("enabled",true).put("backend",value.getString("backend")).put("token",value.getString("token")))
            }finally{plain.fill(0)}
        }catch(_:Exception){invoke.reject("Automatic login unavailable; use password")}
    }
    fun forget(invoke:Invoke){
        try{store().deleteEntry(alias);if(!prefs.edit().clear().commit())throw Exception();invoke.resolve()}
        catch(_:Exception){invoke.reject("Could not clear automatic login")}
    }
}
