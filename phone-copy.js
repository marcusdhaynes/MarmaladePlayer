// Phone copy: the host re-encodes its movie into a sharp 1080p H.264 stream
// sized to one phone guest's measured link, in short self-contained MP4
// fragments that the phone downloads ahead of the playhead and plays from
// its own buffer. A live encode on a weak link spends its bits on staying
// real time; a buffered copy spends them on detail, and the buffer absorbs
// the link's swings and drops. Only phone guests ever use this path.
//
// The original file is demuxed by the same libav remuxer the guests use
// (audio comes out as AAC, which every phone plays), video samples are
// decoded with WebCodecs and encoded again at the guest's bitrate with a
// keyframe every few seconds. Each fragment lives at its own address in a
// virtual file, so the existing multi-lane range transfer carries it.
export const VIRTUAL_SIZE = 2 ** 52;
const SLOT = 16 * 1024 * 1024;       // virtual address room per fragment
const SEG_US = Number(globalThis.SEG_US) || 3e6;                  // keyframe (and fragment) interval
const LOOKAHEAD_S = 40;              // encode this far past the phone's requests (bitrate stays current)
const STORE_LIMIT = 160 * 1024 * 1024;
const MIN_BPS = Number(globalThis.MIN_BPS) || 700e3, MAX_BPS = 6e6, START_BPS = 1.2e6;
const enc = new TextEncoder();
const sleep = ms => new Promise(r => setTimeout(r, ms));

function readBoxes(u8, start = 0, end = u8.length) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = [];
  for (let p = start; p + 8 <= end;) {
    let size = dv.getUint32(p), head = 8;
    const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); head = 16; } else if (size === 0) size = end - p;
    if (size < head || p + size > end) break;
    out.push({type, start: p, end: p + size, body: p + head});
    p += size;
  }
  return out;
}
const kid = (u8, b, type) => readBoxes(u8, b.body, b.end).find(x => x.type === type);
function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function box(type, ...parts) {
  const body = concat(parts), out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length); out.set(enc.encode(type), 4); out.set(body, 8);
  return out;
}
const u8s = (...v) => Uint8Array.from(v);
function u16(...v) { const b = new Uint8Array(2 * v.length), d = new DataView(b.buffer); v.forEach((x, i) => d.setUint16(2 * i, x)); return b; }
function u32(...v) { const b = new Uint8Array(4 * v.length), d = new DataView(b.buffer); v.forEach((x, i) => d.setUint32(4 * i, x >>> 0)); return b; }
function u64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(Math.max(0, Math.round(v)))); return b; }

// Source init segment: track ids, timescales, handlers, sample entry.
function parseInit(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const moov = readBoxes(u8).find(b => b.type === 'moov');
  if (!moov) throw Error('Movie header missing');
  const tracks = [];
  for (const trak of readBoxes(u8, moov.body, moov.end).filter(b => b.type === 'trak')) {
    const tkhd = kid(u8, trak, 'tkhd'), mdia = kid(u8, trak, 'mdia');
    const mdhd = kid(u8, mdia, 'mdhd'), hdlr = kid(u8, mdia, 'hdlr');
    const id = dv.getUint32(tkhd.body + (u8[tkhd.body] === 1 ? 20 : 12));
    const timescale = dv.getUint32(mdhd.body + (u8[mdhd.body] === 1 ? 20 : 12));
    const handler = String.fromCharCode(...u8.subarray(hdlr.body + 8, hdlr.body + 12));
    const stsd = kid(u8, kid(u8, kid(u8, mdia, 'minf'), 'stbl'), 'stsd');
    const entry = readBoxes(u8, stsd.body + 8, stsd.end)[0];
    let width = 0, height = 0, config = null;
    if (handler === 'vide' && entry) {
      width = dv.getUint16(entry.body + 24); height = dv.getUint16(entry.body + 26);
      const c = readBoxes(u8, entry.body + 78, entry.end).find(b => /^(avcC|hvcC)$/.test(b.type));
      if (c) config = u8.slice(c.body, c.end);
    }
    tracks.push({id, timescale, handler, trak, width, height, config});
  }
  const trex = new Map();
  const mvex = kid(u8, moov, 'mvex');
  if (mvex) for (const t of readBoxes(u8, mvex.body, mvex.end).filter(b => b.type === 'trex'))
    trex.set(dv.getUint32(t.body + 4), {duration: dv.getUint32(t.body + 12), size: dv.getUint32(t.body + 16), flags: dv.getUint32(t.body + 20)});
  return {moov, tracks, trex};
}

