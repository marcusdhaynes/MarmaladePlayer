import test from 'node:test';
import assert from 'node:assert/strict';
import { admitRelease, reservationGate, FEED, PACKAGE } from './release-policy.mjs';
const signer = 'a'.repeat(64), digest = 'b'.repeat(64);
const channel = { url: FEED, signerSha256: signer };
const installed = { packageName: PACKAGE, signerSha256: signer, versionCode: 12 };
const manifest = { ...installed, versionCode: 13, size: 500, sha256: digest, targetSdk: 36,
  apk: 'https://github.com/marcusdhaynes/MarmaladePlayer/releases/download/android-stable-13/Marmaladeum.apk' };
test('unconfigured or wrong-scope channel is dormant', () => {
  for (const ch of [undefined, {}, { ...channel, url: FEED + '?sandbox' }, { ...channel, signerSha256: '' }])
    assert.equal(admitRelease({ channel: ch, installed, manifest }), null);
});
test('admit strictly newer qualified APK and nothing mutable or untrusted', () => {
  assert.equal(admitRelease({ channel, installed, manifest }).versionCode, 13);
  assert.equal(admitRelease({ channel, installed: { ...installed, signerSha256: digest }, manifest }), null);
  for (const bad of [{ apk: 'https://other.invalid/fixture.apk' }, { versionCode: 12 }, { packageName: 'other' },
    { sha256: 'bad' }, { size: 0 }, { size: 300_000_000 }, { targetSdk: 34 }, { signerSha256: digest }])
    assert.equal(admitRelease({ channel, installed, manifest: { ...manifest, ...bad } }), null);
});
test('backgrounded Activity and detached floating playback both veto package commit', () => {
  const g = reservationGate();
  const stopRoom = g.attachRoomMediaOrPip();
  const destroyActivity = g.attachActivity();
  assert.equal(g.reserve(), null);
  destroyActivity();
  assert.equal(g.reserve(), null);
  stopRoom();
  assert.ok(g.reserve());
});
test('any new work revokes an async staging reservation, even if it finishes before commit', () => {
  const g = reservationGate(), reserved = g.reserve();
  assert.equal(g.reserve(), null);
  g.attachRoomMediaOrPip()();
  assert.equal(g.submit(reserved, () => assert.fail('stale reservation')), false);
  assert.ok(g.reserve());
});
test('submitted session serializes against player startup until a terminal result', () => {
  const g = reservationGate(), token = g.reserve();
  assert.equal(g.submit(token, () => {
    assert.equal(g.attachActivity(), null);
    assert.equal(g.attachRoomMediaOrPip(), null);
  }), true);
  assert.equal(g.reserve(), null);
  assert.equal(g.settled(Symbol('wrong session')), false);
  assert.equal(g.attachActivity(), null);
  assert.equal(g.settled(token), true);
  const fresh = g.reserve();
  assert.throws(() => g.submit(fresh, () => { throw Error('Android rejected submission'); }));
  assert.ok(g.attachActivity());
});
