package app.marmaladeplayer.mobile;

import android.app.Activity;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;

public final class UpdateFixture extends Activity {
  static final String PACKAGE = "app.marmaladeplayer.mobile.qualification";
  static final String LOG = "MarmaladeUpdateFixture";
  private static final int JOB_ID = 8416;
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    if (!PACKAGE.equals(getPackageName())) throw new SecurityException("Not a qualification build");
    String hash = getIntent().getStringExtra("expected_sha256");
    if (hash == null || !hash.matches("[a-f0-9]{64}")) throw new IllegalArgumentException("Missing trusted fixture digest");
    if (!getSharedPreferences("fixture", MODE_PRIVATE).edit().putString("digest", hash).commit()) throw new IllegalStateException("Cannot save digest");
    JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(this, UpgradeJob.class))
        .setMinimumLatency(15000).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build();
    if (getSystemService(JobScheduler.class).schedule(job) != JobScheduler.RESULT_SUCCESS)
      throw new IllegalStateException("Cannot schedule fixture");
    finishAndRemoveTask();
  }

  public static final class UpgradeJob extends JobService {
    private volatile boolean stopped;
    @Override public boolean onStartJob(JobParameters parameters) {
      stopped = false;
      new Thread(() -> {
        try { upgrade(); } catch (Exception e) { Log.e(LOG, "Fixture update failed", e); }
        finally { if (!stopped) jobFinished(parameters, false); }
      }, "marmalade-update-fixture").start();
      return true;
    }
    @Override public boolean onStopJob(JobParameters parameters) { stopped = true; return false; }

    private static String hex(byte[] bytes) {
      StringBuilder out = new StringBuilder();
      for (byte b : bytes) out.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
      return out.toString();
    }

    private void upgrade() throws Exception {
      if (!PACKAGE.equals(getPackageName()) || !getPackageManager().canRequestPackageInstalls())
        throw new SecurityException("Fixture identity or install source permission unavailable");
      String expected = getSharedPreferences("fixture", MODE_PRIVATE).getString("digest", "");
      File candidate = new File(getCacheDir(), "candidate.apk");
      PackageInstaller installer = getPackageManager().getPackageInstaller();
      int sessionId = -1;
      boolean committed = false;
      try {
        HttpURLConnection conn = (HttpURLConnection)new URL("http://127.0.0.1:8785/2.apk").openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try {
          if (conn.getResponseCode() != 200) throw new SecurityException("Unexpected fixture response");
          try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(candidate)) {
            byte[] buffer = new byte[32768]; long total = 0;
            for (int size; (size = in.read(buffer)) != -1;) {
              if (stopped || (total += size) > 32L * 1024 * 1024) throw new SecurityException("Candidate exceeds fixture limits");
              sha.update(buffer, 0, size);
              out.write(buffer, 0, size);
            }
          }
        } finally { conn.disconnect(); }
        if (!expected.equals(hex(sha.digest()))) throw new SecurityException("Fixture digest mismatch");
        PackageInfo installed = getPackageManager().getPackageInfo(PACKAGE, PackageManager.GET_SIGNING_CERTIFICATES);
        PackageInfo incoming = getPackageManager().getPackageArchiveInfo(candidate.getPath(), PackageManager.GET_SIGNING_CERTIFICATES);
        if (incoming == null || !PACKAGE.equals(incoming.packageName) || installed.getLongVersionCode() != 1
            || incoming.getLongVersionCode() != 2 || incoming.applicationInfo.targetSdkVersion < 35
            || incoming.signingInfo == null || installed.signingInfo == null
            || !Arrays.equals(installed.signingInfo.getApkContentsSigners(), incoming.signingInfo.getApkContentsSigners()))
          throw new SecurityException("Candidate package, version or signer mismatch");
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(PACKAGE);
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE);
        params.setSize(candidate.length());
        sessionId = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
          try (InputStream in = new java.io.FileInputStream(candidate); OutputStream out = session.openWrite("base.apk", 0, candidate.length())) {
            byte[] buffer = new byte[32768];
            for (int size; (size = in.read(buffer)) != -1;) out.write(buffer, 0, size);
            session.fsync(out);
          }
          if (stopped) throw new IllegalStateException("Scheduler stopped the fixture before commit");
          PendingIntent result = PendingIntent.getBroadcast(this, sessionId, new Intent(this, Result.class),
              PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_ONE_SHOT);
          Log.i(LOG, "Committing fixture upgrade 1 -> 2");
          session.commit(result.getIntentSender());
          committed = true;
        }
      } finally {
        candidate.delete();
        if (!committed && sessionId >= 0) installer.abandonSession(sessionId);
      }
    }
  }

  public static final class Result extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent intent) {
      Log.i(LOG, "Installer status " + intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999)
          + ": " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
    }
  }
}