// Samples of every moof/mdat pair in one remuxer chunk.
function parseFragments(u8, trex) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), samples = [];
  for (const moof of readBoxes(u8).filter(b => b.type === 'moof')) {
    for (const traf of readBoxes(u8, moof.body, moof.end).filter(b => b.type === 'traf')) {
      const tfhd = kid(u8, traf, 'tfhd'); if (!tfhd) continue;
      const tf = dv.getUint32(tfhd.body) & 0xffffff, id = dv.getUint32(tfhd.body + 4);
      let p = tfhd.body + 8, base = moof.start;
      if (tf & 1) { base = Number(dv.getBigUint64(p)); p += 8; }
      if (tf & 2) p += 4;
      const d = trex.get(id) || {duration: 0, size: 0, flags: 0};
      let defDur = d.duration, defSize = d.size, defFlags = d.flags;
      if (tf & 8) { defDur = dv.getUint32(p); p += 4; }
      if (tf & 0x10) { defSize = dv.getUint32(p); p += 4; }
      if (tf & 0x20) { defFlags = dv.getUint32(p); p += 4; }
      const tfdt = kid(u8, traf, 'tfdt');
      let dts = tfdt ? (u8[tfdt.body] === 1 ? Number(dv.getBigUint64(tfdt.body + 4)) : dv.getUint32(tfdt.body + 4)) : 0;
      for (const trun of readBoxes(u8, traf.body, traf.end).filter(b => b.type === 'trun')) {
        const ver = u8[trun.body], fl = dv.getUint32(trun.body) & 0xffffff, count = dv.getUint32(trun.body + 4);
        let q = trun.body + 8, at = base;
        if (fl & 1) { at = base + dv.getInt32(q); q += 4; }
        let first = null; if (fl & 4) { first = dv.getUint32(q); q += 4; }
        for (let i = 0; i < count; i++) {
          const dur = fl & 0x100 ? dv.getUint32((q += 4) - 4) : defDur;
          const size = fl & 0x200 ? dv.getUint32((q += 4) - 4) : defSize;
          let flags = fl & 0x400 ? dv.getUint32((q += 4) - 4) : defFlags;
          if (i === 0 && first != null) flags = first;
          const cto = fl & 0x800 ? (ver ? dv.getInt32((q += 4) - 4) : dv.getUint32((q += 4) - 4)) : 0;
          if (at + size > u8.length) break;
          samples.push({id, dts, dur, cto, key: !(flags & 0x10000), data: u8.subarray(at, at + size)});
          dts += dur; at += size;
        }
      }
    }
  }
  return samples;
}

