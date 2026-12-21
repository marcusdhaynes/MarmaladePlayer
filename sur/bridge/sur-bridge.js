/* Marmaladeum SUR bridge — injected ONLY into the uniform SUR bundle by
 * sur/tools/prepare-interface.mjs. The live web app (marmaladeum.com) never
 * loads this file and is untouched. One bundle, every container:
 *   Android  window.SurNative (JavascriptInterface, MainActivity.java)
 *   iOS      webkit.messageHandlers.surNative (MarmaladeumApp.swift)
 *   Desktop  Tauri invoke + window.__TAURI__ (main.rs, withGlobalTauri)
 * Provides the same surface mobile/native-entry.js + desktop-native-window.js
 * gave the Capacitor/Tauri shells: MarmaladeNativePictureInPicture,
 * MarmaladeNativeFloatingPlayer, MarmaladeNativeShare,
 * MarmaladeNativeOrientation, MarmaladeNativeFullscreen, deep-link routing
 * (marmaladeplayer://join/CODE and https app links -> ?room=CODE), web
 * MediaSession, native playback reporting, and playback-state save/restore
 * across a SUR in-container update reload.
 * NOT provided here: persistent local-library folder access. That needs the
 * extension / Minternet native add-on (MEDIA_LIBRARY.md); a WebView folder
 * picker fallback is all this container has. Do not claim otherwise. */
