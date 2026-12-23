package com.somniel.sur.marmaladeum;
// Marmaladeum SUR container. Identity app.marmaladeplayer.mobile (same as the
// Capacitor app, so a keystore-signed build upgrades it in place).
// Bridges (sur/bridge/sur-bridge.js is the JS half): system PiP (auto-enter
// on user-leave while playing, video aspect, play/pause RemoteAction),
// interactive floating overlay, deep links marmaladeplayer://join/CODE +
// https app links -> ?room=CODE, MediaSession + foreground media-playback
// notification, share/orientation/immersive/HTML5 fullscreen, multi file
// chooser, camera/mic on web request, playback-state save before reload.
// NOT bridged: persistent local-library folders (extension/Minternet native
// add-on, MEDIA_LIBRARY.md) — file-picker fallback only. Do not claim more.
import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.util.Rational;
import android.view.*;
import android.webkit.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import android.widget.FrameLayout;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.regex.*;

public class MainActivity extends Activity {
  static final String ACTION_MEDIA = "com.somniel.sur.marmaladeum.MEDIA";
  static final String APP_ORIGIN = "https://localhost";
  static boolean trustedOrigin(Uri u) {
    return u != null && "https".equals(u.getScheme()) && "localhost".equals(u.getHost())
        && u.getUserInfo() == null && (u.getPort() == -1 || u.getPort() == 443);
  }
  boolean trustedPage() { return web != null && web.getUrl() != null && trustedOrigin(Uri.parse(web.getUrl())); }
  void denyPendingPermission() {
    if (pendingPermission != null) { pendingPermission.deny(); pendingPermission = null; }
  }
  private static final Pattern ROOM =
      Pattern.compile("^(?:[A-Z2-9]{8}|[A-Z2-9]{12})$", Pattern.CASE_INSENSITIVE);
  private WebView web; private SurUpdater sur; private MediaSession session;
  private final Handler h = new Handler(Looper.getMainLooper());
  private ValueCallback<Uri[]> picker; private PermissionRequest pendingPermission;
  private int pendingPermissionCode, nextPermissionCode = 1200;
  private int pickerCode, nextPickerCode = 2200;
  private boolean pickerFolder;
  private String pendingRoom = ""; private boolean pageReady, playing, foreground, pageIdle, pendingHealthRollback;
  private int videoW = 16, videoH = 9;
  private View customView; private WebChromeClient.CustomViewCallback customCallback;
  private WindowManager floatingManager; private FrameLayout floatingFrame;
  private WindowManager.LayoutParams floatingParams;
  private ViewGroup originalParent; private ViewGroup.LayoutParams originalLayout;
  private int originalIndex;

  private final BroadcastReceiver mediaReceiver = new BroadcastReceiver() {
    @Override public void onReceive(Context c, Intent i) {
      String cmd = i.getStringExtra("cmd");
      if ("toggle".equals(cmd))
        js("window.__surMediaCommand&&window.__surMediaCommand('" + (playing ? "pause" : "play") + "')");
      else if (cmd != null) js("window.__surMediaCommand&&window.__surMediaCommand('" + cmd + "')");
    }
  };

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    sur = new SurUpdater(this); sur.onBoot();
    NotificationManager nm = getSystemService(NotificationManager.class);
    if (nm != null) nm.createNotificationChannel(new NotificationChannel(
        PlaybackService.CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW));
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(
        "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED)
      requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 9);
    session = new MediaSession(this, "Marmaladeum");
    session.setCallback(new MediaSession.Callback() {
      @Override public void onPlay() { js("window.__surMediaCommand&&window.__surMediaCommand('play')"); }
      @Override public void onPause() { js("window.__surMediaCommand&&window.__surMediaCommand('pause')"); }
      @Override public void onSeekTo(long pos) {
        js("window.__surMediaCommand&&window.__surMediaCommand('seekto'," + (pos / 1000.0) + ")");
      }
    });
    session.setActive(true);
    registerReceiver(mediaReceiver, new IntentFilter(ACTION_MEDIA),
        Build.VERSION.SDK_INT >= 33 ? Context.RECEIVER_NOT_EXPORTED : 0);

