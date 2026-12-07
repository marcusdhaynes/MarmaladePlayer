package app.marmaladeplayer.mobile;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class StableAndroidUpdate extends JobService {
    private static final String TAG = "MarmaladeStableUpdate";
    private static final String PACKAGE = "app.marmaladeplayer.mobile";
    private static final String FEED = "https://marmaladeum.com/android/stable/manifest.json";
    private static final String RELEASES = "https://github.com/marcusdhaynes/MarmaladePlayer/releases/download/";
    private static final long MAX_BYTES = 256L * 1024 * 1024;
    private static final long MAX_VERSION = 2_100_000_000;
    private static final int JOB_ID = 7418;
    private static final Object PLAYER_LOCK = new Object();
    private static int activities;
    private static long epoch;
    private static final Set<String> ASSET_HOSTS = new java.util.HashSet<>(Arrays.asList("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"));
    private static final java.util.concurrent.Executor worker = Executors.newSingleThreadExecutor();
    private volatile JobParameters current;

    public static void playerAttached() {
        synchronized (PLAYER_LOCK) { ++activities; ++epoch; }
    }

    public static void playerDetached() {
        synchronized (PLAYER_LOCK) { if (activities > 0) --activities; ++epoch; }
    }

    static long reserve() {
        synchronized (PLAYER_LOCK) {
            return activities == 0 && !MarmaladePictureInPicturePlugin.hasUpdateBlockingOverlay() ? epoch : -1;
        }
    }

    private static String shaHex(byte[] digest) {
        StringBuilder value = new StringBuilder();
        for (byte b : digest) value.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return value.toString();
    }

    private static Signature signer(PackageInfo pkg) {
        if (pkg == null || pkg.signingInfo == null || pkg.signingInfo.hasMultipleSigners()) return null;
        Signature[] signatures = pkg.signingInfo.getApkContentsSigners();
        return signatures != null && signatures.length == 1 ? signatures[0] : null;
    }

    private static boolean eligible(Context context) {
        if (Build.VERSION.SDK_INT < 31 || !PACKAGE.equals(context.getPackageName()) ||
                !FEED.equals(StableUpdateBuild.FEED) || !StableUpdateBuild.SIGNER.matches("[a-f0-9]{64}")) return false;
        try {
            PackageInfo pkg = context.getPackageManager().getPackageInfo(PACKAGE, PackageManager.GET_SIGNING_CERTIFICATES);
            if (pkg.applicationInfo == null || (pkg.applicationInfo.flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) return false;
            Signature actual = signer(pkg);
            return actual != null && StableUpdateBuild.SIGNER.equals(shaHex(MessageDigest.getInstance("SHA-256").digest(actual.toByteArray())));
        } catch (Exception ignored) { return false; }
    }

    public static void maybeSchedule(Context context) {
        if (!eligible(context)) return;
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler != null && scheduler.getPendingJob(JOB_ID) == null)
                scheduler.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(context, StableAndroidUpdate.class))
                        .setPersisted(true).setPeriodic(15 * 60 * 1000L)
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
        } catch (RuntimeException e) { Log.w(TAG, "Update staging schedule unavailable"); }
    }

    @Override public boolean onStartJob(JobParameters p) {
        if (!eligible(this)) return false;
        current = p;
        worker.execute(() -> {
            try { stage(p); }
            catch (Exception e) { Log.w(TAG, "Update staging did not finish: " + e.getClass().getSimpleName()); }
            finally { if (current == p) { current = null; jobFinished(p, false); } }
        });
        return true;
    }
    @Override public boolean onStopJob(JobParameters p) { if (current == p) current = null; return false; }

    private void stage(JobParameters p) throws Exception {
        long token = reserve();
        if (token < 0 || current != p) return;
        byte[] bytes;
        javax.net.ssl.HttpsURLConnection feed = connect(new URL(FEED), false);
        try (InputStream in = feed.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) != -1;) {
                if (out.size() + n > 16384 || current != p || reserve() != token) throw new IOException("Manifest budget or reservation");
                out.write(buffer, 0, n);
            }
            bytes = out.toByteArray();
        } finally { feed.disconnect(); }
        JSONObject m = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        PackageManager pm = getPackageManager();
        PackageInfo installed = pm.getPackageInfo(PACKAGE, PackageManager.GET_SIGNING_CERTIFICATES);
        long code = strictLong(m, "versionCode"), length = strictLong(m, "size"), sdk = strictLong(m, "targetSdk");
        String expectedUrl = RELEASES + "android-stable-" + code + "/Marmaladeum.apk";
        String digest = m.getString("sha256");
        if (!PACKAGE.equals(m.getString("packageName")) || !StableUpdateBuild.SIGNER.equals(m.getString("signerSha256")) ||
                code <= installed.getLongVersionCode() || code > MAX_VERSION || sdk < 35 || sdk > Integer.MAX_VALUE ||
                length <= 0 || length > MAX_BYTES || !digest.matches("[a-f0-9]{64}") || !expectedUrl.equals(m.getString("apk"))) return;
        File tmp = File.createTempFile("stable-update-", ".apk", getCacheDir());
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            javax.net.ssl.HttpsURLConnection connection = connect(new URL(expectedUrl), true);
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buffer = new byte[32768]; long total = 0;
                for (int n; (n = in.read(buffer)) != -1;) {
                    if ((total += n) > length || current != p || reserve() != token) throw new IOException("APK budget or reservation");
                    hash.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                }
                if (total != length || !digest.equals(shaHex(hash.digest()))) throw new IOException("APK size or hash mismatch");
                out.getFD().sync();
            } finally { connection.disconnect(); }
            PackageInfo apk = pm.getPackageArchiveInfo(tmp.getAbsolutePath(), PackageManager.GET_SIGNING_CERTIFICATES);
            Signature incoming = signer(apk);
            if (incoming == null || !PACKAGE.equals(apk.packageName) || apk.getLongVersionCode() != code ||
                    apk.applicationInfo == null || apk.applicationInfo.targetSdkVersion != sdk ||
                    (apk.applicationInfo.flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0 ||
                    !incoming.equals(signer(installed))) return;
            synchronized (PLAYER_LOCK) {
                if (current != p || reserve() != token) return;
                if (!tmp.renameTo(new File(getCacheDir(), "marmalade-verified-update.apk"))) throw new IOException("Could not stage APK");
            }
            // Staging only: this candidate neither opens nor submits an
            // installer session until the native pre-launch interlock exists.
            Log.i(TAG, "Verified stable candidate is staged");
        } finally { tmp.delete(); }
    }

    private static long strictLong(JSONObject json, String key) throws Exception {
        Object value = json.get(key);
        if (!(value instanceof Long) && !(value instanceof Integer)) throw new IOException("Non-integer manifest field");
        return ((Number)value).longValue();
    }

    static javax.net.ssl.HttpsURLConnection connect(URL url, boolean asset) throws Exception {
        for (int i = 0; i < 6; ++i) {
            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getRef() != null ||
                    (url.getPort() != -1 && url.getPort() != 443) ||
                    !(asset ? ASSET_HOSTS.contains(url.getHost()) : FEED.equals(url.toExternalForm())))
                throw new IOException("Untrusted update origin");
            javax.net.ssl.HttpsURLConnection conn = (javax.net.ssl.HttpsURLConnection)url.openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Cache-Control", "no-cache");
            int code;
            try { code = conn.getResponseCode(); } catch (IOException e) { conn.disconnect(); throw e; }
            if (code == 200) return conn;
            String next = conn.getHeaderField("Location");
            conn.disconnect();
            if (!asset || next == null || !(code == 301 || code == 302 || code == 303 || code == 307 || code == 308)) throw new IOException("Update response");
            url = new URL(url, next);
        }
        throw new IOException("Too many redirects");
    }
}
