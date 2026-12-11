package com.minishare.transfer

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import java.security.KeyStore
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

@InvokeArg class BiometricArgs { var backend:String="";var token:String="" }

// Stores only an encrypted, revocable device token. Never stores a password or MEGA key.
class BiometricLogin(private val activity:Activity) {
    private val alias="minishare.biometric.device.v1"
    private val prefs=activity.getSharedPreferences("minishare_biometric",Context.MODE_PRIVATE)
    private val busy=AtomicBoolean(false)
    private fun store():KeyStore=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
    private fun enabled():Boolean=prefs.contains("cipher")&&prefs.contains("iv")&&store().containsAlias(alias)
    private fun supported():Boolean {
        val manager=activity.getSystemService(BiometricManager::class.java)?:return false
        return if(Build.VERSION.SDK_INT>=30)
            manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)==BiometricManager.BIOMETRIC_SUCCESS
        else manager.canAuthenticate()==BiometricManager.BIOMETRIC_SUCCESS
    }
    fun status(invoke:Invoke) {
        try{invoke.resolve(JSObject().put("supported",supported()).put("enabled",enabled()).put("device_id",prefs.getString("device_id","")))}
        catch(_:Exception){invoke.reject("Could not read biometric status")}
    }
    fun forget(invoke:Invoke) {
        if(busy.get()){invoke.reject("Biometric authentication is in progress");return}
        try{store().deleteEntry(alias);if(!prefs.edit().clear().commit())throw Exception();invoke.resolve()}
        catch(_:Exception){invoke.reject("Could not clear biometric login")}
    }
    fun authenticate(invoke:Invoke,save:Boolean) {
        if(!busy.compareAndSet(false,true)){invoke.reject("Biometric authentication is in progress");return}
        val completed=AtomicBoolean(false)
        fun reject(){
            if(completed.compareAndSet(false,true)){
                busy.set(false)
                invoke.reject("Biometric authentication was cancelled or unavailable. Use your MiniShare password.")
            }
        }
        activity.runOnUiThread {
            try {
                if(!supported())throw Exception()
                val args=if(save)invoke.parseArgs(BiometricArgs::class.java)else BiometricArgs()
                val cipher=Cipher.getInstance("AES/GCM/NoPadding")
                if(save) {
                    if(enabled()||!Regex("^[0-9a-fA-F]{64}$").matches(args.token))throw Exception()
                    val uri=java.net.URI(args.backend)
                    if(uri.scheme!="https"||uri.host.isNullOrEmpty()||uri.userInfo!=null||uri.query!=null||uri.fragment!=null)throw Exception()
                    val generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore")
                    val builder=KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256).setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true)
                    if(Build.VERSION.SDK_INT>=30)builder.setUserAuthenticationParameters(0,KeyProperties.AUTH_BIOMETRIC_STRONG)
                    else builder.setUserAuthenticationValidityDurationSeconds(-1)
                    generator.init(builder.build())
                    cipher.init(Cipher.ENCRYPT_MODE,generator.generateKey())
                } else {
                    if(!enabled())throw Exception()
                    val key=store().getKey(alias,null) as SecretKey
                    cipher.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,Base64.decode(prefs.getString("iv",""),Base64.NO_WRAP)))
                }
                val builder=BiometricPrompt.Builder(activity).setTitle(if(save)"Bật sinh trắc học MiniShare" else "Mở khóa MiniShare")
                    .setSubtitle("Xác thực bằng vân tay hoặc khuôn mặt an toàn của thiết bị")
                    .setConfirmationRequired(true)
                    .setNegativeButton("Dùng mật khẩu",activity.mainExecutor){_,_->args.token="";reject()}
                if(Build.VERSION.SDK_INT>=30)builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                builder.build().authenticate(BiometricPrompt.CryptoObject(cipher),CancellationSignal(),activity.mainExecutor,
                    object:BiometricPrompt.AuthenticationCallback(){
                        override fun onAuthenticationError(code:Int,message:CharSequence){args.token="";reject()}
                        override fun onAuthenticationSucceeded(result:BiometricPrompt.AuthenticationResult){
                            if(completed.get())return
                            try {
                                val authenticated=result.cryptoObject?.cipher?:throw Exception()
                                val value=if(save){
                                    val plain=JSONObject().put("backend",args.backend).put("token",args.token).toString().toByteArray(Charsets.UTF_8)
                                    val encrypted=try{authenticated.doFinal(plain)}finally{plain.fill(0)}
                                    val id=MessageDigest.getInstance("SHA-256").digest(args.token.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it.toInt() and 255)}
                                    if(!prefs.edit().putString("cipher",Base64.encodeToString(encrypted,Base64.NO_WRAP))
                                        .putString("iv",Base64.encodeToString(authenticated.iv,Base64.NO_WRAP))
                                        .putString("device_id",id).commit())throw Exception()
                                    JSObject().put("enabled",true)
                                }else{
                                    val plain=authenticated.doFinal(Base64.decode(prefs.getString("cipher",""),Base64.NO_WRAP))
                                    try{
                                        val record=JSONObject(String(plain,Charsets.UTF_8))
                                        JSObject().put("backend",record.getString("backend")).put("token",record.getString("token"))
                                    }finally{plain.fill(0)}
                                }
                                args.token=""
                                if(completed.compareAndSet(false,true)){busy.set(false);invoke.resolve(value)}
                            }catch(_:Exception){args.token="";reject()}
                        }
                    })
            }catch(_:Exception){reject()}
        }
    }
}