    web = new WebView(this); setContentView(web);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false); s.setAllowContentAccess(false);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    // Preserve the previous Capacitor storage origin; expose native commands
    // only to a matching main-frame message sender, never a general JS interface.
    installOriginScopedBridge();
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (!trustedPage() || picker != null) { cb.onReceiveValue(null); return true; }
        picker = cb; pickerCode = nextPickerCode++;
        // API 37 WebView advertises folder selection as mode 2. Older
        // WebViews retain their existing single/multi-file fallback.
        pickerFolder = p.getMode() == 2 && Build.VERSION.SDK_INT >= 37;
        try {
          Intent intent;
          if (pickerFolder) intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
          else {
            intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
            String[] types = p.getAcceptTypes();
            List<String> mimeTypes = new ArrayList<>();
            if (types != null) for (String type : types)
              if (type != null && type.matches("[A-Za-z0-9.+_-]+/[A-Za-z0-9.+_*-]+")) mimeTypes.add(type);
            intent.setType(mimeTypes.size() == 1 ? mimeTypes.get(0) : "*/*");
            if(mimeTypes.size()>1) intent.putExtra(Intent.EXTRA_MIME_TYPES,mimeTypes.toArray(new String[0]));
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
          }
          intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          startActivityForResult(intent, pickerCode); return true;
        } catch (Exception e) { cancelPicker(); return true; }
      }
      @Override public void onPermissionRequest(final PermissionRequest r) {
        runOnUiThread(() -> {
          if (!trustedPage() || !trustedOrigin(r.getOrigin()) || pendingPermission != null) {
            r.deny(); return;
          }
          Set<String> need = new LinkedHashSet<>();
          String[] requested = r.getResources();
          if (requested.length == 0) { r.deny(); return; }
          for (String res : requested) {
            String perm;
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) perm = "android.permission.CAMERA";
            else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) perm = "android.permission.RECORD_AUDIO";
            else { r.deny(); return; }
            if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) need.add(perm);
          }
          if (need.isEmpty()) { r.grant(requested); return; }
          pendingPermission = r;
          pendingPermissionCode = nextPermissionCode++;
          requestPermissions(need.toArray(new String[0]), pendingPermissionCode);
        });
      }
      @Override public void onPermissionRequestCanceled(PermissionRequest r) {
        runOnUiThread(() -> { if (pendingPermission == r) pendingPermission = null; });
      }
      @Override public void onShowCustomView(View view, CustomViewCallback cb) {
        if (customView != null) { cb.onCustomViewHidden(); return; }
        customView = view; customCallback = cb;
        ((FrameLayout) getWindow().getDecorView()).addView(view, new FrameLayout.LayoutParams(-1, -1));
        setImmersive(true);
      }
      @Override public void onHideCustomView() {
        if (customView == null) return;
        ((FrameLayout) getWindow().getDecorView()).removeView(customView);
        customView = null;
        if (customCallback != null) customCallback.onCustomViewHidden();
        customCallback = null; setImmersive(false);
      }
    });
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (!r.isForMainFrame() || trustedOrigin(r.getUrl())) return false;
        // Keep the app in the trusted origin. A user-clicked HTTPS link can
        // open in an external browser, where there is no native app bridge.
        Uri u = r.getUrl();
        if (r.hasGesture() && "https".equals(u.getScheme()) && u.getHost() != null
            && u.getUserInfo() == null) {
          try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); }
          catch (ActivityNotFoundException ignored) {}
        }
        return true;
      }
      @Override public void onPageStarted(WebView v, String u, android.graphics.Bitmap icon) {
        pageReady = false; pageIdle = false; refreshUpdateGate();
        denyPendingPermission();
        cancelPicker();
        if (!trustedOrigin(Uri.parse(u))) v.stopLoading();
      }
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        if (!trustedOrigin(r.getUrl())) return null;
        if (!"GET".equals(r.getMethod()))
          return new WebResourceResponse("text/plain", null, 405, "Method Not Allowed",
              Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        String path = r.getUrl().getPath();
        if (path == null || path.equals("/")) path = "/index.html";
        if (path.endsWith("/sw.js"))
          return resp("text/javascript", new ByteArrayInputStream(new byte[0]));
        File slot = sur.activeSlot();
        try {
          // A signed v2 slot can replace only exact approved raster paths.
          // HTML/JS/CSS/WASM/JSON/native bridge always come from signed APK assets.
          if (slot != null && sur.remoteAssetAllowed(path.substring(1))) {
            File f = new File(slot, path.substring(1));
            if (f.getCanonicalPath().startsWith(slot.getCanonicalPath() + File.separator) && f.isFile())
              return new WebResourceResponse(mime(path), null, 200, "OK",
                  Collections.singletonMap("X-Content-Type-Options","nosniff"),new FileInputStream(f));
            return new WebResourceResponse("text/plain", null, 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
          }
          return resp(mime(path), getAssets().open("www" + path));
        } catch (Exception e) {
          return new WebResourceResponse("text/plain", null, 404, "Not Found",
              Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
      }
      @Override public void onPageFinished(WebView v, String u) {
        if (!trustedOrigin(Uri.parse(u))) return;
        pageReady = true;
        if (!pendingRoom.isEmpty()) {
          js("window.__surRouteDeepLink&&window.__surRouteDeepLink('marmaladeplayer://join/"
              + pendingRoom + "')");
          pendingRoom = "";
        }
        js("window.__surReportUpdateIdle&&window.__surReportUpdateIdle()");
        if (sur.provisional()) scheduleHealth();
      }
    });
    String room = roomFromIntent(getIntent());
    boolean tv = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK)
        == Configuration.UI_MODE_TYPE_TELEVISION;
    web.loadUrl(APP_ORIGIN + "/index.html"
        + (room.isEmpty() ? (tv ? "?sur-tv=1" : "") : "?room=" + room));
  }

  static String roomFromIntent(Intent intent) {
    if (intent == null || intent.getData() == null) return "";
    Uri data = intent.getData();
    String code = data.getQueryParameter("room");
    if ("marmaladeplayer".equals(data.getScheme()) && "join".equals(data.getHost())) {
      String path = data.getPath();
      if (path != null && path.length() > 1) code = path.substring(1);
    }
    return code != null && ROOM.matcher(code).matches() ? code.toUpperCase() : "";
  }
  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent); setIntent(intent); restoreFloating();
    String room = roomFromIntent(intent);
    if (room.isEmpty()) return;
    pageIdle=false;refreshUpdateGate();
    if (pageReady)
      js("window.__surRouteDeepLink&&window.__surRouteDeepLink('marmaladeplayer://join/" + room + "')");
    else pendingRoom = room;
    js("window.__surReportUpdateIdle&&window.__surReportUpdateIdle()");
  }

  private Rational pipAspect() {
    float ratio = (float) Math.max(1, videoW) / Math.max(1, videoH);
    if (ratio > 2.39f) return new Rational(239, 100);
    if (ratio < 1f / 2.39f) return new Rational(100, 239);
    return new Rational(Math.max(1, videoW), Math.max(1, videoH));
  }
  private PictureInPictureParams pipParams() {
    PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(pipAspect());
    if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(playing);
    PendingIntent pi = PendingIntent.getBroadcast(this, 1,
        new Intent(ACTION_MEDIA).setPackage(getPackageName()).putExtra("cmd", "toggle"),
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    b.setActions(Collections.singletonList(new RemoteAction(
        Icon.createWithResource(this, playing ? android.R.drawable.ic_media_pause
                                              : android.R.drawable.ic_media_play),
        playing ? "Pause" : "Play", playing ? "Pause" : "Play", pi)));
    return b.build();
  }
  void enterPip() {
    try { enterPictureInPictureMode(pipParams()); } catch (Exception ignored) {}
  }
  @Override public void onUserLeaveHint() {
    super.onUserLeaveHint();
    if (playing && floatingFrame == null) enterPip();
  }
  @Override public void onPictureInPictureModeChanged(boolean inPip, Configuration cfg) {
    super.onPictureInPictureModeChanged(inPip, cfg);
    refreshUpdateGate();
    js("window.dispatchEvent(new CustomEvent('marmalade:native-pip',{detail:{active:" + inPip + "}}))");
    if (inPip) { try { setPictureInPictureParams(pipParams()); } catch (Exception ignored) {} }
  }

  void enterFloating() {
    if (floatingFrame != null) return;
    if (!Settings.canDrawOverlays(this)) {
      startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:" + getPackageName())));
      return;
    }
    if (!(web.getParent() instanceof ViewGroup)) return;
    originalParent = (ViewGroup) web.getParent();
    originalIndex = originalParent.indexOfChild(web);
    originalLayout = web.getLayoutParams();
    originalParent.removeView(web);
    floatingFrame = new FloatingFrame(this);
    floatingFrame.addView(web, new FrameLayout.LayoutParams(-1, -1));
    float density = getResources().getDisplayMetrics().density;
    int width = Math.round(320 * density);
    int height = Math.max(1, Math.round(width * (float) videoH / Math.max(1, videoW)));
    floatingParams = new WindowManager.LayoutParams(width, height,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, android.graphics.PixelFormat.TRANSLUCENT);
    floatingParams.gravity = Gravity.TOP | Gravity.START;
    floatingParams.x = Math.round(16 * density);
    floatingParams.y = Math.round(48 * density);
    floatingManager = (WindowManager) getSystemService(WINDOW_SERVICE);
    floatingManager.addView(floatingFrame, floatingParams);
    js("window.dispatchEvent(new CustomEvent('marmalade:native-floating',{detail:{active:true}}))");
  }
  boolean restoreFloating() {
    if (floatingFrame == null) return false;
    try { floatingFrame.removeView(web); } catch (Exception ignored) {}
    try { floatingManager.removeViewImmediate(floatingFrame); } catch (Exception ignored) {}
    floatingFrame = null; floatingParams = null; floatingManager = null;
    if (originalParent != null)
      originalParent.addView(web, Math.min(originalIndex, originalParent.getChildCount()), originalLayout);
    originalParent = null; originalLayout = null;
    js("window.dispatchEvent(new CustomEvent('marmalade:native-floating',{detail:{active:false}}))");
    return true;
  }
  private class FloatingFrame extends FrameLayout {
    private float downX, downY; private int startX, startY, startW; private boolean drag, resize;
    FloatingFrame(Context c) { super(c); }
    @Override public boolean onInterceptTouchEvent(MotionEvent e) {
      if (e.getActionMasked() == MotionEvent.ACTION_DOWN && floatingParams != null) {
        float density = getResources().getDisplayMetrics().density;
        downX = e.getRawX(); downY = e.getRawY();
        startX = floatingParams.x; startY = floatingParams.y; startW = floatingParams.width;
        drag = e.getY() < 28 * density && e.getX() < getWidth() - 32 * density;
        resize = e.getY() > getHeight() - 35 * density && e.getX() > getWidth() - 35 * density;
        if (drag || resize) return true;
      }
      return super.onInterceptTouchEvent(e);
    }
    @Override public boolean onTouchEvent(MotionEvent e) {
      if ((!drag && !resize) || floatingParams == null) return super.onTouchEvent(e);
      if (e.getActionMasked() == MotionEvent.ACTION_MOVE) {
        int dx = Math.round(e.getRawX() - downX), dy = Math.round(e.getRawY() - downY);
        if (resize) {
          floatingParams.width = Math.max(1, startW + dx);
          floatingParams.height = Math.max(1,
              Math.round(floatingParams.width * (float) videoH / Math.max(1, videoW)));
        } else {
          floatingParams.x = Math.max(0, startX + dx);
          floatingParams.y = Math.max(0, startY + dy);
        }
        try { floatingManager.updateViewLayout(this, floatingParams); } catch (Exception ignored) {}
      } else if (e.getActionMasked() == MotionEvent.ACTION_UP
          || e.getActionMasked() == MotionEvent.ACTION_CANCEL) drag = resize = false;
      return true;
    }
  }

  public void setImmersive(boolean on) {
    WindowInsetsController c = getWindow().getInsetsController();
    if (c == null) return;
    if (on) {
      c.hide(WindowInsets.Type.systemBars());
      c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    } else c.show(WindowInsets.Type.systemBars());
  }

  private void installOriginScopedBridge() {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
    Set<String> onlyApp = Collections.singleton(APP_ORIGIN);
    Bridge bridge = new Bridge();
    WebViewCompat.addWebMessageListener(web, "SurNativeTransport", onlyApp,
        (view, message, origin, mainFrame, reply) -> {
          if (!mainFrame || !trustedOrigin(origin) || !trustedPage()) return;
          try {
            String data = message.getData();
            if (data == null || data.length() > 16384) return;
            org.json.JSONArray a = new org.json.JSONArray(data);
            switch (a.getString(0)) {
              case "enterPip": bridge.enterPip(a.getInt(1), a.getInt(2)); break;
              case "enterFloating": bridge.enterFloating(); break;
              case "returnToApp": bridge.returnToApp(); break;
              case "shareInvite": bridge.shareInvite(a.getString(1)); break;
              case "setOrientation": bridge.setOrientation(a.getString(1)); break;
              case "enterFullscreen": bridge.enterFullscreen(); break;
              case "exitFullscreen": bridge.exitFullscreen(); break;
              case "reportPlayback": bridge.reportPlayback(a.getString(1)); break;
              case "reportUpdateIdle": pageIdle=a.getBoolean(1);refreshUpdateGate();break;
              default: break;
            }
          } catch (Exception ignored) {}
        });
    // Maintain the exact existing JS API for both bundled and older signed
    // content. No native object is installed in subframes.
    WebViewCompat.addDocumentStartJavaScript(web,
        "(()=>{if(window!==window.top)return;const t=window.SurNativeTransport;if(!t)return;"
        + "const b={};for(const n of ['enterPip','enterFloating','returnToApp','shareInvite',"
        + "'setOrientation','enterFullscreen','exitFullscreen','reportPlayback'])"
        + "b[n]=(...a)=>t.postMessage(JSON.stringify([n,...a]));"
        + "Object.defineProperty(window,'SurNative',{value:Object.freeze(b),configurable:false});"
        + "if(typeof document==='undefined')return;"
        + "const report=()=>{try{const idle=document.visibilityState==='visible'&&!new URL(location.href).searchParams.get('room')"
        + "&&![...document.querySelectorAll('video,audio')].some(v=>!v.paused&&!v.ended);"
        + "t.postMessage(JSON.stringify(['reportUpdateIdle',idle]));}catch(_){}};"
        + "Object.defineProperty(window,'__surReportUpdateIdle',{value:report});"
        + "for(const event of ['DOMContentLoaded','visibilitychange','play','playing','pause','ended','emptied'])"
        + "document.addEventListener(event,report,true);"
        + "window.addEventListener('popstate',report);window.addEventListener('hashchange',report);report();})()",
        onlyApp);
  }
  private class Bridge {
    public void enterPip(int w, int hgt) {
      videoW = Math.max(1, w); videoH = Math.max(1, hgt);
      runOnUiThread(MainActivity.this::enterPip);
    }
    public void enterFloating() { runOnUiThread(MainActivity.this::enterFloating); }
    public void returnToApp() {
      runOnUiThread(() -> {
        if (!restoreFloating())
          startActivity(new Intent(MainActivity.this, MainActivity.class)
              .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
      });
    }
    public void shareInvite(String url) {
      runOnUiThread(() -> startActivity(Intent.createChooser(
          new Intent(Intent.ACTION_SEND).setType("text/plain")
              .putExtra(Intent.EXTRA_TEXT, url).putExtra(Intent.EXTRA_SUBJECT, "Marmaladeum"),
          "Share room invitation")));
    }
    public void setOrientation(String mode) {
      runOnUiThread(() -> setRequestedOrientation(
          mode != null && mode.startsWith("landscape") ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
          : mode != null && mode.startsWith("portrait") ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
          : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
    }
    public void enterFullscreen() { runOnUiThread(() -> setImmersive(true)); }
    public void exitFullscreen() { runOnUiThread(() -> setImmersive(false)); }
    public void reportPlayback(String json) {
      try {
        JSONObject o = new JSONObject(json);
        playing = o.optBoolean("playing");
        refreshUpdateGate();
        if (o.optInt("width") > 0) { videoW = o.optInt("width"); videoH = Math.max(1, o.optInt("height")); }
        long positionMs = (long) (o.optDouble("position") * 1000);
        long durationMs = (long) (o.optDouble("duration") * 1000);
        float rate = (float) o.optDouble("rate", 1);
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, o.optString("title", "Marmaladeum"))
            .putString(MediaMetadata.METADATA_KEY_ARTIST, "Marmaladeum")
            .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs).build());
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SEEK_TO)
            .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                positionMs, playing ? rate : 0).build());
        runOnUiThread(() -> {
          if (playing) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
          else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
          Intent svc = new Intent(MainActivity.this, PlaybackService.class)
              .putExtra("title", o.optString("title", "Marmaladeum"))
              .putExtra("playing", playing)
              .putExtra("token", session.getSessionToken());
          if (playing) startForegroundService(svc); else stopService(svc);
          if (isInPictureInPictureMode()) {
            try { setPictureInPictureParams(pipParams()); } catch (Exception ignored) {}
          }
        });
      } catch (Exception ignored) {}
    }
  }

  void js(String code) { if (web != null) runOnUiThread(() -> web.evaluateJavascript(code, null)); }

  @Override public void onRequestPermissionsResult(int q, String[] perms, int[] results) {
    super.onRequestPermissionsResult(q, perms, results);
    if (q == pendingPermissionCode && pendingPermission != null) {
      PermissionRequest request = pendingPermission;
      pendingPermission = null;
      boolean granted = results.length > 0 && trustedPage() && trustedOrigin(request.getOrigin());
      for (String resource : request.getResources()) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource))
          granted &= checkSelfPermission("android.permission.CAMERA") == PackageManager.PERMISSION_GRANTED;
        else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource))
          granted &= checkSelfPermission("android.permission.RECORD_AUDIO") == PackageManager.PERMISSION_GRANTED;
        else granted = false;
      }
      if (granted) request.grant(request.getResources()); else request.deny();
    }
  }
  @Override protected void onActivityResult(int q, int c, Intent d) {
    super.onActivityResult(q, c, d);
    if (q == pickerCode && picker != null) {
      ValueCallback<Uri[]> callback = picker; picker = null;
      if(c != RESULT_OK || d == null || !trustedPage()
          || (d.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0) { callback.onReceiveValue(null); return; }
      List<Uri> selected = new ArrayList<>();
      if(d.getClipData()!=null) for(int i=0;i<d.getClipData().getItemCount();i++) selected.add(d.getClipData().getItemAt(i).getUri());
      else if(d.getData()!=null) selected.add(d.getData());
      for(Uri u:selected) {
        if(u==null || !"content".equals(u.getScheme()) || u.getAuthority()==null
            || (pickerFolder ? !android.provider.DocumentsContract.isTreeUri(u)
                             : !android.provider.DocumentsContract.isDocumentUri(this,u))) { callback.onReceiveValue(null); return; }
        ProviderInfo provider=getPackageManager().resolveContentProvider(u.getAuthority(),0);
        if(provider!=null && getPackageName().equals(provider.packageName)){callback.onReceiveValue(null);return;}
        if(checkUriPermission(u,android.os.Process.myPid(),android.os.Process.myUid(),
                              Intent.FLAG_GRANT_READ_URI_PERMISSION)!=PackageManager.PERMISSION_GRANTED) {
          callback.onReceiveValue(null); return;
        }
      }
      callback.onReceiveValue(selected.isEmpty()?null:selected.toArray(new Uri[0]));
    }
  }
  void cancelPicker(){ if(picker!=null){picker.onReceiveValue(null);picker=null;} }
  void scheduleHealth() {
    h.postDelayed(() -> web.evaluateJavascript(
        "(document.readyState==='complete'&&location.origin==='https://localhost'&&!!document.getElementById('player')&&typeof window.__surRouteDeepLink==='function'&&!!window.MarmaladeNativePictureInPicture)",
        ok -> {
          if ("true".equals(ok)) {pendingHealthRollback=false;sur.healthOk();}
          else if (updateIdle()) {
            js("window.__surSavePlaybackState&&window.__surSavePlaybackState()");
            h.postDelayed(() -> {
              if(updateIdle()){sur.rollback();web.reload();}
              else pendingHealthRollback=true;
            },150);
          } else pendingHealthRollback=true;
        }), Math.min(sur.healthTimeoutMs(), 8000));
  }
  private boolean updateIdle() {
    return foreground && pageReady && pageIdle && !playing && floatingFrame==null
        && !isInPictureInPictureMode() && trustedPage();
  }
  private void refreshUpdateGate(){
    if(sur==null)return;
    boolean before=sur.isEligibleForCheck(), now=updateIdle();
    sur.setEligible(now);
    if(now && !before){
      if(pendingHealthRollback){pendingHealthRollback=false;scheduleHealth();}
      else sur.checkAsync();
    }
  }
  @Override protected void onResume() {
    super.onResume();foreground=true;pageIdle=false;refreshUpdateGate();
    js("window.__surReportUpdateIdle&&window.__surReportUpdateIdle()");
  }
  @Override protected void onPause() {foreground=false;refreshUpdateGate();super.onPause();}
  @Override protected void onDestroy() {
    foreground=false;refreshUpdateGate();
    denyPendingPermission();
    cancelPicker();
    try { unregisterReceiver(mediaReceiver); } catch (Exception ignored) {}
    restoreFloating();
    stopService(new Intent(this, PlaybackService.class));
    if (session != null) { session.setActive(false); session.release(); }
    super.onDestroy();
  }
  static WebResourceResponse resp(String m, InputStream in) {
    return new WebResourceResponse(m, "utf-8", in);
  }
  static String mime(String p) {
    String x = p.toLowerCase();
    if (x.endsWith(".html")) return "text/html";
    if (x.endsWith(".js") || x.endsWith(".mjs")) return "text/javascript";
    if (x.endsWith(".css")) return "text/css";
    if (x.endsWith(".json") || x.endsWith(".webmanifest")) return "application/json";
    if (x.endsWith(".wasm")) return "application/wasm";
    if (x.endsWith(".svg")) return "image/svg+xml";
    if (x.endsWith(".png")) return "image/png";
    if (x.endsWith(".jpg") || x.endsWith(".jpeg")) return "image/jpeg";
    if (x.endsWith(".webp")) return "image/webp";
    if (x.endsWith(".ico")) return "image/x-icon";
    if (x.endsWith(".woff2")) return "font/woff2";
    if (x.endsWith(".txt")) return "text/plain";
    return "application/octet-stream";
  }
}