function avcEntry(width, height, avcC) {
  return box('avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(width, height),
    u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(0x18, 0xffff), box('avcC', avcC));
}
// Output init: the source moov with the video track's sample entry replaced
// by H.264 (and its edit list dropped: timestamps are already presentation).
function buildInit(src, init, video, width, height, avcC) {
  const rebuild = (b, path) => {
    const type = b.type;
    if (type === 'stsd' && path.includes('V')) return box('stsd', u32(0, 1), avcEntry(width, height, avcC));
    if (type === 'tkhd' && path.includes('V')) {
      const out = src.slice(b.start, b.end), d = new DataView(out.buffer);
      d.setUint32(out.length - 8, width * 65536); d.setUint32(out.length - 4, height * 65536);
      return out;
    }
    if (!/^(moov|trak|mdia|minf|stbl)$/.test(type)) return src.slice(b.start, b.end);
    const parts = [];
    for (const c of readBoxes(src, b.body, b.end)) {
      if (c.type === 'trak') {
        const t = init.tracks.find(x => x.trak.start === c.start);
        if (!t || t.handler !== 'vide' && t.handler !== 'soun') continue;
        parts.push(rebuild(c, path + (t === video ? 'V' : 'A')));
      } else if (c.type === 'edts' && path.includes('V')) continue;
      else parts.push(rebuild(c, path));
    }
    return box(type, ...parts);
  };
  const ftyp = box('ftyp', enc.encode('iso5'), u32(512), enc.encode('iso5iso6mp41avc1'));
  return concat([ftyp, rebuild(init.moov, '')]);
}
let fragmentSeq = 1;
function buildFragment(tracks) {
  // tracks: [{id, base, samples:[{dur,size,flags,cto,data}]}]
  const trafs = (dataStart) => {
    let off = dataStart;
    return tracks.map(t => {
      const entries = t.samples.map(s => concat([u32(s.dur, s.data.length, s.flags), u32(s.cto | 0)]));
      const trun = box('trun', u8s(1, 0, 0x0f, 0x01), u32(t.samples.length), u32(off), ...entries);
      off += t.samples.reduce((n, s) => n + s.data.length, 0);
      return box('traf', box('tfhd', u32(0x020000), u32(t.id)), box('tfdt', u8s(1, 0, 0, 0), u64(t.base)), trun);
    });
  };
  const seq = fragmentSeq++;
  const probe = box('moof', box('mfhd', u32(0, seq)), ...trafs(0));
  const moof = box('moof', box('mfhd', u32(0, seq)), ...trafs(probe.length + 8));
  const payload = concat(tracks.flatMap(t => t.samples.map(s => s.data)));
  return concat([moof, box('mdat', payload)]);
}