(() => {
  'use strict';
  const ROOM_RE = /^(?:[A-Z2-9]{8}|[A-Z2-9]{12})$/i;
  const STATE_KEY = 'sur-playback-state-v1';
  const STATE_MAX_AGE_MS = 12 * 3600 * 1000;

  function getRoom(url) {
    try {
      const parsed = new URL(url);
      let code = parsed.searchParams.get('room') || '';
      if (parsed.protocol === 'marmaladeplayer:' && parsed.hostname === 'join')
        code = parsed.pathname.replace(/^\//, '') || code;
      return ROOM_RE.test(code) ? code.toUpperCase() : '';
    } catch { return ''; }
  }
  function routeDeepLink(url) {
    const code = getRoom(url);
    if (!code) return false;
    const current = new URL(location.href);
    if (current.searchParams.get('room') === code) return true;
    current.searchParams.set('room', code);
    location.replace(current.toString());
    return true;
  }
  // Pure helpers, unit-tested in sur/tests/bridge.test.mjs under Node.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getRoom, ROOM_RE, STATE_KEY, STATE_MAX_AGE_MS };
    return;
  }

  const android = () => window.SurNative || null;
  const ios = () => window.webkit?.messageHandlers?.surNative || null;
  const tauriInvoke = () =>
    window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke || null;
  const post = (type, data = {}) => {
    try { ios()?.postMessage({ type, ...data }); } catch { /* shell gone */ }
  };

  const $ = (id) => document.getElementById(id);
  function activeVideo() {
    const cover = $('guestLiveCover');
    if (cover && !cover.hidden && cover.readyState >= 2 && cover.videoWidth > 0) return cover;
    const monitor = $('hostMonitor');
    if (document.querySelector('.stage.host-monitor-active') &&
        monitor?.readyState >= 2 && monitor.videoWidth > 0) return monitor;
    return $('player') || document.querySelector('video');
  }
  async function webPip() {
    const video = activeVideo();
    if (!video) throw new Error('No video to put in Picture-in-Picture');
    if (document.pictureInPictureElement) return document.exitPictureInPicture();
    if (typeof video.requestPictureInPicture === 'function')
      return video.requestPictureInPicture();
    // iOS WKWebView / Safari presentation-mode PiP.
    if (typeof video.webkitSetPresentationMode === 'function' &&
        video.webkitSupportsPresentationMode?.('picture-in-picture')) {
      video.webkitSetPresentationMode('picture-in-picture');
      return undefined;
    }
    throw new Error('Picture-in-Picture is not available in this WebView');
  }

  window.__surRouteDeepLink = routeDeepLink;
  // Launch URL handed over by the shell before first paint, if any.
  if (window.__surLaunchUrl) routeDeepLink(window.__surLaunchUrl);
  // Desktop: pull the launch deep link + report provisional-boot health.
  const invoke0 = tauriInvoke();
  if (invoke0) {
    invoke0('sur_launch_url').then((u) => { if (u) routeDeepLink(u); }).catch(() => {});
    const health = () => invoke0('sur_health_ok').catch(() => {});
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', health, { once: true });
    else health();
  }

  window.MarmaladeNativePictureInPicture = {
    enter: () => {
      const v = activeVideo();
      const w = v?.videoWidth || 16, h = v?.videoHeight || 9;
      if (android()?.enterPip) return Promise.resolve(android().enterPip(w, h));
      if (ios()) { post('enterPip', { width: w, height: h }); return webPip(); }
      const invoke = tauriInvoke();
      if (invoke) return invoke('sur_pip_toggle', { width: w, height: h });
      return webPip();
    },
    returnToApp: () => {
      if (android()?.returnToApp) return Promise.resolve(android().returnToApp());
      if (document.pictureInPictureElement) return document.exitPictureInPicture();
      const invoke = tauriInvoke();
      if (invoke) return invoke('sur_pip_restore');
      return Promise.resolve();
    },
  };
  window.MarmaladeNativeFloatingPlayer = {
    // Android: interactive overlay window (SYSTEM_ALERT_WINDOW), same live
    // WebView reparented — subtitles/controls stay touchable, as in the
    // Capacitor plugin's enterFloating. Elsewhere: system PiP.
    enter: () => android()?.enterFloating
      ? Promise.resolve(android().enterFloating())
      : window.MarmaladeNativePictureInPicture.enter(),
    returnToApp: () => window.MarmaladeNativePictureInPicture.returnToApp(),
  };
  window.MarmaladeNativeShare = {
    share: async (url) => {
      if (android()?.shareInvite) return android().shareInvite(url);
      if (ios()) { post('share', { url }); return undefined; }
      if (navigator.share) return navigator.share({ title: 'Marmaladeum', url });
      await navigator.clipboard?.writeText(url);
      return undefined;
    },
  };
  window.MarmaladeNativeOrientation = {
    set: (mode) => {
      if (android()?.setOrientation) return Promise.resolve(android().setOrientation(mode));
      post('orientation', { mode });
      return Promise.resolve(screen.orientation?.lock?.(mode)).catch(() => {});
    },
  };
  window.MarmaladeNativeFullscreen = {
    enter: () => {
      if (android()?.enterFullscreen) return Promise.resolve(android().enterFullscreen());
      const win = window.__TAURI__?.window?.getCurrentWindow?.();
      if (win) return win.setFullscreen(true);
      return document.documentElement.requestFullscreen?.();
    },
    exit: () => {
      if (android()?.exitFullscreen) return Promise.resolve(android().exitFullscreen());
      const win = window.__TAURI__?.window?.getCurrentWindow?.();
      if (win) return win.setFullscreen(false);
      return document.exitFullscreen?.();
    },
  };
  window.addEventListener('marmalade:native-pip', (event) => {
    document.body?.classList.toggle('native-pip-active', !!event.detail?.active);
  });

  /* ---- playback state: survive a SUR update reload / provisional boot ---- */
  function savePlaybackState() {
    const v = activeVideo();
    if (!v || !(v.currentTime > 0)) return null;
    const state = {
      t: v.currentTime,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      paused: !!v.paused,
      rate: v.playbackRate || 1,
      room: new URL(location.href).searchParams.get('room') || '',
      title: document.title || 'Marmaladeum',
      savedAt: Date.now(),
    };
    try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* private mode */ }
    return state;
  }
  window.__surSavePlaybackState = savePlaybackState;
  window.__surBeforeUpdateReload = savePlaybackState;
  addEventListener('pagehide', savePlaybackState);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') savePlaybackState();
  });

  let restored = false;
  function restorePlaybackState() {
    if (restored) return;
    let state = null;
    try { state = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch { /* corrupt */ }
    if (!state || Date.now() - state.savedAt > STATE_MAX_AGE_MS) return;
    const room = new URL(location.href).searchParams.get('room') || '';
    if (state.room && room && state.room !== room) return; // different room: sync owns position
    const v = activeVideo();
    if (!v) return;
    const apply = () => {
      if (restored || !Number.isFinite(v.duration) || v.duration <= 0) return;
      if (state.t >= v.duration - 5) { restored = true; return; } // was at the end
      restored = true;
      if (Math.abs(v.currentTime - state.t) > 2) v.currentTime = state.t;
      v.playbackRate = state.rate || 1;
      if (state.paused) v.pause();
      try { localStorage.removeItem(STATE_KEY); } catch { /* ignore */ }
    };
    if (v.readyState >= 1) apply();
    else v.addEventListener('loadedmetadata', apply, { once: true });
  }

  /* ---- media session (web API) + native reporting (Android/iOS) ---- */
  function reportPlayback() {
    const v = activeVideo();
    if (!v) return;
    const state = {
      title: document.title || 'Marmaladeum',
      playing: !v.paused && !v.ended,
      position: v.currentTime || 0,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      rate: v.playbackRate || 1,
      width: v.videoWidth || 0,
      height: v.videoHeight || 0,
    };
    try { android()?.reportPlayback(JSON.stringify(state)); } catch { /* ignore */ }
    post('playback', state);
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
      if (typeof MediaMetadata !== 'undefined')
        navigator.mediaSession.metadata = new MediaMetadata({ title: state.title, artist: 'Marmaladeum' });
      try {
        if (state.duration > 0)
          navigator.mediaSession.setPositionState({
            duration: state.duration, position: Math.min(state.position, state.duration),
            playbackRate: state.rate,
          });
      } catch { /* position state is best-effort */ }
    }
  }
  window.__surMediaCommand = (action, value) => {
    const v = activeVideo();
    if (!v) return;
    if (action === 'play') v.play().catch(() => {});
    else if (action === 'pause') v.pause();
    else if (action === 'seekto' && Number.isFinite(value)) v.currentTime = value;
    else if (action === 'seekbackward') v.currentTime = Math.max(0, v.currentTime - 10);
    else if (action === 'seekforward') v.currentTime = v.currentTime + 10;
    reportPlayback();
  };
  if ('mediaSession' in navigator) {
    const on = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported */ } };
    on('play', () => window.__surMediaCommand('play'));
    on('pause', () => window.__surMediaCommand('pause'));
    on('seekbackward', () => window.__surMediaCommand('seekbackward'));
    on('seekforward', () => window.__surMediaCommand('seekforward'));
    on('seekto', (d) => window.__surMediaCommand('seekto', d.seekTime));
  }

  let lastReport = 0;
  function bindVideo() {
    const v = activeVideo();
    if (!v || v.__surBound) return;
    v.__surBound = true;
    for (const ev of ['play', 'pause', 'loadedmetadata', 'ratechange', 'ended', 'seeked'])
      v.addEventListener(ev, () => { reportPlayback(); if (ev === 'loadedmetadata') restorePlaybackState(); });
    v.addEventListener('timeupdate', () => {
      const now = Date.now();
      if (now - lastReport > 1000) { lastReport = now; reportPlayback(); }
    });
    restorePlaybackState();
    reportPlayback();
  }
  // The player element may be swapped (host/guest handoff); rebind cheaply.
  setInterval(bindVideo, 2000);
  setInterval(() => { if (activeVideo() && !activeVideo().paused) savePlaybackState(); }, 5000);
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', bindVideo, { once: true });
  else bindVideo();

  // A service worker must never outrank the signed native slot.
  navigator.serviceWorker?.getRegistrations?.()
    .then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
})();
