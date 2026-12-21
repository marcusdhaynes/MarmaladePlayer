package com.somniel.sur.marmaladeum;
// Foreground media-playback service: keeps the WebView process alive in PiP /
// background while playing and shows the media notification bound to
// MainActivity's MediaSession. Started on play, stopped on pause (bridge
// reportPlayback). No wakelock, no polling.
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.session.MediaSession;
import android.os.Build;
import android.os.IBinder;

public class PlaybackService extends Service {
  static final String CHANNEL = "marmaladeum-playback";
  @Override public IBinder onBind(Intent intent) { return null; }
  @Override public int onStartCommand(Intent intent, int flags, int startId) {
    String title = intent != null ? intent.getStringExtra("title") : null;
    MediaSession.Token token = intent != null
        ? (MediaSession.Token) intent.getParcelableExtra("token") : null;
    PendingIntent open = PendingIntent.getActivity(this, 0,
        new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    PendingIntent toggle = PendingIntent.getBroadcast(this, 1,
        new Intent(MainActivity.ACTION_MEDIA).setPackage(getPackageName()).putExtra("cmd", "toggle"),
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    Notification.Builder b = new Notification.Builder(this, CHANNEL)
        .setContentTitle(title == null || title.isEmpty() ? "Marmaladeum" : title)
        .setContentText("Marmaladeum")
        .setSmallIcon(android.R.drawable.ic_media_play)
        .setContentIntent(open)
        .setOngoing(true)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .addAction(new Notification.Action.Builder(
            android.R.drawable.ic_media_pause, "Pause", toggle).build());
    if (token != null)
      b.setStyle(new Notification.MediaStyle().setMediaSession(token).setShowActionsInCompactView(0));
    if (Build.VERSION.SDK_INT >= 29)
      startForeground(1, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
    else
      startForeground(1, b.build());
    return START_NOT_STICKY;
  }
}