// One copy per phone guest. source: File/Blob, or {length, read(offset,count)}.
export async function createPhoneCopy({source, base, log = () => {}, linkBps = () => 0}) {
  const module = await import(new URL('vendor/libav-wasm/index.js', base).href);
  const size = source.size || source.length;
  const readSource = (o, n) => source.read ? Promise.resolve(source.read(o, n)).then(b => b instanceof ArrayBuffer ? b : new Uint8Array(b).slice().buffer)
    : source.slice(o, o + n).arrayBuffer();
  let remuxer = null, header = null, lastError;
  for (const worker of [new URL('vendor/libav-wasm/worker.js', base).href, new URL('mkv-asyncify-worker.js', base).href]) {
    try {
      remuxer = await module.makeRemuxer({publicPath: new URL('vendor/libav-wasm/', base).href, workerUrl: worker, workerOptions: {type: 'module'},
        length: size, bufferSize: 1024 * 1024, read: readSource, audioCodecs: ['aac']});
      header = await remuxer.init();
      if (!header?.info?.output?.videoMimeType || !header.info.output.audioMimeType) throw Error('No playable tracks');
      break;
    } catch (e) { lastError = e; try { await remuxer?.destroy?.(); } catch {} remuxer = null; header = null; }
  }
  if (!header) throw lastError || Error('Decoder unavailable');
  const srcInit = new Uint8Array(header.data), init = parseInit(srcInit);
  const video = init.tracks.find(t => t.handler === 'vide'), audio = init.tracks.find(t => t.handler === 'soun');
  if (!video || !audio) throw Error('Phone copy needs one video and one audio track');
  const vcodec = header.info.output.videoMimeType, acodec = header.info.output.audioMimeType;
  const decodeConfig = {codec: vcodec, ...(video.config && /^(avc|hev|hvc)/.test(vcodec) ? {description: video.config} : {})};
  if (!(await VideoDecoder.isConfigSupported(decodeConfig).catch(() => ({}))).supported) throw Error('This browser cannot decode ' + vcodec);
  const srcW = video.width || 1920, srcH = video.height || 1080;
  const scale = Math.min(1, 1920 / srcW, 1080 / srcH);
  const width = Math.max(2, Math.round(srcW * scale / 2) * 2), height = Math.max(2, Math.round(srcH * scale / 2) * 2);
  let encodeCodec = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
    const ok = await VideoEncoder.isConfigSupported({codec, width, height, bitrate: START_BPS, framerate: 24, avc: {format: 'avc'}}).catch(() => ({}));
    if (ok.supported) { encodeCodec = codec; break; }
  }
  if (!encodeCodec) throw Error('This browser cannot encode H.264 at ' + width + 'x' + height);
  const duration = Number(header.info.input?.duration) || Number(header.info.output?.duration) || 0;
  const vts = video.timescale, ats = audio.timescale;
  const me = {
    mime: 'video/mp4; codecs="' + encodeCodec + ',' + acodec + '"', duration, timestampOffset: header.timestampOffset || 0,
    width, height, codec: encodeCodec, bitrate: START_BPS, gen: 0, segs: [], storeBytes: 0, initBytes: null, avcC: null,
    servedTo: 0, done: -1, seq: 0, closed: false, error: null, encoded: 0, encodeMs: 0, startedAt: performance.now()
  };
  let waiters = [];
  const wake = () => { const w = waiters; waiters = []; for (const f of w) f(); };
  const changed = () => new Promise(r => { waiters.push(r); setTimeout(r, 1000); });
  let pipe = null;
  // me.bitrate is the video rate the phone should receive; me.setting is
  // what the encoder is told. Encoders overshoot low targets differently,
  // so the setting follows the measured output of recent fragments.
  me.setting = START_BPS; me.trim = 1;
  function chooseBitrate() {
    const link = linkBps();
    // Leave room for audio, the live standby picture and the link's swings.
    if (link > 0) {
      const want = Math.max(MIN_BPS, Math.min(MAX_BPS, link * .7 - 160e3));
      if (Math.abs(want - me.bitrate) / me.bitrate > .12) me.bitrate = Math.round(want / 50e3) * 50e3;
    }
    const recent = me.segs.slice(-3).filter(x => x.gen === me.gen && x.end > x.start);
    if (recent.length) {
      const out = recent.reduce((n, x) => n + x.videoBytes * 8, 0) / recent.reduce((n, x) => n + x.end - x.start, 0);
      const ratio = me.bitrate / Math.max(1, out) * (recent.at(-1).setting / me.setting);
      if (ratio < .9 || ratio > 1.1 && me.trim < 1) me.trim = Math.max(.25, Math.min(1, me.trim * Math.max(.6, Math.min(1.4, ratio))));
    }
    const setting = Math.max(100e3, Math.round(me.bitrate * me.trim / 25e3) * 25e3);
    return Math.abs(setting - me.setting) / me.setting > .08 ? setting : me.setting;
  }
  function startPipe(time) {
    const gen = ++me.gen;
    if (pipe) { try { pipe.decoder.close(); } catch {} try { pipe.encoder.close(); } catch {} }
    me.segs = me.segs.filter(s => s.keep); me.storeBytes = me.segs.reduce((n, s) => n + s.data.length, 0);
    const p = pipe = {gen, from: time, audio: [], frames: [], segStart: null, nextKey: null, frameUs: 41708, lastEnd: time, done: false};
    const live = () => pipe === p && !me.closed;
    p.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (!live()) return;
        const desc = meta?.decoderConfig?.description;
        if (desc && !me.avcC) { me.avcC = new Uint8Array(desc instanceof ArrayBuffer ? desc : desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength));
          me.initBytes = buildInit(srcInit, init, video, width, height, me.avcC); wake(); }
        if (chunk.type === 'key' && p.frames.length) closeSegment(p, chunk.timestamp);
        const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
        p.frames.push({ts: chunk.timestamp, dur: chunk.duration || p.frameUs, key: chunk.type === 'key', data});
        me.encoded++;
      },
      error: e => { if (live()) { me.error = String(e?.message || e); log('phone copy encoder: ' + me.error); wake(); } }
    });
    const configure = () => p.encoder.configure({codec: encodeCodec, width, height, bitrate: me.setting, framerate: Math.round(1e6 / p.frameUs) || 24,
      bitrateMode: 'constant', latencyMode: 'quality', avc: {format: 'avc'}});
    configure();
    p.decoder = new VideoDecoder({
      output: frame => {
        if (!live()) { frame.close(); return; }
        p.decoded++;
        const t = frame.timestamp;
        let keyFrame = false;
        if (p.nextKey == null || t >= p.nextKey) {
          keyFrame = true; p.nextKey = t + SEG_US;
          const prior = me.bitrate, b = chooseBitrate();
          if (b !== me.setting) { me.setting = b; configure(); }
          if (me.bitrate !== prior) log('Phone copy ' + Math.round(me.bitrate / 1e3) + ' kbps for a ' + Math.round(linkBps() / 1e3) + ' kbps link');
        }
        try { p.encoder.encode(frame, {keyFrame}); } finally { frame.close(); }
      },
      error: e => { if (live()) { me.error = String(e?.message || e); log('phone copy decoder: ' + me.error); wake(); } }
    });
    p.decoder.configure(decodeConfig);
    void (async () => {
      try {
        let chunk = await remuxer.seek(time), first = true;
        p.chunks = 0; p.decoded = 0;
        while (live()) {
          const t0 = performance.now();
          p.chunks++;
          if (chunk?.data?.byteLength) {
            const samples = parseFragments(new Uint8Array(chunk.data), init.trex);
            const vs = samples.filter(s => s.id === video.id);
            if (vs.length > 1) p.frameUs = Math.max(8000, Math.min(100000, (vs.at(-1).dts - vs[0].dts) / (vs.length - 1) / vts * 1e6));
            for (const s of samples) {
              if (s.id === audio.id) p.audio.push(s);
              else if (s.id === video.id) {
                if (first && !s.key) continue;
                first = false;
                p.decoder.decode(new EncodedVideoChunk({type: s.key ? 'key' : 'delta', timestamp: Math.round((s.dts + s.cto) / vts * 1e6),
                  duration: Math.round(s.dur / vts * 1e6), data: s.data}));
                while (live() && (p.decoder.decodeQueueSize > 6 || p.encoder.encodeQueueSize > 3)) await sleep(4);
              }
            }
          }
          me.encodeMs += performance.now() - t0;
          if (chunk?.finished) break;
          while (live() && aheadOfRequests(p) > LOOKAHEAD_S || live() && me.storeBytes > STORE_LIMIT && aheadOfRequests(p) > 20) await changed();
          if (!live()) return;
          chunk = await remuxer.read();
        }
        if (!live()) return;
        await p.decoder.flush(); await p.encoder.flush();
        if (!live()) return;
        if (p.frames.length) { const last = p.frames.at(-1); closeSegment(p, last.ts + last.dur, true); }
        p.done = true; me.done = gen; wake();
      } catch (e) {
        if (live()) { me.error = String(e?.message || e); log('phone copy stopped: ' + me.error); wake(); }
      }
    })();
  }
  function aheadOfRequests(p) { return p.lastEnd - Math.max(me.servedTo, p.from); }
  function closeSegment(p, endUs, last = false) {
    const frames = p.frames.splice(0);
    // Fragment times stay on the remuxer's timeline (the phone applies the
    // same timestampOffset); the index is kept in movie time.
    const off = me.timestampOffset, end = endUs / 1e6 + off;
    const vbase = Math.round(frames[0].ts / 1e6 * vts);
    let prev = vbase;
    const vsamples = frames.map((f, i) => {
      const next = i + 1 < frames.length ? frames[i + 1].ts : endUs;
      const at = Math.round(next / 1e6 * vts), dur = Math.max(1, at - prev); prev = at;
      return {dur, cto: 0, flags: f.key ? 0x02000000 : 0x01010000, data: f.data};
    });
    const cut = last ? Infinity : endUs / 1e6;
    const take = []; while (p.audio.length && (p.audio[0].dts / ats < cut)) take.push(p.audio.shift());
    const tracks = [{id: video.id, base: vbase, samples: vsamples}];
    if (take.length) tracks.push({id: audio.id, base: take[0].dts, samples: take.map(s => ({dur: s.dur, cto: 0, flags: 0x02000000, data: s.data}))});
    const data = buildFragment(tracks);
    const start = frames[0].ts / 1e6 + off;
    const seg = {seq: me.seq++, gen: p.gen, start, end, data, offset: SLOT + me.seq * SLOT, bitrate: me.bitrate, setting: me.setting, last, frames: frames.length,
      videoBytes: vsamples.reduce((n, x) => n + x.data.length, 0)};
    me.segs.push(seg); me.storeBytes += data.length; p.lastEnd = end;
    // Drop what the phone already has, oldest first, past the store limit.
    while (me.storeBytes > STORE_LIMIT && me.segs.length > 2 && me.segs[0].end < me.servedTo - 30) { me.storeBytes -= me.segs[0].data.length; me.segs.shift(); }
    wake();
  }
  const current = () => me.segs.filter(s => s.gen === me.gen);
  async function waitFor(pick, ms = 45000) {
    const until = performance.now() + ms;
    for (;;) {
      if (me.closed) throw Error('Phone copy closed');
      if (me.error) throw Error(me.error);
      const r = pick();
      if (r) return r;
      if (performance.now() > until) throw Error('Phone copy timed out');
      await changed();
    }
  }
  const describe = s => ({seq: s.seq, offset: s.offset, size: s.data.length, pts: s.start, duration: s.end - s.start, finished: s.last, kbps: Math.round(s.bitrate / 1e3)});
  return Object.assign(me, {
    async init(time) {
      if (!pipe) startPipe(Math.max(0, time || 0));
      await waitFor(() => me.initBytes);
      return {offset: 0, size: me.initBytes.length, mime: me.mime, video: encodeCodec, audio: acodec, duration, timestampOffset: me.timestampOffset, width, height};
    },
    async segment({time, after}) {
      if (after != null) {
        const prior = me.segs.find(s => s.seq === after);
        if (!prior || prior.gen !== me.gen) return {stale: true};
        if (prior.last) return {end: true};
        const next = await waitFor(() => me.gen !== prior.gen ? {stale: true} : current().find(s => s.seq > after) || (me.done === me.gen ? {end: true} : null));
        if (next.seq != null) { me.servedTo = Math.max(me.servedTo, next.end); wake(); return describe(next); }
        return next;
      }
      const t = Math.max(0, Math.min(Number(time) || 0, Math.max(0, duration - .05)));
      const cover = () => current().find(s => s.start <= t + .05 && t < s.end) || (me.done === me.gen && current().at(-1)?.end <= t ? current().at(-1) : null);
      let found = cover();
      // Within reach of the running encode: wait for it; otherwise restart there.
      if (!found && !(pipe && pipe.gen === me.gen && t >= pipe.from - .05 && t <= pipe.lastEnd + 12)) { me.servedTo = t; startPipe(t); }
      found = found || await waitFor(() => cover() || current().find(s => s.start > t && s.start - t < 4));
      me.servedTo = Math.max(t, found.end); wake();
      return describe(found);
    },
    read(offset, count) {
      if (offset < SLOT) {
        if (!me.initBytes || offset + count > me.initBytes.length) throw Error('Phone copy range unavailable');
        return me.initBytes.slice(offset, offset + count).buffer;
      }
      const s = me.segs.find(x => offset >= x.offset && offset + count <= x.offset + x.data.length);
      if (!s) throw Error('Phone copy range unavailable');
      return s.data.slice(offset - s.offset, offset - s.offset + count).buffer;
    },
    status() {
      const speed = me.encodeMs > 0 ? me.encoded / (me.encodeMs / 1e3) : 0;
      const recent = me.segs.slice(-5).filter(x => x.end > x.start);
      const outKbps = recent.length ? Math.round(recent.reduce((n, x) => n + x.data.length * 8, 0) / recent.reduce((n, x) => n + x.end - x.start, 0) / 1e3) : null;
      return {bitrateKbps: Math.round(me.bitrate / 1e3), settingKbps: Math.round(me.setting / 1e3), outKbps, width, height, codec: encodeCodec, source: vcodec, segments: me.segs.length,
        storeMB: Math.round(me.storeBytes / 1e5) / 10, encodedFrames: me.encoded, aheadS: pipe ? Math.round(aheadOfRequests(pipe)) : 0, fps: Math.round(speed), error: me.error, chunks: pipe?.chunks, decoded: pipe?.decoded, pending: pipe?.frames.length, dq: pipe?.decoder.decodeQueueSize, eq: pipe?.encoder.encodeQueueSize};
    },
    async close() {
      if (me.closed) return; me.closed = true; wake();
      if (pipe) { try { pipe.decoder.close(); } catch {} try { pipe.encoder.close(); } catch {} pipe = null; }
      me.segs = []; me.storeBytes = 0;
      try { await remuxer.destroy(); } catch {}
    }
  });
}
// For tests: the MP4 box helpers.
export const mp4 = {readBoxes, parseInit, parseFragments, buildFragment, buildInit, avcEntry};
