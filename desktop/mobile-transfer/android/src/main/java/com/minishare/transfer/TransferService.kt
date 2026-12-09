package com.minishare.transfer

import android.app.*
import android.content.Intent
import android.os.IBinder

class TransferService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager=getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("minishare_transfers","MiniShare truyền file",NotificationManager.IMPORTANCE_LOW))
        val launch=packageManager.getLaunchIntentForPackage(packageName)
        val open=if(launch!=null) PendingIntent.getActivity(this,0,launch,PendingIntent.FLAG_IMMUTABLE) else null
        val notification=Notification.Builder(this,"minishare_transfers")
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("MiniShare đang truyền file")
            .setContentText("Mở MiniShare để xem tiến trình hoặc hủy")
            .setContentIntent(open).setOngoing(true).build()
        startForeground(4417,notification)
        return START_NOT_STICKY
    }
}
