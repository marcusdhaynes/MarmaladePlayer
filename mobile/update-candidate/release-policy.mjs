// Android release admission reference; not imported by the web runtime.
// The native build must implement the same transitions before enabling a feed.
export const PACKAGE = 'app.marmaladeplayer.mobile';
export const FEED = 'https://marmaladeum.com/android/stable/manifest.json';
const MAX_VERSION = 2_100_000_000;
const MAX_BYTES = 256 * 1024 * 1024;
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function admitRelease({ channel = null, installed, manifest }) {
  if (channel?.url !== FEED || !sha(channel?.signerSha256) ||
      installed?.packageName !== PACKAGE || installed?.signerSha256 !== channel.signerSha256 ||
      !Number.isSafeInteger(installed?.versionCode) || installed.versionCode < 1 ||
      manifest?.packageName !== PACKAGE || manifest?.signerSha256 !== channel.signerSha256 ||
      !Number.isSafeInteger(manifest?.versionCode) || manifest.versionCode <= installed.versionCode ||
      manifest.versionCode > MAX_VERSION || !Number.isSafeInteger(manifest?.size) ||
      manifest.size <= 0 || manifest.size > MAX_BYTES || !sha(manifest?.sha256)) return null;
  const apk = 'https://github.com/marcusdhaynes/MarmaladePlayer/releases/download/' +
    'android-stable-' + manifest.versionCode + '/Marmaladeum.apk';
  if (manifest.apk !== apk || manifest.targetSdk < 35 || !Number.isSafeInteger(manifest.targetSdk)) return null;
  return Object.freeze({ versionCode: manifest.versionCode, apk, size: manifest.size, sha256: manifest.sha256 });
}

export function reservationGate() {
  const activityLeases = new Set();
  const playerLeases = new Set();
  let reservation = null, submitted = null;
  const open = owners => {
    if (submitted) return null;
    const lease = Symbol('player usage');
    owners.add(lease);
    reservation = null; // Revoked by new work even if it ends before staging completes.
    return () => { owners.delete(lease); };
  };
  function idle() { return activityLeases.size === 0 && playerLeases.size === 0 && !submitted; }
  return Object.freeze({
    attachActivity: () => open(activityLeases),
    attachRoomMediaOrPip: () => open(playerLeases),
    reserve: () => {
      if (!idle() || reservation) return null;
      reservation = Symbol('installer reservation');
      return reservation;
    },
    cancel: token => { if (token === reservation) reservation = null; },
    submit: (token, commit) => {
      if (!token || token !== reservation || !idle()) return false;
      reservation = null;
      // Native equivalent sets this inside the lifecycle/commit lock before
      // invoking PackageInstaller. Commit here is synchronous (submit only).
      submitted = token;
      try { commit(); }
      catch (error) { submitted = null; throw error; }
      return true;
    },
    // Invoke only for a correlated, final platform result. Consent requests
    // require abandoning the session first; never leave an installer armed.
    settled: token => {
      if (!token || submitted !== token) return false;
      submitted = null;
      return true;
    },
  });
}
