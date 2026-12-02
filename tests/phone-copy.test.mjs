// Phone copy MP4 helpers: a written fragment parses back to the same
// samples, flags and times, and the init keeps the audio track and puts an
// H.264 sample entry in the video track.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mp4} from '../phone-copy.js';

const bytes = n => Uint8Array.from({length: n}, (_, i) => (i * 7 + n) & 255);
test('fragment round trip keeps samples, sync flags and decode times', () => {
  const video = [{dur: 1001, cto: 0, flags: 0x02000000, data: bytes(900)}, {dur: 1001, cto: 0, flags: 0x01010000, data: bytes(300)}];
  const audio = [{dur: 1024, cto: 0, flags: 0x02000000, data: bytes(200)}, {dur: 1024, cto: 0, flags: 0x02000000, data: bytes(210)}];
  const frag = mp4.buildFragment([{id: 1, base: 240240, samples: video}, {id: 2, base: 480000, samples: audio}]);
  const out = mp4.parseFragments(frag, new Map());
  assert.equal(out.length, 4);
  assert.deepEqual(out.map(s => [s.id, s.dts, s.dur, s.key, s.data.length]),
    [[1, 240240, 1001, true, 900], [1, 241241, 1001, false, 300], [2, 480000, 1024, true, 200], [2, 481024, 1024, true, 210]]);
  assert.deepEqual([...out[1].data], [...video[1].data]);
  assert.deepEqual([...out[3].data], [...audio[1].data]);
});

function box(type, ...parts) {
  const len = 8 + parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(len);
  new DataView(out.buffer).setUint32(0, len); out.set(new TextEncoder().encode(type), 4);
  let o = 8; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
const u32 = (...v) => { const b = new Uint8Array(4 * v.length), d = new DataView(b.buffer); v.forEach((x, i) => d.setUint32(4 * i, x)); return b; };
function trak(id, handler, timescale, entry) {
  const tkhd = box('tkhd', u32(0, 0, 0, id), new Uint8Array(68));
  const mdhd = box('mdhd', u32(0, 0, 0, timescale, 0), new Uint8Array(4));
  const hdlr = box('hdlr', u32(0, 0), new TextEncoder().encode(handler), new Uint8Array(13));
  const stbl = box('stbl', box('stsd', u32(0, 1), entry), box('stts', u32(0, 0)));
  return box('trak', tkhd, box('edts', box('elst', u32(0, 0))), box('mdia', mdhd, hdlr, box('minf', box('stbl', ...[stbl].flatMap(x => [x.subarray(8)])))));
}
test('init: H.264 entry replaces the video codec, audio track kept, edit list dropped', () => {
  const vp9 = box('vp09', new Uint8Array(6), new Uint8Array([0, 1]), new Uint8Array(16), new Uint8Array([7, 128, 4, 56]), new Uint8Array(50), box('vpcC', u32(1)));
  const mp4a = box('mp4a', new Uint8Array(28), box('esds', u32(0, 5)));
  const moov = box('moov', box('mvhd', new Uint8Array(100)), trak(1, 'vide', 24000, vp9), trak(2, 'soun', 48000, mp4a), box('mvex', box('trex', u32(0, 1, 1, 0, 0, 0))));
  const src = new Uint8Array([...box('ftyp', new TextEncoder().encode('iso5'), u32(0)), ...moov]);
  const init = mp4.parseInit(src);
  assert.deepEqual(init.tracks.map(t => [t.id, t.handler, t.timescale]), [[1, 'vide', 24000], [2, 'soun', 48000]]);
  const out = mp4.buildInit(src, init, init.tracks[0], 1920, 1080, Uint8Array.from([1, 100, 0, 40, 255]));
  const parsed = mp4.parseInit(out);
  assert.deepEqual(parsed.tracks.map(t => [t.id, t.handler, t.timescale]), [[1, 'vide', 24000], [2, 'soun', 48000]]);
  assert.equal(parsed.tracks[0].width, 1920); assert.equal(parsed.tracks[0].height, 1080);
  assert.deepEqual([...parsed.tracks[0].config], [1, 100, 0, 40, 255]);
  const text = Buffer.from(out).toString('latin1');
  assert.ok(text.includes('avc1') && text.includes('mp4a') && !text.includes('vp09'));
  assert.equal(text.split('edts').length - 1, 1, 'only the audio track keeps its edit list');
});
